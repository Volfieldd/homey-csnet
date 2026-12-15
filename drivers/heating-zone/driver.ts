import CsnetDriver from '../../lib/CsnetDriver.js';
import type { Preset } from '../../lib/csnet/commands.js';
import type { CsnetZone } from '../../lib/csnet/types.js';
import { HEATING_ZONE_TYPES, THERMOSTAT_MODE_TITLES, availableThermostatModes } from '../../lib/mapping.js';
import type HeatingZoneDevice from './device.js';

interface PresetArgs {
  device: HeatingZoneDevice;
  preset: Preset;
}

export default class HeatingZoneDriver extends CsnetDriver {

  protected override readonly zoneTypes = HEATING_ZONE_TYPES;

  protected override deviceName(zone: CsnetZone): string {
    return zone.roomName;
  }

  /** Only the modes the unit offers (heat and off without cooling). */
  protected override capabilitiesOptions(zone: CsnetZone): Record<string, Record<string, unknown>> {
    return {
      thermostat_mode: {
        values: availableThermostatModes(zone).map((id) => ({ id, title: THERMOSTAT_MODE_TITLES[id] })),
      },
    };
  }

  override async onInit(): Promise<void> {
    this.homey.flow.getActionCard('heating_zone_set_preset')
      .registerRunListener(async ({ device, preset }: PresetArgs) => device.setPreset(preset));
    this.homey.flow.getConditionCard('heating_zone_preset_is')
      .registerRunListener(async ({ device, preset }: PresetArgs) => device.getCapabilityValue('csnet_preset') === preset);
    this.homey.flow.getDeviceTriggerCard('heating_zone_preset_changed')
      .registerRunListener(async (args: { preset: Preset | 'any' }, state: { preset: Preset }) => args.preset === 'any' || args.preset === state.preset);
  }

}
