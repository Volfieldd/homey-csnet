import CsnetDevice from '../../lib/CsnetDevice.js';
import type { CsnetSnapshot } from '../../lib/CsnetService.js';
import type { Preset } from '../../lib/csnet/commands.js';
import type { CsnetZone } from '../../lib/csnet/types.js';
import {
  availableThermostatModes, hasPreset, heatingTargetRange, operationStatusId, preset, thermostatMode,
  type ThermostatMode,
} from '../../lib/mapping.js';

const MODE_TITLES: Record<ThermostatMode, { en: string; fr: string }> = {
  heat: { en: 'Heat', fr: 'Chauffage' },
  cool: { en: 'Cool', fr: 'Rafraîchissement' },
  auto: { en: 'Auto', fr: 'Auto' },
  off: { en: 'Off', fr: 'Arrêt' },
};

/** A heating circuit (C1 or C2), controlled on the room or on the water temperature. */
export default class HeatingZoneDevice extends CsnetDevice {

  protected override async registerListeners(): Promise<void> {
    this.registerCapabilityListener('target_temperature', async (value: number) => {
      const zone = this.requireZone();
      await this.order(
        () => this.app.getService().client.setTemperature(this.zoneStore.zoneType, this.zoneStore.parentId, zone.mode, value),
        { target_temperature: value },
      );
    });

    this.registerCapabilityListener('thermostat_mode', async (value: ThermostatMode) => {
      const zone = this.requireZone();
      if (!availableThermostatModes(zone).includes(value)) {
        throw new Error(this.homey.__('errors.mode_not_supported'));
      }
      await this.order(
        () => this.app.getService().client.setHvacMode(this.zoneStore.zoneType, this.zoneStore.parentId, value),
        { thermostat_mode: value },
      );
    });

    this.registerCapabilityListener('csnet_preset', async (value: Preset) => this.setPreset(value));
  }

  /** Eco / comfort, from the capability or a Flow card. */
  async setPreset(value: Preset): Promise<void> {
    const zone = this.requireZone();
    if (!hasPreset(zone)) throw new Error(this.homey.__('errors.preset_not_supported'));
    const previous = this.getCapabilityValue('csnet_preset') as Preset | null;
    await this.order(
      () => this.app.getService().client.setPreset(this.zoneStore.zoneType, this.zoneStore.parentId, value, {
        mode: zone.mode,
        onOff: zone.onOff,
      }),
      { csnet_preset: value },
    );
    if (this.hasCapability('csnet_preset') && previous !== value) {
      await this.setCapabilityValue('csnet_preset', value);
      await this.triggerPresetChanged(value);
    }
  }

  private async triggerPresetChanged(value: Preset): Promise<void> {
    await this.homey.flow.getDeviceTriggerCard('heating_zone_preset_changed')
      .trigger(this, { preset: this.homey.__(`preset.${value}`) }, { preset: value })
      .catch((err) => this.error('Flow trigger failed', err));
  }

  protected override async applyZone(zone: CsnetZone, snapshot: CsnetSnapshot): Promise<void> {
    const range = heatingTargetRange(zone, snapshot.devices);
    await this.ensureOptions('target_temperature', { min: range.min, max: range.max, step: range.step });

    const modes = availableThermostatModes(zone);
    await this.ensureOptions('thermostat_mode', {
      values: modes.map((id) => ({ id, title: MODE_TITLES[id] })),
    }).catch((err) => this.error('Could not restrict the thermostat modes', err));

    await this.show('measure_temperature', zone.currentTemperature);
    await this.show('target_temperature', zone.settingTemperature);
    await this.show('thermostat_mode', thermostatMode(zone));
    await this.show('csnet_operation_status', operationStatusId(zone.operationStatus));

    await this.ensureCapability('csnet_preset', hasPreset(zone));
    const current = preset(zone);
    if (current && this.hasCapability('csnet_preset')) {
      const before = this.getCapabilityValue('csnet_preset') as Preset | null;
      await this.show('csnet_preset', current);
      const after = this.getCapabilityValue('csnet_preset') as Preset | null;
      // a change made elsewhere (CSNet app, unit controller, schedule)
      if (before !== null && after !== before) await this.triggerPresetChanged(current);
    }
  }

}
