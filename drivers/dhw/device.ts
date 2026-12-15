import CsnetZoneDevice from '../../lib/CsnetZoneDevice.js';
import type { CsnetSnapshot } from '../../lib/CsnetService.js';
import type { CsnetZone } from '../../lib/csnet/types.js';
import {
  antiLegionellaRunning, DHW_DEFAULT_MAX, dhwTargetRange, operationStatusId,
} from '../../lib/mapping.js';

/** What the dashboard widget shows of the tank. */
export interface DhwWidgetState {
  name: string;
  available: boolean;
  message: string | null;
  current: number | null;
  target: number | null;
  min: number;
  max: number;
  step: number;
  on: boolean | null;
  boost: boolean | null;
}

/** The event the widget listens to; its data is the device id and a DhwWidgetState. */
export const DHW_WIDGET_EVENT = 'dhw_state';

/** The domestic hot water tank. */
export default class DhwDevice extends CsnetZoneDevice {

  protected override async registerListeners(): Promise<void> {
    // devices paired before 0.1.0 had 0 ("what the unit reports") in this setting
    if (!(Number(this.getSetting('max_temperature')) > 0)) {
      await this.setSettings({ max_temperature: DHW_DEFAULT_MAX }).catch((err) => this.error('Could not set the default max', err));
    }
    const { parentId, zoneType } = this.zoneStore;

    this.registerCapabilityListener('target_temperature', async (value: number) => {
      const zone = this.requireZone();
      await this.order(
        () => this.app.getService().client.setTemperature(zoneType, parentId, zone.mode, value),
        { target_temperature: value },
      );
    });

    this.registerCapabilityListener('onoff', async (value: boolean) => {
      await this.order(
        () => this.app.getService().client.setDhwMode(parentId, value ? 'on' : 'off'),
        { onoff: value },
      );
    });

    // Boost (forced heating) also switches the tank on, as the CSNet web app does.
    // It is offered even where the unit reports hasBoost = false: some units say so
    // and run the boost anyway.
    this.registerCapabilityListener('power_boost', async (value: boolean) => {
      const { client } = this.app.getService();
      await this.order(
        () => (value ? client.setDhwMode(parentId, 'performance') : client.setDhwBoost(parentId, false)),
        value ? { power_boost: true, onoff: true } : { power_boost: false },
      );
    });
  }

  /** The tank as the dashboard widget shows it. */
  widgetState(): DhwWidgetState {
    const options = this.getCapabilityOptions('target_temperature') as { min?: number; max?: number; step?: number };
    const value = <T>(capability: string) => (this.hasCapability(capability) ? this.getCapabilityValue(capability) as T | null : null);
    return {
      name: this.getName(),
      available: this.getAvailable(),
      message: this.getAvailable() ? null : this.unavailableMessage,
      current: value<number>('measure_temperature'),
      target: value<number>('target_temperature'),
      min: options.min ?? 30,
      max: options.max ?? DHW_DEFAULT_MAX,
      step: options.step ?? 1,
      on: value<boolean>('onoff'),
      boost: value<boolean>('power_boost'),
    };
  }

  /** Set the target from the widget, within the range the device offers. */
  async setTargetFromWidget(value: number): Promise<void> {
    const { min, max, step } = this.widgetState();
    const target = Math.min(max, Math.max(min, Math.round(value / step) * step));
    await this.triggerCapabilityListener('target_temperature', target);
  }

  async setBoostFromWidget(on: boolean): Promise<void> {
    await this.triggerCapabilityListener('power_boost', on);
  }

  /** Tell open widgets when what they show changed. */
  private lastWidgetState = '';

  private async publishWidgetState(): Promise<void> {
    const state = this.widgetState();
    const json = JSON.stringify(state);
    if (json === this.lastWidgetState) return;
    this.lastWidgetState = json;
    await this.homey.api.realtime(DHW_WIDGET_EVENT, { id: this.getId(), state })
      .catch((err) => this.error('Could not update the widgets', err));
  }

  override async onSettings({ changedKeys }: { changedKeys: string[] }): Promise<void> {
    if (changedKeys.includes('max_temperature') && this.zone && this.snapshot) {
      // the new range applies once the settings are saved
      this.homey.setTimeout(() => {
        if (this.zone && this.snapshot) this.applyZone(this.zone, this.snapshot).catch((err) => this.error(err));
      }, 0);
    }
  }

  protected override async applyZone(zone: CsnetZone, snapshot: CsnetSnapshot): Promise<void> {
    const maxOverride = Number(this.getSetting('max_temperature')) || 0;
    const range = dhwTargetRange(zone, snapshot.devices, maxOverride);
    await this.ensureOptions('target_temperature', { min: range.min, max: range.max, step: range.step });

    await this.show('measure_temperature', zone.currentTemperature);
    await this.show('target_temperature', zone.settingTemperature);
    await this.show('onoff', zone.onOff === null ? null : zone.onOff === 1);
    await this.show('power_boost', zone.doingBoost);
    await this.showOperation(operationStatusId(zone.operationStatus), 'dhw_operation_changed');

    const running = antiLegionellaRunning(snapshot.devices, zone.parentId);
    const before = this.getCapabilityValue('csnet_antilegionella') as boolean | null;
    await this.show('csnet_antilegionella', running);
    if (running !== null && before !== null && running !== before) {
      const card = running ? 'dhw_antilegionella_started' : 'dhw_antilegionella_ended';
      await this.homey.flow.getDeviceTriggerCard(card).trigger(this).catch((err) => this.error('Flow trigger failed', err));
    }
    await this.publishWidgetState();
  }

}
