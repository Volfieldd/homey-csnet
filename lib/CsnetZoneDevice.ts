import CsnetDevice from './CsnetDevice.js';
import type { CsnetSnapshot } from './CsnetService.js';
import type { CsnetZone } from './csnet/types.js';

export interface ZoneStore {
  parentId: number;
  zoneType: number;
}

/**
 * A device for one CSNet zone (circuit or hot water tank). Data id: the zone key.
 * Subclasses map the zone to capabilities in `applyZone`.
 */
export default abstract class CsnetZoneDevice extends CsnetDevice {

  protected zone: CsnetZone | null = null;

  protected get zoneKey(): string {
    return (this.getData() as { id: string }).id;
  }

  protected get zoneStore(): ZoneStore {
    return this.getStore() as ZoneStore;
  }

  /** Show the zone's readings. */
  protected abstract applyZone(zone: CsnetZone, snapshot: CsnetSnapshot): Promise<void>;

  protected override async applySnapshot(snapshot: CsnetSnapshot): Promise<boolean> {
    this.zone = snapshot.elements.zones.find((item) => item.key === this.zoneKey) ?? null;
    if (!this.zone) return false;
    await this.applyZone(this.zone, snapshot);
    return true;
  }

  /** The zone as last read, or an error for the user. */
  protected requireZone(): CsnetZone {
    if (!this.zone) throw new Error(this.homey.__('errors.no_reading_yet'));
    return this.zone;
  }

}
