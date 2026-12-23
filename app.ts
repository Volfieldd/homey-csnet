import { randomUUID } from 'node:crypto';
import { EventEmitter } from 'node:events';
import Homey from 'homey';
import { CsnetClient } from './lib/csnet/CsnetClient.js';
import { CsnetService, type CsnetFailure, type CsnetSnapshot } from './lib/CsnetService.js';
import { dateParts } from './lib/energy.js';
import { Journal, type JournalRow } from './lib/journal.js';

const SETTING_USERNAME = 'username';
const SETTING_PASSWORD = 'password';
/** How often CSNet Manager is read, in minutes (the app's settings page). */
const SETTING_POLL_INTERVAL = 'poll_interval';
/** Whether a reading a minute is kept (the app's settings page), off by default. */
const SETTING_JOURNAL = 'journal';
/** The unguessable part of the journal's folder name, see lib/journal.ts. */
const SETTING_JOURNAL_TOKEN = 'journal_token';

/**
 * CSNet Home app.
 *
 * Owns the one CSNet Manager client and poller of the account. Devices listen to
 * `events`: `update` (CsnetSnapshot) and `failure` (CsnetFailure). The events object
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

  /** Track a pairing session until it closes. */
  pairingStarted(): () => void {
    this.pairing++;
    let open = true;
    return () => {
      if (open) this.pairing--;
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
    const username: unknown = this.homey.settings.get(SETTING_USERNAME);
    const password: unknown = this.homey.settings.get(SETTING_PASSWORD);
    if (typeof username === 'string' && typeof password === 'string' && username && password) {
      this.startService(this.createClient(username, password));
    }
    this.log('CSNet Home has been initialized');
  }

  override async onUninit(): Promise<void> {
    this.service?.stop();
    this.service = null;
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
    this.startService(client);
    return true;
  }

  /**
   * Forget the account once its last device is gone: the password should not stay on
   * the Homey for nothing. Adding a device asks for it again.
   */
  async forgetAccountIfUnused(deleted: Homey.Device): Promise<void> {
    this.deleted.add(deleted.getId());
    const others = Object.values(this.homey.drivers.getDrivers())
      .flatMap((driver) => driver.getDevices())
      .filter((device) => !this.deleted.has(device.getId()));
    if (others.length > 0 || this.pairing > 0) return;
    this.service?.stop();
    this.service = null;
    this.homey.settings.unset(SETTING_USERNAME);
    this.homey.settings.unset(SETTING_PASSWORD);
    this.log('Last device deleted: the CSNet account is forgotten');
  }

  /** The poll interval chosen in the app's settings, in ms (the service bounds it). */
  private get pollIntervalMs(): number {
    const minutes = Number(this.homey.settings.get(SETTING_POLL_INTERVAL));
    return Number.isFinite(minutes) && minutes > 0 ? minutes * 60_000 : 0;
  }

  private createClient(username: string, password: string): CsnetClient {
    return new CsnetClient({
      username,
      password,
      log: (...args) => this.log(...args),
      error: (...args) => this.error(...args),
      sleep: (ms) => new Promise<void>((resolve) => {
        this.homey.setTimeout(resolve, ms);
      }),
    });
  }

  private startService(client: CsnetClient): void {
    this.service?.stop();
    const service = new CsnetService<NodeJS.Timeout>(client, {
      setTimeout: (callback, ms) => this.homey.setTimeout(callback, ms),
      clearTimeout: (handle) => this.homey.clearTimeout(handle),
      setInterval: (callback, ms) => this.homey.setInterval(callback, ms),
      clearInterval: (handle) => this.homey.clearInterval(handle),
    }, Date.now, this.pollIntervalMs);
    service.on('update', (snapshot: CsnetSnapshot) => this.events.emit('update', snapshot));
    service.on('failure', (failure: CsnetFailure) => {
      this.error('CSNet poll failed', failure.consecutiveFailures, JSON.stringify(failure.problems));
      this.events.emit('failure', failure);
    });
    this.service = service;
    service.start();
  }

}
