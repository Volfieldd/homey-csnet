import CsnetDevice from './CsnetDevice.js';
import type { CsnetSnapshot } from './CsnetService.js';
import { num } from './csnet/parse.js';
import type { CsnetZone } from './csnet/types.js';
import { boundTarget, type TargetRange } from './mapping.js';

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

  /** Where the zone is, from the store written at pairing. */
  protected get zoneStore(): ZoneStore {
    const store = this.getStore() as Record<string, unknown>;
    const parentId = num(store.parentId);
    const zoneType = num(store.zoneType);
    if (parentId === null || zoneType === null) throw new Error(this.homey.__('errors.zone_not_found'));
    return { parentId, zoneType };
  }

  /** Show the zone's readings. */
  protected abstract applyZone(zone: CsnetZone, snapshot: CsnetSnapshot): Promise<void>;

  protected override async applySnapshot(snapshot: CsnetSnapshot): Promise<string | null> {
    this.zone = snapshot.elements.zones.find((item) => item.key === this.zoneKey) ?? null;
    if (!this.zone) return this.homey.__('errors.zone_not_found');
    await this.applyZone(this.zone, snapshot);
    await this.showSchedule(this.zone);
    return null;
  }

  /**
   * Whether a weekly schedule (set in CSNet Manager or on the unit) drives the zone: it
   * may change the target at its next step. Devices paired before get the capability.
   */
  private async showSchedule(zone: CsnetZone): Promise<void> {
    if (zone.timerRunning === null) return;
    await this.ensureCapability('csnet_schedule', true);
    await this.show('csnet_schedule', zone.timerRunning);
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
  protected operationTitle(status: string): string {
    const capabilities = (this.homey.manifest as { capabilities?: Record<string, { values?: { id: string; title: Record<string, string> }[] }> })
      .capabilities ?? {};
    const title = capabilities.csnet_operation_status?.values?.find((value) => value.id === status)?.title;
    return title?.[this.homey.i18n.getLanguage()] ?? title?.en ?? status;
  }

  // ------------------------------------------------------------ dashboard widgets

  /** The range of the target temperature before the unit reports one. */
  protected abstract defaultTargetRange(): TargetRange;

  /** The range of the target temperature, as the device offers it. */
  protected targetRange(): TargetRange {
    const fallback = this.defaultTargetRange();
    const options = this.getCapabilityOptions('target_temperature') as { min?: number; max?: number; step?: number };
    return { min: options.min ?? fallback.min, max: options.max ?? fallback.max, step: options.step ?? fallback.step };
  }

  /**
   * A target as the unit can take it: rounded to the step and kept within the range.
   * Applied to every order (widget, Flow, app), so the reading that follows matches it.
   */
  protected boundedTarget(value: number): number {
    const target = boundTarget(value, this.targetRange());
    if (target === null) throw new Error(this.homey.__('widget.bad_value'));
    return target;
  }

  /** Set the target from a widget (the capability listener bounds it). */
  async setTargetFromWidget(value: number): Promise<void> {
    await this.triggerCapabilityListener('target_temperature', value);
  }

  /** The zone as last read, or an error for the user. */
  protected requireZone(): CsnetZone {
    if (!this.zone) throw new Error(this.homey.__('errors.no_reading_yet'));
    return this.zone;
  }

}
