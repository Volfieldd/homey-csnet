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

  /**
   * Heat and off come from the manifest. A unit that also cools or has an auto mode
   * gets its own list at pairing.
   */
  protected override capabilitiesOptions(zone: CsnetZone): Record<string, Record<string, unknown>> | undefined {
    const modes = availableThermostatModes(zone);
    if (modes.every((mode) => mode === 'heat' || mode === 'off')) return undefined;
    return {
      thermostat_mode: {
        values: modes.map((id) => ({ id, title: THERMOSTAT_MODE_TITLES[id] })),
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
    this.homey.flow.getConditionCard('heating_zone_running')
      .registerRunListener(async ({ device }: { device: HeatingZoneDevice }) => ['heat_thermo_on', 'cool_thermo_on']
        .includes(device.getCapabilityValue('csnet_operation_status') as string));
    this.homey.flow.getConditionCard('heating_zone_schedule_active')
      .registerRunListener(async ({ device }: { device: HeatingZoneDevice }) => device.getCapabilityValue('csnet_schedule') === true);
    this.homey.flow.getActionCard('heating_zone_boost_start')
      .registerRunListener(async ({ device, offset }: { device: HeatingZoneDevice; offset: number }) => device.startBoost(offset));
    this.homey.flow.getActionCard('heating_zone_boost_stop')
      .registerRunListener(async ({ device }: { device: HeatingZoneDevice }) => device.stopBoost());
    this.homey.flow.getConditionCard('heating_zone_boost_active')
      .registerRunListener(async ({ device }: { device: HeatingZoneDevice }) => device.boostRunning() !== null);
  }

}
