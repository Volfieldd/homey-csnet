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

  /**
   * Show the operation status and run the driver's "operation changed" card (not on the
   * first reading). The card's token is the status as the device shows it.
   */
  protected async showOperation(status: string | null, card: string): Promise<void> {
    if (status === null) return;
    const before = this.getCapabilityValue('csnet_operation_status') as string | null;
    await this.show('csnet_operation_status', status);
    if (before === null || before === status) return;
    await this.homey.flow.getDeviceTriggerCard(card)
      .trigger(this, { operation: this.operationTitle(status) }, { operation: status })
      .catch((err) => this.error(`Could not run ${card}`, err));
  }

  /** The title of an operation status in the user's language, from the capability. */
  private operationTitle(status: string): string {
    const capabilities = (this.homey.manifest as { capabilities?: Record<string, { values?: { id: string; title: Record<string, string> }[] }> })
      .capabilities ?? {};
    const title = capabilities.csnet_operation_status?.values?.find((value) => value.id === status)?.title;
    return title?.[this.homey.i18n.getLanguage()] ?? title?.en ?? status;
  }

  /** The zone as last read, or an error for the user. */
  protected requireZone(): CsnetZone {
    if (!this.zone) throw new Error(this.homey.__('errors.no_reading_yet'));
    return this.zone;
  }

}
