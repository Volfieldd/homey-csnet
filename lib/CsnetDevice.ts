import Homey from 'homey';
import type CsnetApp from '../app.js';
import type { CsnetFailure, CsnetSnapshot } from './CsnetService.js';
import type { CsnetZone } from './csnet/types.js';

/** Polls in a row without readings before the device shows as unavailable. */
const FAILURES_BEFORE_UNAVAILABLE = 3;
/** How long a value the user just set wins over older readings that do not show it yet. */
const PENDING_MS = 3 * 60_000;

export interface ZoneStore {
  parentId: number;
  zoneType: number;
}

/**
 * A device for one CSNet zone (circuit or hot water tank). Data id: the zone key.
 * Subclasses map the zone to capabilities in `applyZone`.
 */
export default abstract class CsnetDevice extends Homey.Device {

  protected zone: CsnetZone | null = null;
  protected snapshot: CsnetSnapshot | null = null;
  private readonly pending = new Map<string, { value: unknown; until: number }>();
  private readonly onUpdate = (snapshot: CsnetSnapshot) => {
    this.handleUpdate(snapshot).catch((err) => this.error('Update failed', err));
  };

  private readonly onFailure = (failure: CsnetFailure) => {
    this.handleFailure(failure).catch((err) => this.error('Failure handling failed', err));
  };

  protected get app(): CsnetApp {
    return this.homey.app as CsnetApp;
  }

  protected get zoneKey(): string {
    return (this.getData() as { id: string }).id;
  }

  protected get zoneStore(): ZoneStore {
    return this.getStore() as ZoneStore;
  }

  override async onInit(): Promise<void> {
    await this.registerListeners();
    this.app.events.on('update', this.onUpdate);
    this.app.events.on('failure', this.onFailure);
    const snapshot = this.app.hasCredentials ? this.app.getService().snapshot : null;
    if (snapshot) {
      await this.handleUpdate(snapshot);
    } else if (!this.app.hasCredentials) {
      await this.setUnavailable(this.homey.__('errors.no_account'));
    }
  }

  override async onUninit(): Promise<void> {
    this.app.events.off('update', this.onUpdate);
    this.app.events.off('failure', this.onFailure);
  }

  override async onDeleted(): Promise<void> {
    await this.onUninit();
  }

  /** Register the capability listeners (orders). */
  protected abstract registerListeners(): Promise<void>;

  /** Show the zone's readings. */
  protected abstract applyZone(zone: CsnetZone, snapshot: CsnetSnapshot): Promise<void>;

  private async handleUpdate(snapshot: CsnetSnapshot): Promise<void> {
    this.snapshot = snapshot;
    const zone = snapshot.elements.zones.find((item) => item.key === this.zoneKey) ?? null;
    if (!zone) {
      this.zone = null;
      await this.setUnavailable(this.homey.__('errors.zone_not_found'));
      return;
    }
    this.zone = zone;
    await this.applyZone(zone, snapshot);
    if (!this.getAvailable()) await this.setAvailable();
  }

  private async handleFailure(failure: CsnetFailure): Promise<void> {
    if (failure.authFailed) {
      await this.setUnavailable(this.homey.__('errors.auth_failed'));
    } else if (failure.consecutiveFailures >= FAILURES_BEFORE_UNAVAILABLE) {
      await this.setUnavailable(this.homey.__('errors.cloud_unreachable'));
    }
  }

  /**
   * Set a capability from a reading. A value the user just set is kept until the
   * readings show it (or the pending delay runs out): CSNet applies orders late.
   */
  protected async show(capability: string, value: unknown): Promise<void> {
    if (value === null || value === undefined || !this.hasCapability(capability)) return;
    const pending = this.pending.get(capability);
    if (pending) {
      if (pending.value !== value && Date.now() < pending.until) return;
      this.pending.delete(capability);
    }
    if (this.getCapabilityValue(capability) !== value) {
      await this.setCapabilityValue(capability, value).catch((err) => this.error(`Could not set ${capability}`, err));
    }
  }

  /** Add or remove a capability to follow what the zone offers. */
  protected async ensureCapability(capability: string, wanted: boolean): Promise<void> {
    if (wanted && !this.hasCapability(capability)) await this.addCapability(capability);
    if (!wanted && this.hasCapability(capability)) await this.removeCapability(capability);
  }

  /** Change capability options only when they differ (the call rebuilds the device UI). */
  protected async ensureOptions(capability: string, options: Record<string, unknown>): Promise<void> {
    if (!this.hasCapability(capability)) return;
    const current = this.getCapabilityOptions(capability) as Record<string, unknown>;
    const changed = Object.entries(options).some(([key, value]) => JSON.stringify(current[key]) !== JSON.stringify(value));
    if (changed) await this.setCapabilityOptions(capability, { ...current, ...options });
  }

  /** The zone as last read, or an error for the user. */
  protected requireZone(): CsnetZone {
    if (!this.zone) throw new Error(this.homey.__('errors.no_reading_yet'));
    return this.zone;
  }

  /**
   * Send an order. On success, remember the values it sets so older readings do not
   * undo them in the UI, and read again a little later.
   */
  protected async order(send: () => Promise<boolean>, expected: Record<string, unknown> = {}): Promise<void> {
    const ok = await send();
    if (!ok) throw new Error(this.homey.__('errors.order_failed'));
    const until = Date.now() + PENDING_MS;
    for (const [capability, value] of Object.entries(expected)) this.pending.set(capability, { value, until });
    this.app.getService().refreshSoon();
  }

}
