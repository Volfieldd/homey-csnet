import CsnetDevice from '../../lib/CsnetDevice.js';
import type { CsnetSnapshot } from '../../lib/CsnetService.js';
import {
  cop, dateParts, energySummary, type EnergyAmounts,
} from '../../lib/energy.js';
import { indoorUnitById, unitReadings } from '../../lib/unit.js';

/** The indoor unit: temperatures, water circuit, compressor, alarms and energy. */
export default class HeatPumpDevice extends CsnetDevice {

  private get indoorId(): number {
    return (this.getStore() as { indoorId: number }).indoorId;
  }

  protected override async registerListeners(): Promise<void> {
    // sensors only
  }

  protected override async applySnapshot(snapshot: CsnetSnapshot): Promise<boolean> {
    // the units list may be missing from one poll: keep the last values then
    if (!snapshot.devices) return true;
    const indoor = indoorUnitById(snapshot.devices, this.indoorId);
    if (!indoor) return false;

    const readings = unitReadings(indoor, snapshot.elements.zones);
    await this.show('measure_temperature.outdoor', readings.outdoorTemperature);
    await this.show('measure_temperature.water_out', readings.waterOutletTemperature);
    await this.show('measure_temperature.water_in', readings.waterInletTemperature);
    await this.show('measure_temperature.water_target', readings.waterTargetTemperature);
    await this.show('measure_water', readings.waterFlow);
    await this.show('csnet_water_pressure', readings.waterPressure);
    await this.show('csnet_pump_speed', readings.pumpSpeed);
    await this.show('csnet_compressor_frequency', readings.compressorFrequency);
    await this.change('csnet_compressor', readings.compressorRunning, 'heatpump_compressor_started', 'heatpump_compressor_stopped');
    await this.change('csnet_defrost', readings.defrosting, 'heatpump_defrost_started', 'heatpump_defrost_ended');
    await this.showAlarm(readings.alarmCode);
    await this.showEnergy(snapshot.energy);
    return true;
  }

  /** Set a boolean and run the Flow card of the change (not on the first reading). */
  private async change(capability: string, value: boolean | null, onTrue: string, onFalse: string): Promise<void> {
    if (value === null) return;
    const before = this.getCapabilityValue(capability) as boolean | null;
    await this.show(capability, value);
    if (before !== null && before !== value) {
      await this.homey.flow.getDeviceTriggerCard(value ? onTrue : onFalse).trigger(this)
        .catch((err) => this.error(`Could not run ${value ? onTrue : onFalse}`, err));
    }
  }

  private async showAlarm(code: number | null): Promise<void> {
    if (code === null) return;
    const before = this.getCapabilityValue('csnet_alarm_code') as string | null;
    const text = code > 0 ? String(code) : this.homey.__('alarm.none');
    await this.show('alarm_generic', code > 0);
    await this.show('csnet_alarm_code', text);
    if (code > 0 && before !== text) {
      this.log('Alarm', code);
      await this.homey.flow.getDeviceTriggerCard('heatpump_alarm_raised').trigger(this, { code: String(code) })
        .catch((err) => this.error('Could not run heatpump_alarm_raised', err));
    }
  }

  private async showEnergy(energy: unknown[] | null): Promise<void> {
    const today = dateParts(new Date(), this.homey.clock.getTimezone());
    const summary = energySummary(energy, this.indoorId, today);
    if (!summary) return;

    // Homey Energy reads meter_power as a counter: it must never go down
    const meter = this.getCapabilityValue('meter_power') as number | null;
    if (meter === null || summary.total.electricity >= meter) {
      await this.show('meter_power', summary.total.electricity);
    } else {
      this.log('Electricity total went down, kept', meter, 'over', summary.total.electricity);
    }
    await this.show('csnet_meter_heat', summary.total.heat);

    const zero: EnergyAmounts = { electricity: 0, heat: 0 };
    const day = summary.today ?? zero;
    const month = summary.month ?? zero;
    await this.show('csnet_electricity_today', day.electricity);
    await this.show('csnet_heat_today', day.heat);
    await this.show('csnet_electricity_month', month.electricity);
    await this.show('csnet_heat_month', month.heat);
    await this.show('csnet_cop_month', cop(summary.month));
    await this.show('csnet_cop_year', cop(summary.year));
  }

}
