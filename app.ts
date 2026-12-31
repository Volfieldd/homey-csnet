import { randomUUID } from 'node:crypto';
import { EventEmitter } from 'node:events';
import Homey from 'homey';
import { CsnetClient } from './lib/csnet/CsnetClient.js';
import { AUTH_FAILED_RETRY_MS } from './lib/csnet/constants.js';
import { num } from './lib/csnet/parse.js';
import { healthSettings } from './lib/health.js';
import {
  boundPollInterval, CsnetService, type CsnetFailure, type CsnetSnapshot,
} from './lib/CsnetService.js';
import { HistoryStore } from './lib/history/store.js';
import { Journal, type JournalRow } from './lib/journal.js';
import {
  Maintenance, SETTING_HISTORY_DAYS, SETTING_INTERVENTION_DAYS, SETTING_JOURNAL_DAYS, type UnitInfo,
} from './lib/maintenance/maintenance.js';
import { createReportService } from './lib/report/service.js';
import { alarmUnit, indoorUnitById } from './lib/unit.js';
import { UNIT_SETTINGS, resolveUnits, type Units } from './lib/units.js';

const SETTING_USERNAME = 'username';
const SETTING_PASSWORD = 'password';
/** How often CSNet Manager is read, in minutes (the app's settings page). */
const SETTING_POLL_INTERVAL = 'poll_interval';
/** The unguessable part of the journal's folder name, see lib/journal.ts. */
const SETTING_JOURNAL_TOKEN = 'journal_token';
/** The same for the history's folder. */
const SETTING_HISTORY_TOKEN = 'history_token';
/** The browser the app says it is to CSNet Manager; empty: the default one. */
const SETTING_USER_AGENT = 'user_agent';
/** Until when logins wait after repeated refusals (ms), kept across restarts. */
const SETTING_AUTH_PAUSED_UNTIL = 'authPausedUntil';
/**
 * How long after the app starts or a pairing closes the account is checked for a device:
 * long enough for Homey to start the drivers, or to create the devices just added.
 */
const UNUSED_ACCOUNT_CHECK_MS = 2 * 60_000;

/** A setting as an HTTP header value: printable ASCII only, or nothing. */
const headerValue = (value: unknown) => (typeof value === 'string' ? value.replace(/[^\x20-\x7e]/g, '').slice(0, 300) : '');

/**
 * CSNet Home app.
 *
 * Owns the one CSNet Manager client and poller of the account. Devices listen to
 * `events`: `update` (CsnetSnapshot), `failure` (CsnetFailure) and `units` (Units, when
 * the user picks other units in the app's settings). The events object
 * outlives the service, which is replaced when the credentials change.
 */
export default class CsnetApp extends Homey.App {

  readonly events = new EventEmitter();
  private service: CsnetService<NodeJS.Timeout> | null = null;
  /** Pairing sessions open now: the account must not be forgotten under them. */
  private pairing = 0;
  /** Devices deleted, which getDevices may still list while they go. */
  private readonly deleted = new Set<string>();
  private journalFiles: Journal | null = null;
  private maintenanceSide: Maintenance | null = null;

  /** A folder of /userdata/ whose name cannot be guessed (its files are served without signing in). */
  private privateFolder(setting: string, prefix: string): string {
    let token: unknown = this.homey.settings.get(setting);
    if (typeof token !== 'string' || !token) {
      token = randomUUID();
      this.homey.settings.set(setting, token);
    }
    return `/userdata/${prefix}-${token as string}`;
  }

  /** The readings kept on Homey. */
  get journal(): Journal {
    this.journalFiles ??= new Journal(this.privateFolder(SETTING_JOURNAL_TOKEN, 'journal'));
    return this.journalFiles;
  }

  /** The history, the event log, the interventions and the reports. */
  get maintenance(): Maintenance {
    this.maintenanceSide ??= new Maintenance({
      host: {
        settings: this.homey.settings,
        units: () => this.heatPumps(),
        t: (key, values) => this.homey.__(key, values),
        language: () => this.homey.i18n.getLanguage(),
        timeZone: () => this.homey.clock.getTimezone(),
        appVersion: () => String((this.homey.manifest as { version?: unknown }).version ?? ''),
        displayUnits: () => this.units,
        now: () => Date.now(),
        pollIntervalMs: () => this.pollInterval,
        error: (message, err) => this.error(message, err),
        forgetMonitoring: () => this.forgetMonitoring(),
      },
      journal: this.journal,
      history: new HistoryStore(this.privateFolder(SETTING_HISTORY_TOKEN, 'history'), {
        error: (message, err) => this.error(message, err),
      }),
      createReports: (sources) => createReportService(sources, (callback, ms) => this.homey.setTimeout(callback, ms)),
    });
    return this.maintenanceSide;
  }

  /** The indoor units of this app's heat pump devices. */
  private heatPumps(): UnitInfo[] {
    let devices: Homey.Device[];
    try {
      devices = this.homey.drivers.getDriver('heatpump').getDevices();
    } catch {
      return [];
    }
    const installation = this.service?.snapshot?.devices ?? null;
    return devices.flatMap((device) => {
      const id = num((device.getStore() as Record<string, unknown>).indoorId);
      if (id === null || this.deleted.has(device.getId())) return [];
      const indoor = installation ? indoorUnitById(installation, id) : null;
      const { shortRunStarts, shortRunMinutes } = healthSettings(device.getSettings() as Record<string, unknown>);
      return [{
        id,
        name: device.getName(),
        shortCycling: { startsPerHour: shortRunStarts!, medianRunMinutes: shortRunMinutes! },
        unitModel: indoor ? alarmUnit(indoor).unitModel ?? null : null,
        ouCapacityCode: indoor ? num((indoor.heatingStatus as Record<string, unknown>).ouCapacityCode) : null,
      }];
    });
  }

  /** Have every heat pump forget what its monitoring remembers (the data was deleted). */
  private async forgetMonitoring(): Promise<void> {
    let devices: (Homey.Device & { forgetMonitoring?(): Promise<void> })[];
    try {
      devices = this.homey.drivers.getDriver('heatpump').getDevices();
    } catch {
      return;
    }
    for (const device of devices) await device.forgetMonitoring?.();
  }

  /** Keep a reading, when the journal is on. */
  async record(row: JournalRow): Promise<void> {
    await this.maintenance.record(row);
  }

  /** How often CSNet Manager is read, in ms. */
  get pollInterval(): number {
    return this.service?.pollInterval ?? boundPollInterval(this.pollIntervalMs);
  }

  private unusedCheck: NodeJS.Timeout | null = null;

  /** Track a pairing session until it closes; then check the account was used. */
  pairingStarted(): () => void {
    this.pairing++;
    let open = true;
    return () => {
      if (open) {
        this.pairing--;
        this.checkAccountUsedSoon();
      }
      open = false;
    };
  }

  override async onInit(): Promise<void> {
    this.events.setMaxListeners(50);
    // the retention chosen first; old days go even when the journal has been turned off since.
    // Not awaited: summing up months of journal takes a while, readings wait for it.
    this.maintenance.applyRetention()
      .catch((err) => this.error('Could not apply the retention', err))
      .then(() => this.maintenance.importJournal())
      .catch((err) => this.error('Could not build the history from the journal', err));
    this.homey.settings.on('set', (key: string) => {
      if (key !== SETTING_JOURNAL_DAYS && key !== SETTING_HISTORY_DAYS && key !== SETTING_INTERVENTION_DAYS) return;
      this.maintenance.applyRetention().catch((err) => this.error('Could not apply the retention', err));
    });
    this.homey.settings.on('set', (key: string) => {
      if (key !== SETTING_POLL_INTERVAL || !this.service) return;
      this.service.setPollInterval(this.pollIntervalMs);
      this.log('Poll interval', this.service.pollInterval / 60_000, 'min');
    });
    this.homey.settings.on('set', (key: string) => {
      if (key !== SETTING_USER_AGENT || !this.service) return;
      // the client carries the header: sign in again with a new one
      const username = this.homey.settings.get(SETTING_USERNAME) as string;
      const password = this.homey.settings.get(SETTING_PASSWORD) as string;
      this.startService(this.createClient(username, password));
    });
    this.homey.settings.on('set', (key: string) => {
      if ((Object.values(UNIT_SETTINGS) as string[]).includes(key)) this.events.emit('units', this.units);
    });
    const username: unknown = this.homey.settings.get(SETTING_USERNAME);
    const password: unknown = this.homey.settings.get(SETTING_PASSWORD);
    if (typeof username === 'string' && typeof password === 'string' && username && password) {
      this.startService(this.createClient(username, password));
      this.checkAccountUsedSoon();
    }
    this.log('CSNet Home has been initialized');
  }

  override async onUninit(): Promise<void> {
    if (this.unusedCheck) this.homey.clearTimeout(this.unusedCheck);
    this.service?.stop();
    this.service = null;
    await this.maintenance.flush().catch((err) => this.error('Could not save the history', err));
  }

  /** The units to show values in: the user's choice, else the Homey's unit system. */
  get units(): Units {
    return resolveUnits({
      temperature: this.homey.settings.get(UNIT_SETTINGS.temperature),
      pressure: this.homey.settings.get(UNIT_SETTINGS.pressure),
      flow: this.homey.settings.get(UNIT_SETTINGS.flow),
    }, this.homey.i18n.getUnits());
  }

  get hasCredentials(): boolean {
    return this.service !== null;
  }

  /** The service, or an error telling the user to add a device first. */
  getService(): CsnetService<NodeJS.Timeout> {
    if (!this.service) throw new Error(this.homey.__('errors.no_account'));
    return this.service;
  }

  /**
   * Sign in with new credentials. When CSNet accepts them, keep them and start over
   * with this signed-in client (no second login); otherwise change nothing.
   */
  async signIn(username: string, password: string): Promise<boolean> {
    const client = this.createClient(username, password);
    if (!(await client.login())) return false;
    this.homey.settings.set(SETTING_USERNAME, username);
    this.homey.settings.set(SETTING_PASSWORD, password);
    this.homey.settings.unset(SETTING_AUTH_PAUSED_UNTIL);
    this.startService(client);
    return true;
  }

  /**
   * Forget the account once its last device is gone: the password should not stay on
   * the Homey for nothing. Adding a device asks for it again.
   */
  async forgetAccountIfUnused(deleted: Homey.Device): Promise<void> {
    this.deleted.add(deleted.getId());
    if (this.forgetIfNoDevice()) this.log('Last device deleted: the CSNet account is forgotten');
    // a pairing open now: check again once it closes (see pairingStarted)
  }

  /**
   * A little later, forget the account if no device uses it: a pairing closed without
   * adding any, or the last device deleted while a pairing was open.
   */
  private checkAccountUsedSoon(): void {
    if (this.unusedCheck) this.homey.clearTimeout(this.unusedCheck);
    this.unusedCheck = this.homey.setTimeout(() => {
      this.unusedCheck = null;
      if (this.forgetIfNoDevice()) this.log('No device uses the CSNet account: it is forgotten');
    }, UNUSED_ACCOUNT_CHECK_MS);
  }

  /** Stop polling and erase the credentials when no device is left and no pairing is open. */
  private forgetIfNoDevice(): boolean {
    if (this.pairing > 0 || !this.homey.settings.get(SETTING_USERNAME)) return false;
    const devices = Object.values(this.homey.drivers.getDrivers())
      .flatMap((driver) => driver.getDevices())
      .filter((device) => !this.deleted.has(device.getId()));
    if (devices.length > 0) return false;
    this.service?.stop();
    this.service = null;
    this.homey.settings.unset(SETTING_USERNAME);
    this.homey.settings.unset(SETTING_PASSWORD);
    this.homey.settings.unset(SETTING_AUTH_PAUSED_UNTIL);
    return true;
  }

  /** The poll interval chosen in the app's settings, in ms (the service bounds it). */
  private get pollIntervalMs(): number {
    const minutes = Number(this.homey.settings.get(SETTING_POLL_INTERVAL));
    return Number.isFinite(minutes) && minutes > 0 ? minutes * 60_000 : 0;
  }

  private createClient(username: string, password: string): CsnetClient {
    const client = new CsnetClient({
      username,
      password,
      userAgent: headerValue(this.homey.settings.get(SETTING_USER_AGENT)),
      log: (...args) => this.log(...args),
      error: (...args) => this.error(...args),
      sleep: (ms) => new Promise<void>((resolve) => {
        this.homey.setTimeout(resolve, ms);
      }),
    });
    // refused credentials before a restart: keep waiting rather than try them again
    const pausedUntil: unknown = this.homey.settings.get(SETTING_AUTH_PAUSED_UNTIL);
    if (typeof pausedUntil === 'number' && pausedUntil > Date.now()) client.pauseLogins(pausedUntil);
    return client;
  }

  /** Whether a pause after refused credentials is recorded. */
  private get authPaused(): boolean {
    return typeof this.homey.settings.get(SETTING_AUTH_PAUSED_UNTIL) === 'number';
  }

  private startService(client: CsnetClient): void {
    this.service?.stop();
    const service = new CsnetService<NodeJS.Timeout>(client, {
      setTimeout: (callback, ms) => this.homey.setTimeout(callback, ms),
      clearTimeout: (handle) => this.homey.clearTimeout(handle),
      setInterval: (callback, ms) => this.homey.setInterval(callback, ms),
      clearInterval: (handle) => this.homey.clearInterval(handle),
    }, Date.now, this.pollIntervalMs);
    service.on('update', (snapshot: CsnetSnapshot) => {
      if (this.authPaused) this.homey.settings.unset(SETTING_AUTH_PAUSED_UNTIL);
      this.events.emit('update', snapshot);
    });
    service.on('failure', (failure: CsnetFailure) => {
      if (failure.authFailed && !this.authPaused) {
        this.homey.settings.set(SETTING_AUTH_PAUSED_UNTIL, Date.now() + AUTH_FAILED_RETRY_MS);
      }
      this.error('CSNet poll failed', failure.consecutiveFailures, JSON.stringify(failure.problems));
      this.events.emit('failure', failure);
    });
    this.service = service;
    service.start();
  }

}
