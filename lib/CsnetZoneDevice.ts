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
  protected operationTitle(status: string): string {
    const capabilities = (this.homey.manifest as { capabilities?: Record<string, { values?: { id: string; title: Record<string, string> }[] }> })
      .capabilities ?? {};
    const title = capabilities.csnet_operation_status?.values?.find((value) => value.id === status)?.title;
    return title?.[this.homey.i18n.getLanguage()] ?? title?.en ?? status;
  }

  // ------------------------------------------------------------ dashboard widgets

  private lastWidgetState = '';

  /** A capability's value, or null when the device does not have it. */
  protected currentValue<T>(capability: string): T | null {
    return this.hasCapability(capability) ? this.getCapabilityValue(capability) as T | null : null;
  }

  /** The range of the target temperature, as the device offers it. */
  protected targetRange(fallback: { min: number; max: number; step: number }): { min: number; max: number; step: number } {
    const options = this.getCapabilityOptions('target_temperature') as { min?: number; max?: number; step?: number };
    return { min: options.min ?? fallback.min, max: options.max ?? fallback.max, step: options.step ?? fallback.step };
  }

  /** Set the target from a widget, rounded to the step and kept within the range. */
  async setTargetFromWidget(value: number): Promise<void> {
    const { min, max, step } = this.targetRange({ min: value, max: value, step: 0.5 });
    const target = Math.min(max, Math.max(min, Math.round(value / step) * step));
    await this.triggerCapabilityListener('target_temperature', target);
  }

  /** Tell open widgets that what they show changed (the event carries the device id). */
  protected async publishWidgetState(event: string, state: unknown): Promise<void> {
    const json = JSON.stringify(state);
    if (json === this.lastWidgetState) return;
    this.lastWidgetState = json;
    await this.homey.api.realtime(event, { id: this.getId(), state })
      .catch((err) => this.error('Could not update the widgets', err));
  }

  /** The zone as last read, or an error for the user. */
  protected requireZone(): CsnetZone {
    if (!this.zone) throw new Error(this.homey.__('errors.no_reading_yet'));
    return this.zone;
  }

}
