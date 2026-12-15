import CsnetDriver from '../../lib/CsnetDriver.js';
import type { CsnetZone } from '../../lib/csnet/types.js';
import { DHW_ZONE_TYPES } from '../../lib/mapping.js';
import type DhwDevice from './device.js';

export default class DhwDriver extends CsnetDriver {

  protected override readonly zoneTypes = DHW_ZONE_TYPES;

  protected override deviceName(zone: CsnetZone): string {
    return zone.roomName || this.homey.__('device.dhw');
  }

  override async onInit(): Promise<void> {
    this.homey.flow.getConditionCard('dhw_antilegionella_running')
      .registerRunListener(async ({ device }: { device: DhwDevice }) => device.getCapabilityValue('csnet_antilegionella') === true);
    this.homey.flow.getConditionCard('dhw_heating')
      .registerRunListener(async ({ device }: { device: DhwDevice }) => device.getCapabilityValue('csnet_operation_status') === 'dhw_on');
  }

}
