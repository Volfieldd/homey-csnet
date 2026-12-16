import { EventEmitter } from 'node:events';
import Homey from 'homey';
import { CsnetClient } from './lib/csnet/CsnetClient.js';
import { CsnetService, type CsnetFailure, type CsnetSnapshot } from './lib/CsnetService.js';

const SETTING_USERNAME = 'username';
const SETTING_PASSWORD = 'password';

/**
 * CSNet Home app.
 *
 * Owns the one CSNet Manager client and poller of the account. Devices listen to
 * `events`: `update` (CsnetSnapshot) and `failure` (CsnetFailure). The events object
 * outlives the service, which is replaced when the credentials change.
 */
export default class CsnetApp extends Homey.App {

  readonly events = new EventEmitter();
  private service: CsnetService | null = null;

  override async onInit(): Promise<void> {
    this.events.setMaxListeners(50);
    const username = this.homey.settings.get(SETTING_USERNAME) as string | null;
    const password = this.homey.settings.get(SETTING_PASSWORD) as string | null;
    if (username && password) this.startService(username, password);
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
  getService(): CsnetService {
    if (!this.service) throw new Error(this.homey.__('errors.no_account'));
    return this.service;
  }

  /** Check credentials against CSNet Manager without keeping them. */
  async validateCredentials(username: string, password: string): Promise<boolean> {
    return CsnetClient.validateCredentials({
      username,
      password,
      log: (...args) => this.log(...args),
      error: (...args) => this.error(...args),
    });
  }

  /** Keep new credentials and start over with them. */
  async setCredentials(username: string, password: string): Promise<void> {
    this.homey.settings.set(SETTING_USERNAME, username);
    this.homey.settings.set(SETTING_PASSWORD, password);
    this.startService(username, password);
  }

  /**
   * Forget the account once its last device is gone: the password should not stay on
   * the Homey for nothing. Adding a device asks for it again.
   */
  async forgetAccountIfUnused(deleted: Homey.Device): Promise<void> {
    const others = Object.values(this.homey.drivers.getDrivers())
      .flatMap((driver) => driver.getDevices())
      .filter((device) => device.getId() !== deleted.getId());
    if (others.length > 0) return;
    this.service?.stop();
    this.service = null;
    this.homey.settings.unset(SETTING_USERNAME);
    this.homey.settings.unset(SETTING_PASSWORD);
    this.log('Last device deleted: the CSNet account is forgotten');
  }

  private startService(username: string, password: string): void {
    this.service?.stop();
    const client = new CsnetClient({
      username,
      password,
      log: (...args) => this.log(...args),
      error: (...args) => this.error(...args),
      sleep: (ms) => new Promise<void>((resolve) => {
        this.homey.setTimeout(resolve, ms);
      }),
    });
    const service = new CsnetService(client, {
      setTimeout: (callback, ms) => this.homey.setTimeout(callback, ms),
      clearTimeout: (handle) => this.homey.clearTimeout(handle as NodeJS.Timeout),
      setInterval: (callback, ms) => this.homey.setInterval(callback, ms),
      clearInterval: (handle) => this.homey.clearInterval(handle as NodeJS.Timeout),
    });
    service.on('update', (snapshot: CsnetSnapshot) => this.events.emit('update', snapshot));
    service.on('failure', (failure: CsnetFailure) => {
      this.error('CSNet poll failed', failure.consecutiveFailures, JSON.stringify(failure.problems));
      this.events.emit('failure', failure);
    });
    this.service = service;
    service.start();
  }

}
