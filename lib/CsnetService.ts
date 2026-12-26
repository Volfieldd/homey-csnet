import { EventEmitter } from 'node:events';
import {
  DEFAULT_POLL_INTERVAL_MS, MAX_POLL_INTERVAL_MS, MIN_POLL_INTERVAL_MS, TRANSLATION_FILES,
} from './csnet/constants.js';
import type { Texts } from './alarm.js';
import type { CsnetClient } from './csnet/CsnetClient.js';
import type { CsnetElements, CsnetProblemRecord, JsonObject } from './csnet/types.js';

/** What the last successful poll read. */
export interface CsnetSnapshot {
  elements: CsnetElements;
  /** Answer of /data/installationdevices; the previous one stands in for a missing one (DEVICES_STALE_MS at most). */
  devices: JsonObject | null;
  /** When `devices` was actually read; earlier than `at` when carried over, null without a list. */
  devicesAt: number | null;
  /** Answer of /data/power/indoors (energy records), read every ENERGY_INTERVAL_MS; the previous one is kept. */
  energy: unknown[] | null;
  /** No units list for DEVICES_STALE_MS: the unit's readings would be frozen. */
  devicesStale: boolean;
  at: number;
}

export interface CsnetFailure {
  /** Polls in a row without readings. */
  consecutiveFailures: number;
  /** CSNet refused the credentials several times: only new credentials can help. */
  authFailed: boolean;
  problems: Record<string, CsnetProblemRecord>;
}

/** Timers of the app: Homey's managed timers in the app, fakes in tests. H: their handle. */
export interface Timers<H> {
  setTimeout(callback: () => void, ms: number): H;
  clearTimeout(handle: H): void;
  setInterval(callback: () => void, ms: number): H;
  clearInterval(handle: H): void;
}

/** Delays of the reads that follow an order: CSNet applies orders after a while. */
export const REFRESH_AFTER_ORDER_MS = [5_000, 30_000];

/** The server records energy by the hour: no need to read it at every poll. */
export const ENERGY_INTERVAL_MS = 15 * 60_000;

/** After a failed energy read: try again this soon rather than a whole interval later. */
export const ENERGY_RETRY_MS = 2 * 60_000;

/**
 * The units list (and the energy records) of an earlier poll stand in for a missing one,
 * but not for longer than this: past it, the heat pump shows as unavailable rather than
 * with frozen readings.
 */
export const DEVICES_STALE_MS = 10 * 60_000;

/** A poll interval within the allowed range; anything unreadable gives the default. */
export function boundPollInterval(ms: unknown): number {
  const value = Number(ms);
  if (!Number.isFinite(value) || value <= 0) return DEFAULT_POLL_INTERVAL_MS;
  return Math.min(Math.max(value, MIN_POLL_INTERVAL_MS), MAX_POLL_INTERVAL_MS);
}

/** Wait this long before trying to read CSNet's texts again after a failure. */
export const TEXTS_RETRY_MS = 10 * 60_000;

/**
 * One poller per account, shared by every device: reads the zones and the indoor units
 * every interval and emits `update` (CsnetSnapshot) or `failure` (CsnetFailure).
 */
export class CsnetService<H = unknown> extends EventEmitter {

  snapshot: CsnetSnapshot | null = null;
  consecutiveFailures = 0;
  private pollIntervalMs: number;
  private interval: H | null = null;
  private readonly pending = new Set<H>();
  private inFlight: Promise<CsnetSnapshot | null> | null = null;
  private stopped = false;
  private energyReadAt: number | null = null;
  /** When the units list in the snapshot was read. */
  private devicesReadAt = 0;
  private readonly texts = new Map<string, Promise<Texts | null>>();
  private textsRetryAt = 0;

  constructor(
    readonly client: CsnetClient,
    private readonly timers: Timers<H>,
    private readonly now: () => number = Date.now,
    pollIntervalMs: number = DEFAULT_POLL_INTERVAL_MS,
  ) {
    super();
    this.pollIntervalMs = boundPollInterval(pollIntervalMs);
  }

  /** How often the service reads, in ms. */
  get pollInterval(): number {
    return this.pollIntervalMs;
  }

  /** Read at a new interval (bounded), from now on. */
  setPollInterval(ms: number): void {
    const next = boundPollInterval(ms);
    if (next === this.pollIntervalMs) return;
    this.pollIntervalMs = next;
    if (this.interval === null || this.stopped) return;
    this.timers.clearInterval(this.interval);
    this.interval = this.timers.setInterval(() => {
      this.refresh().catch(() => undefined);
    }, this.pollIntervalMs);
  }

  /** How long an earlier units list may stand in: at least two polls. */
  private get staleAfterMs(): number {
    return Math.max(DEVICES_STALE_MS, this.pollIntervalMs * 2.5);
  }

  /** Read now, then every interval. */
  start(): void {
    this.stopped = false;
    // a units list missing at start is not stale yet
    if (this.devicesReadAt === 0) this.devicesReadAt = this.now();
    if (this.interval === null) {
      this.interval = this.timers.setInterval(() => {
        this.refresh().catch(() => undefined);
      }, this.pollIntervalMs);
    }
    this.refresh().catch(() => undefined);
  }

  stop(): void {
    this.stopped = true;
    if (this.interval !== null) this.timers.clearInterval(this.interval);
    this.interval = null;
    for (const handle of this.pending) this.timers.clearTimeout(handle);
    this.pending.clear();
    this.removeAllListeners();
  }

  /** Read the zones and the indoor units; parallel callers share one read. */
  async refresh(): Promise<CsnetSnapshot | null> {
    if (this.inFlight) return this.inFlight;
    this.inFlight = this.poll().finally(() => {
      this.inFlight = null;
    });
    return this.inFlight;
  }

  /**
   * CSNet Manager's texts (alarm descriptions…) in a language, English filling what it
   * misses. Read once per language; after a failure, not again for TEXTS_RETRY_MS.
   * Returns null while they cannot be read.
   */
  async getTexts(language: string): Promise<Texts | null> {
    const cached = this.texts.get(language);
    if (cached) return cached;
    if (this.now() < this.textsRetryAt) return null;
    const loading = (async () => {
      // a language CSNet has no file for gets English only, read once
      const languages = language === 'en' || !(language in TRANSLATION_FILES) ? ['en'] : ['en', language];
      const files = await Promise.all(languages.map((code) => this.client.getTranslations(code).catch(() => null)));
      if (files.some((file) => file === null)) {
        this.texts.delete(language);
        this.textsRetryAt = this.now() + TEXTS_RETRY_MS;
        return null;
      }
      // the last file wins for the keys they share
      return Object.assign({}, ...files) as Texts;
    })();
    this.texts.set(language, loading);
    return loading;
  }

  /**
   * Read again a little after an order, to show what the unit made of it. Orders in a
   * row share one series of reads, after the last one.
   */
  refreshSoon(delays: number[] = REFRESH_AFTER_ORDER_MS): void {
    for (const handle of this.pending) this.timers.clearTimeout(handle);
    this.pending.clear();
    for (const delay of delays) {
      const handle = this.timers.setTimeout(() => {
        this.pending.delete(handle);
        this.refresh().catch(() => undefined);
      }, delay);
      this.pending.add(handle);
    }
  }

  private async poll(): Promise<CsnetSnapshot | null> {
    const energyDue = this.energyReadAt === null || this.now() - this.energyReadAt >= ENERGY_INTERVAL_MS;
    if (energyDue) this.energyReadAt = this.now();
    const [elements, devices, energy] = await Promise.all([
      this.client.getElements(),
      this.client.getInstallationDevices(),
      energyDue ? this.client.getPowerData().catch(() => null) : Promise.resolve(null),
    ]);
    if (this.stopped) return null;
    // energy not read, or read with nothing to show it with: soon again
    if (energyDue && (!energy || !elements)) this.energyReadAt = this.now() - ENERGY_INTERVAL_MS + ENERGY_RETRY_MS;

    if (!elements) {
      this.consecutiveFailures++;
      const failure: CsnetFailure = {
        consecutiveFailures: this.consecutiveFailures,
        authFailed: this.client.authFailed,
        problems: Object.fromEntries(this.client.problems),
      };
      this.emit('failure', failure);
      return null;
    }

    this.consecutiveFailures = 0;
    this.client.problems.clear();
    const now = this.now();
    if (devices) this.devicesReadAt = now;
    const fresh = now - this.devicesReadAt < this.staleAfterMs;
    const list = devices ?? (fresh ? this.snapshot?.devices ?? null : null);
    this.snapshot = {
      elements,
      devices: list,
      devicesAt: list ? this.devicesReadAt : null,
      energy: energy ?? (fresh ? this.snapshot?.energy ?? null : null),
      devicesStale: !fresh,
      at: now,
    };
    this.emit('update', this.snapshot);
    return this.snapshot;
  }

}
