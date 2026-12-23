import { randomUUID } from 'node:crypto';
import { EventEmitter } from 'node:events';
import Homey from 'homey';
import { CsnetClient } from './lib/csnet/CsnetClient.js';
import { AUTH_FAILED_RETRY_MS } from './lib/csnet/constants.js';
import { CsnetService, type CsnetFailure, type CsnetSnapshot } from './lib/CsnetService.js';
import { dateParts } from './lib/energy.js';
import { Journal, type JournalRow } from './lib/journal.js';
import { UNIT_SETTINGS, resolveUnits, type Units } from './lib/units.js';

const SETTING_USERNAME = 'username';
const SETTING_PASSWORD = 'password';
/** How often CSNet Manager is read, in minutes (the app's settings page). */
const SETTING_POLL_INTERVAL = 'poll_interval';
/** Whether a reading a minute is kept (the app's settings page), off by default. */
const SETTING_JOURNAL = 'journal';
/** The unguessable part of the journal's folder name, see lib/journal.ts. */
const SETTING_JOURNAL_TOKEN = 'journal_token';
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

  /** The readings kept on Homey. */
  get journal(): Journal {
    if (!this.journalFiles) {
      let token: unknown = this.homey.settings.get(SETTING_JOURNAL_TOKEN);
      if (typeof token !== 'string' || !token) {
        token = randomUUID();
        this.homey.settings.set(SETTING_JOURNAL_TOKEN, token);
      }
      this.journalFiles = new Journal(`/userdata/journal-${token as string}`);
    }
    return this.journalFiles;
  }

  private get today(): string {
    const { year, month, day } = dateParts(new Date(), this.homey.clock.getTimezone());
    return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  }

  /** Keep a reading, when the journal is on. A full disk must not stop the monitoring. */
  async record(row: JournalRow): Promise<void> {
    if (this.homey.settings.get(SETTING_JOURNAL) !== true) return;
    await this.journal.append(this.today, row).catch((err) => this.error('Could not write the journal', err));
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
    // old days go even when the journal has been turned off since
    await this.journal.purge(this.today).catch((err) => this.error('Could not purge the journal', err));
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
