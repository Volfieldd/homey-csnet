import CsnetDriver, { type PairDevice } from '../../lib/CsnetDriver.js';
import type { CsnetSnapshot } from '../../lib/CsnetService.js';
import { num } from '../../lib/csnet/parse.js';
import { listIndoorUnits, unitModelName } from '../../lib/unit.js';
import type HeatPumpDevice from './device.js';
import { HEATPUMP_READINGS } from './readings.js';

type Args = { device: HeatPumpDevice };
type ReadingArgs = Args & { reading: string; value?: number };
type ReadingState = { reading: string; previous: number; value: number };
type CheckArgs = Args & { check: string };

/** One device per indoor unit: its readings, its alarms and the energy CSNet records. */
export default class HeatPumpDriver extends CsnetDriver {

  override async onInit(): Promise<void> {
    this.homey.flow.getConditionCard('heatpump_compressor_running')
      .registerRunListener(async ({ device }: Args) => device.getCapabilityValue('csnet_compressor') === true);
    this.homey.flow.getConditionCard('heatpump_defrosting')
      .registerRunListener(async ({ device }: Args) => device.getCapabilityValue('csnet_defrost') === true);
    this.homey.flow.getConditionCard('heatpump_backup_heater_running')
      .registerRunListener(async ({ device }: Args) => device.hasCapability('csnet_backup_heater')
        && device.getCapabilityValue('csnet_backup_heater') === true);
    this.homey.flow.getDeviceTriggerCard('heatpump_reading_changed')
      .registerRunListener(async ({ reading }: ReadingArgs, state: { reading: string }) => reading === state.reading);
    this.homey.flow.getDeviceTriggerCard('heatpump_reading_fell_below')
      .registerRunListener(async ({ reading, value }: ReadingArgs, state: ReadingState) => reading === state.reading
        && typeof value === 'number' && state.previous >= value && state.value < value);
    this.homey.flow.getDeviceTriggerCard('heatpump_reading_rose_above')
      .registerRunListener(async ({ reading, value }: ReadingArgs, state: ReadingState) => reading === state.reading
        && typeof value === 'number' && state.previous <= value && state.value > value);
    for (const card of ['heatpump_health_problem', 'heatpump_health_resolved']) {
      this.homey.flow.getDeviceTriggerCard(card)
        .registerRunListener(async ({ check }: CheckArgs, state: { check: string }) => check === 'any' || check === state.check);
    }
    this.homey.flow.getConditionCard('heatpump_health_problem_active')
      .registerRunListener(async ({ device, check }: CheckArgs) => device.hasHealthProblem(check));
    this.homey.flow.getConditionCard('heatpump_reading_above')
      .registerRunListener(async ({ device, reading, value }: ReadingArgs) => {
        const capability = HEATPUMP_READINGS[reading];
        // the optional readings exist only on units that report them
        const current = capability && device.hasCapability(capability) ? device.getCapabilityValue(capability) as number | null : null;
        return typeof current === 'number' && typeof value === 'number' && current > value;
      });
  }

  protected override listDevices(snapshot: CsnetSnapshot): PairDevice[] {
    return listIndoorUnits(snapshot.devices).flatMap((indoor) => {
      const indoorId = num(indoor.id);
      if (indoorId === null) return [];
      return [{
        name: unitModelName(indoor) ?? this.homey.__('device.heatpump'),
        data: { id: `unit-${indoorId}` },
        store: { indoorId },
      }];
    });
  }

}
