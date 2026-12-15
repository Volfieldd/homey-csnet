import CsnetDriver, { type PairDevice } from '../../lib/CsnetDriver.js';
import type { CsnetSnapshot } from '../../lib/CsnetService.js';
import { num } from '../../lib/csnet/parse.js';
import { listIndoorUnits, unitModelName } from '../../lib/unit.js';
import type HeatPumpDevice from './device.js';

type Args = { device: HeatPumpDevice };

/** One device per indoor unit: its readings, its alarms and the energy CSNet records. */
export default class HeatPumpDriver extends CsnetDriver {

  override async onInit(): Promise<void> {
    this.homey.flow.getConditionCard('heatpump_compressor_running')
      .registerRunListener(async ({ device }: Args) => device.getCapabilityValue('csnet_compressor') === true);
    this.homey.flow.getConditionCard('heatpump_defrosting')
      .registerRunListener(async ({ device }: Args) => device.getCapabilityValue('csnet_defrost') === true);
  }

  protected override listDevices(snapshot: CsnetSnapshot): PairDevice[] {
    return listIndoorUnits(snapshot.devices).map((indoor) => {
      const indoorId = num(indoor.id) as number;
      return {
        name: unitModelName(indoor) ?? this.homey.__('device.heatpump'),
        data: { id: `unit-${indoorId}` },
        store: { indoorId },
      };
    });
  }

}
