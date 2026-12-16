import { EventEmitter } from 'node:events';
import { DEFAULT_POLL_INTERVAL_MS, MIN_POLL_INTERVAL_MS } from './csnet/constants.js';
import type { Texts } from './alarm.js';
import type { CsnetClient } from './csnet/CsnetClient.js';
import type { CsnetElements, CsnetProblemRecord, JsonObject } from './csnet/types.js';

/** What the last successful poll read. */
export interface CsnetSnapshot {
  elements: CsnetElements;
  /** Answer of /data/installationdevices; the previous one is kept when a poll misses it. */
  devices: JsonObject | null;
  /** Answer of /data/power/indoors (energy records), read every ENERGY_INTERVAL_MS; the previous one is kept. */
  energy: unknown[] | null;
  at: number;
}

export interface CsnetFailure {
  /** Polls in a row without readings. */
  consecutiveFailures: number;
  /** CSNet refused the credentials several times: only new credentials can help. */
  authFailed: boolean;
  problems: Record<string, CsnetProblemRecord>;
}

/** Timers of the app: Homey's managed timers in the app, fakes in tests. */
export interface Timers {
  setTimeout(callback: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
  setInterval(callback: () => void, ms: number): unknown;
  clearInterval(handle: unknown): void;
}

/** Delays of the reads that follow an order: CSNet applies orders after a while. */
export const REFRESH_AFTER_ORDER_MS = [5_000, 30_000];

/** The server records energy by the hour: no need to read it at every poll. */
export const ENERGY_INTERVAL_MS = 15 * 60_000;

/** Wait this long before trying to read CSNet's texts again after a failure. */
export const TEXTS_RETRY_MS = 10 * 60_000;

/**
 * One poller per account, shared by every device: reads the zones and the indoor units
 * every interval and emits `update` (CsnetSnapshot) or `failure` (CsnetFailure).
 */
export class CsnetService extends EventEmitter {

  snapshot: CsnetSnapshot | null = null;
  consecutiveFailures = 0;
  private readonly pollIntervalMs: number;
  private interval: unknown = null;
  private readonly pending = new Set<unknown>();
  private inFlight: Promise<CsnetSnapshot | null> | null = null;
  private stopped = false;
  private energyReadAt: number | null = null;
  private readonly texts = new Map<string, Promise<Texts | null>>();
  private textsRetryAt = 0;

  constructor(
    readonly client: CsnetClient,
    private readonly timers: Timers,
    private readonly now: () => number = Date.now,
    pollIntervalMs: number = DEFAULT_POLL_INTERVAL_MS,
  ) {
    super();
    this.pollIntervalMs = Math.max(pollIntervalMs, MIN_POLL_INTERVAL_MS);
  }

  /** Read now, then every interval. */
  start(): void {
    this.stopped = false;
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
      const languages = language === 'en' ? ['en'] : ['en', language];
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

    if (!elements) {
      if (energyDue && !energy) this.energyReadAt = null;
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
    this.snapshot = {
      elements,
      devices: devices ?? this.snapshot?.devices ?? null,
      energy: energy ?? this.snapshot?.energy ?? null,
      at: this.now(),
    };
    this.emit('update', this.snapshot);
    return this.snapshot;
  }

}
