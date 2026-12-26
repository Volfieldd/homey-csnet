import Homey from 'homey';
import type CsnetApp from '../app.js';
import type { CsnetFailure, CsnetSnapshot } from './CsnetService.js';
import type { Units } from './units.js';

/** Polls in a row without readings before the device shows as unavailable. */
const FAILURES_BEFORE_UNAVAILABLE = 3;
/** How long a value the user just set wins over older readings that do not show it yet. */
const PENDING_MS = 3 * 60_000;

/**
 * A device fed by the account's poller. Subclasses find their part of a snapshot and
 * show it in `applySnapshot`; the base handles availability, pending values and orders.
 */
export default abstract class CsnetDevice extends Homey.Device {

  protected snapshot: CsnetSnapshot | null = null;
  /** Why the device is unavailable, as shown to the user; null while available. */
  protected unavailableMessage: string | null = null;
  private readonly pending = new Map<string, { value: unknown; until: number }>();
  private lastWidgetState = '';
  /** Snapshots and failures are handled one at a time, in the order they came. */
  private queue: Promise<void> = Promise.resolve();
  private readonly onUpdate = (snapshot: CsnetSnapshot) => {
    this.serially(() => this.handleUpdate(snapshot)).catch((err) => this.error('Update failed', err));
  };

  private readonly onFailure = (failure: CsnetFailure) => {
    this.serially(() => this.handleFailure(failure)).catch((err) => this.error('Failure handling failed', err));
  };

  private readonly onUnits = () => {
    this.serially(() => this.unitsChanged()).catch((err) => this.error('Could not show the new units', err));
  };

  /**
   * Run a task after the ones before it. Without this, a reading could start while the
   * previous one waits (alarm texts) and both would run the same Flow card.
   */
  protected serially(task: () => Promise<void>): Promise<void> {
    const run = this.queue.then(task);
    this.queue = run.catch(() => undefined);
    return run;
  }

  protected get app(): CsnetApp {
    return this.homey.app as CsnetApp;
  }

  /** The units the user wants values shown in. */
  protected get units(): Units {
    return this.app.units;
  }

  /** The user picked other units: show the values again in them, running no Flow card. */
  protected async unitsChanged(): Promise<void> {
    // nothing by default
  }

  override async onInit(): Promise<void> {
    await this.registerListeners();
    this.app.events.on('update', this.onUpdate);
    this.app.events.on('failure', this.onFailure);
    this.app.events.on('units', this.onUnits);
    const snapshot = this.app.hasCredentials ? this.app.getService().snapshot : null;
    if (snapshot) {
      // a failure here must not fail the device's start: the next poll tries again
      await this.serially(() => this.handleUpdate(snapshot)).catch((err) => this.error('First update failed', err));
    } else if (!this.app.hasCredentials) {
      await this.markUnavailable(this.homey.__('errors.no_account'));
    }
  }

  override async onUninit(): Promise<void> {
    this.app.events.off('update', this.onUpdate);
    this.app.events.off('failure', this.onFailure);
    this.app.events.off('units', this.onUnits);
  }

  override async onDeleted(): Promise<void> {
    await this.onUninit();
    await this.app.forgetAccountIfUnused(this);
  }

  /** Register the capability listeners (orders). */
  protected abstract registerListeners(): Promise<void>;

  /**
   * Show this device's readings. Returns why the device is unavailable (the snapshot
   * does not have its zone or unit), or null.
   */
  protected abstract applySnapshot(snapshot: CsnetSnapshot): Promise<string | null>;

  private async handleUpdate(snapshot: CsnetSnapshot): Promise<void> {
    this.snapshot = snapshot;
    const problem = await this.applySnapshot(snapshot);
    if (problem !== null) {
      await this.readingsMissed();
      await this.markUnavailable(problem);
      return;
    }
    this.unavailableMessage = null;
    if (!this.getAvailable()) {
      await this.setAvailable();
      await this.availabilityChanged();
    }
  }

  private async markUnavailable(message: string): Promise<void> {
    if (!this.getAvailable() && this.unavailableMessage === message) return;
    this.unavailableMessage = message;
    await this.setUnavailable(message);
    await this.availabilityChanged();
  }

  /** The device became available or unavailable: subclasses tell their widgets. */
  protected async availabilityChanged(): Promise<void> {
    // nothing by default
  }

  /** A poll without readings of this device (failure, unit or zone missing): subclasses note the outage. */
  protected async readingsMissed(): Promise<void> {
    // nothing by default
  }

  private async handleFailure(failure: CsnetFailure): Promise<void> {
    await this.readingsMissed();
    if (failure.authFailed) {
      await this.markUnavailable(this.homey.__('errors.auth_failed'));
    } else if (failure.consecutiveFailures >= FAILURES_BEFORE_UNAVAILABLE) {
      await this.markUnavailable(this.homey.__('errors.cloud_unreachable'));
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

  /**
   * Like show, for a value the app computes: null clears what an earlier reading set
   * (a monthly COP at the start of a month).
   */
  protected async showComputed(capability: string, value: number | null): Promise<void> {
    if (value !== null) {
      await this.show(capability, value);
    } else if (this.hasCapability(capability) && this.getCapabilityValue(capability) !== null) {
      await this.setCapabilityValue(capability, null).catch((err) => this.error(`Could not clear ${capability}`, err));
    }
  }

  /** Tell open widgets that what they show changed (the event carries the device id). */
  protected async publishWidgetState(event: string, state: unknown): Promise<void> {
    const json = JSON.stringify(state);
    if (json === this.lastWidgetState) return;
    this.lastWidgetState = json;
    await this.homey.api.realtime(event, { id: this.getId(), state })
      .catch((err) => this.error('Could not update the widgets', err));
  }

  /** A capability's value, or null when the device does not have it. */
  protected currentValue<T>(capability: string): T | null {
    return this.hasCapability(capability) ? (this.getCapabilityValue(capability) as T | null) : null;
  }

  /** Add or remove a capability to follow what the zone offers. */
  protected async ensureCapability(capability: string, wanted: boolean): Promise<void> {
    if (wanted && !this.hasCapability(capability)) await this.addCapability(capability);
    if (!wanted && this.hasCapability(capability)) await this.removeCapability(capability);
  }

  /**
   * Add a capability the first time it is offered (by default: once it has a value), with
   * its title for a sub-capability, then show the value. Returns whether the device has
   * the capability. For readings not every unit reports.
   */
  protected async showOptional(
    capability: string,
    value: number | boolean | null,
    offered: boolean = value !== null,
    title: Readonly<Record<string, string>> | null = null,
  ): Promise<boolean> {
    if (offered && !this.hasCapability(capability)) {
      try {
        await this.addCapability(capability);
        if (title) await this.setCapabilityOptions(capability, { title });
      } catch (err) {
        this.error(`Could not add ${capability}`, err);
      }
    }
    if (!this.hasCapability(capability)) return false;
    await this.show(capability, value);
    return true;
  }

  /**
   * A capability's options, empty when none were ever set: Homey then throws rather
   * than answering, which would stop the rest of a reading.
   */
  protected optionsOf(capability: string): Record<string, unknown> {
    try {
      return (this.getCapabilityOptions(capability) ?? {}) as Record<string, unknown>;
    } catch {
      return {};
    }
  }

  /** Change capability options only when they differ (the call rebuilds the device UI). */
  protected async ensureOptions(capability: string, options: Record<string, unknown>): Promise<void> {
    if (!this.hasCapability(capability)) return;
    const current = this.optionsOf(capability);
    const changed = Object.entries(options).some(([key, value]) => JSON.stringify(current[key]) !== JSON.stringify(value));
    if (changed) await this.setCapabilityOptions(capability, { ...current, ...options });
  }

  /**
   * Send an order. On success, remember the values it sets so older readings do not
   * undo them in the UI, and read again a little later.
   */
  protected async order(send: () => Promise<boolean>, expected: Record<string, unknown> = {}): Promise<void> {
    // expected from now on, so that an order given meanwhile (a Flow running several
    // cards at once) builds on it rather than on the last reading
    const until = Date.now() + PENDING_MS;
    for (const [capability, value] of Object.entries(expected)) this.pending.set(capability, { value, until });
    let ok = false;
    try {
      ok = await send();
    } finally {
      if (!ok) {
        for (const capability of Object.keys(expected)) {
          if (this.pending.get(capability)?.until === until) this.pending.delete(capability);
        }
      }
    }
    if (!ok) throw new Error(this.homey.__('errors.order_failed'));
    this.app.getService().refreshSoon();
  }

  /** A capability's value as the orders given will leave it: a pending order first, else the device's value. */
  protected expectedValue<T>(capability: string): T | null {
    const pending = this.pending.get(capability);
    if (pending && Date.now() < pending.until) return pending.value as T;
    return this.currentValue<T>(capability);
  }

}
