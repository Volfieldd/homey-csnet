import Homey from 'homey';
import type PairSession from 'homey/lib/PairSession.js';
import type CsnetApp from '../app.js';
import type { CsnetSnapshot } from './CsnetService.js';
import type { CsnetZone } from './csnet/types.js';

export interface PairDevice {
  name: string;
  data: { id: string };
  store?: Record<string, unknown>;
  capabilitiesOptions?: Record<string, Record<string, unknown>>;
}

interface Credentials {
  username: string;
  password: string;
}

/**
 * Pairing shared by the drivers: sign in to CSNet Manager (skipped when the app already
 * has an account), then list this driver's devices (by default its zones).
 */
export default abstract class CsnetDriver extends Homey.Driver {

  /** elementType values this driver pairs (zone drivers). */
  protected readonly zoneTypes: readonly number[] = [];

  /** Name of a new zone device. */
  protected deviceName(zone: CsnetZone): string {
    return zone.roomName;
  }

  /**
   * Capability options of a new device. Some (the values of an enum such as
   * thermostat_mode) can only be set here: setCapabilityOptions refuses them later.
   */
  protected capabilitiesOptions(_zone: CsnetZone): Record<string, Record<string, unknown>> | undefined {
    return undefined;
  }

  protected get app(): CsnetApp {
    return this.homey.app as CsnetApp;
  }

  private async login({ username, password }: Credentials): Promise<boolean> {
    const user = String(username ?? '').trim();
    if (!user || !password) throw new Error(this.homey.__('pair.missing_credentials'));
    if (!(await this.app.signIn(user, password))) {
      throw new Error(this.homey.__('pair.login_failed'));
    }
    return true;
  }

  override async onPair(session: PairSession): Promise<void> {
    const ended = this.app.pairingStarted();
    session.setHandler('disconnect', async () => ended());
    session.setHandler('showView', async (view: string) => {
      // skip the login only while the account works: after refused credentials, ask again
      if (view === 'login_credentials' && this.app.hasCredentials && this.app.getService().snapshot
        && !this.app.getService().client.authFailed) {
        await session.nextView();
      }
    });
    session.setHandler('login', async (credentials: Credentials) => this.login(credentials));
    session.setHandler('list_devices', async () => {
      const snapshot = await this.app.getService().refresh();
      if (!snapshot) throw new Error(this.homey.__('errors.cloud_unreachable'));
      return this.listDevices(snapshot);
    });
  }

  /** Devices to offer: by default the zones of this driver's types. */
  protected listDevices(snapshot: CsnetSnapshot): PairDevice[] {
    return snapshot.elements.zones
      .filter((zone) => zone.zoneType !== null && zone.parentId !== null && this.zoneTypes.includes(zone.zoneType))
      .map((zone) => ({
        name: this.deviceName(zone),
        data: { id: zone.key },
        store: { parentId: zone.parentId, zoneType: zone.zoneType },
        capabilitiesOptions: this.capabilitiesOptions(zone),
      }));
  }

  /** New credentials for the account (all devices share it). */
  override async onRepair(session: PairSession): Promise<void> {
    session.setHandler('login', async (credentials: Credentials) => {
      const ok = await this.login(credentials);
      await session.done();
      return ok;
    });
  }

}
