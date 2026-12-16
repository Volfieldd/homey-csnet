import { describeAlarm, type AlarmUnit } from '../../lib/alarm.js';
import CsnetDevice from '../../lib/CsnetDevice.js';
import type { CsnetSnapshot } from '../../lib/CsnetService.js';
import {
  cop, dateParts, energySummary, type EnergyAmounts,
} from '../../lib/energy.js';
import { num } from '../../lib/csnet/parse.js';
import { alarmUnit, indoorUnitById, unitReadings } from '../../lib/unit.js';
import { HEATPUMP_READINGS } from './readings.js';

/** The indoor unit: temperatures, water circuit, compressor, alarms and energy. */
export default class HeatPumpDevice extends CsnetDevice {

  /** The indoor unit's id, from the store written at pairing; null if it is not there. */
  private get indoorId(): number | null {
    return num((this.getStore() as Record<string, unknown>).indoorId);
  }

  protected override async registerListeners(): Promise<void> {
    // sensors only; devices added before the alarm texts get them
    await this.ensureCapability('csnet_alarm_text', true);
  }

  protected override async applySnapshot(snapshot: CsnetSnapshot): Promise<string | null> {
    // no units list in this poll: keep the last values, unless it has lasted too long
    if (!snapshot.devices) return snapshot.devicesStale ? this.homey.__('errors.cloud_unreachable') : null;
    const { indoorId } = this;
    const indoor = indoorId === null ? null : indoorUnitById(snapshot.devices, indoorId);
    if (indoorId === null || !indoor) return this.homey.__('errors.zone_not_found');

    const before = this.readingValues();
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
    await this.showAlarm(readings.alarmCode, alarmUnit(indoor));
    await this.showEnergy(snapshot.energy, indoorId);
    await this.triggerReadingChanges(before);
    return null;
  }

  private readingValues(): Map<string, unknown> {
    return new Map(Object.entries(HEATPUMP_READINGS).map(([id, capability]) => [
      id, this.hasCapability(capability) ? this.getCapabilityValue(capability) : null,
    ]));
  }

  /** Run "a reading changed" for each reading with a new value (not on the first reading). */
  private async triggerReadingChanges(before: Map<string, unknown>): Promise<void> {
    const card = this.homey.flow.getDeviceTriggerCard('heatpump_reading_changed');
    for (const [id, value] of this.readingValues()) {
      const previous = before.get(id);
      if (typeof value !== 'number' || typeof previous !== 'number' || value === previous) continue;
      await card.trigger(this, { value }, { reading: id })
        .catch((err) => this.error('Could not run heatpump_reading_changed', err));
    }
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

  /**
   * Show the alarm code and what it means, in the user's language when CSNet Manager's
   * texts can be read, and run the Flow card of a new alarm.
   */
  private async showAlarm(code: number | null, unit: AlarmUnit): Promise<void> {
    if (code === null) return;
    const before = this.getCapabilityValue('csnet_alarm_code') as string | null;
    const texts = code > 0 ? await this.alarmTexts() : null;
    const details = code > 0 ? describeAlarm(code, unit, texts ?? {}) : null;
    const shown = details ? details.display : this.homey.__('alarm.none');
    const description = details ? details.description ?? this.homey.__('alarm.unknown') : this.homey.__('alarm.none');
    await this.show('alarm_generic', details !== null);
    await this.show('csnet_alarm_code', shown);
    await this.show('csnet_alarm_text', description);
    if (details && before !== shown) {
      this.log('Alarm', details.display, details.description);
      await this.homey.flow.getDeviceTriggerCard('heatpump_alarm_raised').trigger(this, {
        code: details.display,
        description,
        origin: details.origin ?? '',
        check_points: details.checkPoints ?? '',
      }).catch((err) => this.error('Could not run heatpump_alarm_raised', err));
    }
  }

  private async alarmTexts() {
    if (!this.app.hasCredentials) return null;
    return this.app.getService().getTexts(this.homey.i18n.getLanguage())
      .catch((err) => {
        this.error('Could not read the alarm texts', err);
        return null;
      });
  }

  private async showEnergy(energy: unknown[] | null, indoorId: number): Promise<void> {
    const today = dateParts(new Date(), this.homey.clock.getTimezone());
    const summary = energySummary(energy, indoorId, today);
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
    await this.showComputed('csnet_cop_month', cop(summary.month));
    await this.showComputed('csnet_cop_year', cop(summary.year));
  }

}
