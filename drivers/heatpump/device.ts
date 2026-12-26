import {
  DEFAULT_MAX_GAP_MS, medianRunMinutes, startsPerHour, storedCycles,
} from '../../lib/cycles.js';
import { journalRow } from '../../lib/journalRow.js';
import { describeAlarm, type AlarmUnit } from '../../lib/alarm.js';
import CsnetDevice from '../../lib/CsnetDevice.js';
import type { CsnetSnapshot } from '../../lib/CsnetService.js';
import {
  cop, dateParts, energySummary, type EnergyAmounts,
} from '../../lib/energy.js';
import { num } from '../../lib/csnet/parse.js';
import {
  activeIssues, checkHealth, emptyHealthState, HEALTH_CHECKS, healthSettings, healthStatus, storedIssues,
  HEALTH_VALUE_QUANTITIES, type HealthIssue, type HealthSample, type HealthState,
} from '../../lib/health.js';
import {
  countedEveryUse, emptyTrendState, recordTrend, storedTrends, type TrendState,
} from '../../lib/trends.js';
import {
  alarmUnit, indoorUnitById, unitLastContact, unitReadings, type UnitReadings, type HeatingCurve,
} from '../../lib/unit.js';
import { operationStatusId } from '../../lib/mapping.js';
import { ZoneType } from '../../lib/csnet/constants.js';
import type { CsnetZone } from '../../lib/csnet/types.js';
import {
  DECIMALS, formatValue, symbolOf, toDisplay, type Quantity,
} from '../../lib/units.js';
import { HEATPUMP_READINGS, OPTIONAL_CAPABILITIES, TEMPERATURE_READINGS } from './readings.js';

/** Device store key of the daily trends. */
const TRENDS_STORE = 'trends';
/** The day in progress is saved this often (a restart loses at most this much of it). */
const TRENDS_SAVE_MS = 30 * 60_000;
/** Device store key of the compressor cycles. */
const CYCLES_STORE = 'cycles';
const CYCLES_SAVE_MS = 10 * 60_000;

/** Realtime event of the health widget. */
export const HEALTH_WIDGET_EVENT = 'heatpump_health';

export interface HealthWidgetIssue {
  check: string;
  severity: 'problem' | 'warning';
  title: string;
  message: string;
  /** When it was raised (ms). */
  since: number;
}

/** What the health widget shows. */
export interface HealthWidgetState {
  name: string;
  available: boolean;
  message: string | null;
  /** The worst of the monitoring and the unit's own alarm. */
  status: 'ok' | 'warning' | 'problem';
  issues: HealthWidgetIssue[];
  /** The unit's own alarm, when it raises one. */
  alarm: { code: string | null; text: string | null } | null;
  /** In pressureUnit. */
  pressure: number | null;
  pressureUnit: string;
  /** In flowUnit. */
  flow: number | null;
  flowUnit: string;
}

/** The safety valve of a heating circuit opens near this pressure (bar). */
const SAFETY_VALVE_BAR = 3;

/** The indoor unit: temperatures, water circuit, compressor, alarms and energy. */
export default class HeatPumpDevice extends CsnetDevice {

  /** What the monitoring remembers between polls; the raised problems are also in the store. */
  private health: HealthState = emptyHealthState();
  /** The warning shown on the device; undefined until the first poll sets or clears it. */
  private warning: string | null | undefined;
  /** The days summed up for the trends; kept in the store. */
  private trends: TrendState = emptyTrendState();
  private trendsSavedAt = 0;
  private cyclesSavedAt = 0;
  /** Today's space heating alone, from the last energy records read, for the efficiency trend. */
  private heatingToday: EnergyAmounts | null = null;
  /** The circuits' heating curves of the last reading, to show again in other units. */
  private curves: Array<{ capability: string; curve: HeatingCurve | null; circuit: boolean }> = [];
  /** Water pressure (bar) and flow (L/min) of the last reading, to show again in other units. */
  private water: { pressure: number | null; flow: number | null } | null = null;

  /** The indoor unit's id, from the store written at pairing; null if it is not there. */
  private get indoorId(): number | null {
    return num((this.getStore() as Record<string, unknown>).indoorId);
  }

  protected override async registerListeners(): Promise<void> {
    // sensors only; devices added before the alarm texts or the monitoring get them
    await this.ensureCapability('csnet_alarm_text', true);
    // Homey's Problem alarm replaces the first one, an alarm_generic shown as "Generic"
    await this.ensureCapability('alarm_generic.health', false);
    await this.ensureCapability('alarm_problem', true);
    await this.ensureCapability('csnet_health', true);
    await this.ensureCapability('csnet_health_text', true);
    const active = storedIssues(this.getStoreValue('health'));
    const trends = this.getStoreValue(TRENDS_STORE);
    // raised when the COP counted hot water too: its days are not kept, it could not end by itself
    if (active.cop_trend && countedEveryUse(trends)) {
      delete active.cop_trend;
      await this.setStoreValue('health', active).catch((err) => this.error('Could not keep the health state', err));
    }
    this.health = { ...emptyHealthState(), active, cycles: storedCycles(this.getStoreValue(CYCLES_STORE)) };
    this.trends = storedTrends(trends);
  }

  /** Count this poll in today's summary; save it at a new day and every TRENDS_SAVE_MS. */
  private async recordTrends(readings: UnitReadings, time: number, today: string): Promise<void> {
    const days = this.trends.history.length;
    this.trends = recordTrend(this.trends, {
      time,
      day: today,
      pressure: readings.waterPressure,
      flow: readings.waterFlow,
      pumpSpeed: readings.pumpSpeed,
      pumpRunning: readings.pumpRunning,
      outdoor: readings.outdoorTemperature,
      compressorRunning: readings.compressorRunning,
      defrosting: readings.defrosting,
      backupHeater: readings.backupHeater,
      heatingHeatToday: this.heatingToday?.heat ?? null,
      heatingElectricityToday: this.heatingToday?.electricity ?? null,
    });
    if (this.trends.history.length !== days || time - this.trendsSavedAt >= TRENDS_SAVE_MS) {
      this.trendsSavedAt = time;
      await this.setStoreValue(TRENDS_STORE, this.trends).catch((err) => this.error('Could not keep the trends', err));
    }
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
    this.water = { pressure: readings.waterPressure, flow: readings.waterFlow };
    await this.showWater();
    await this.show('csnet_pump_speed', readings.pumpSpeed);
    await this.show('csnet_compressor_frequency', readings.compressorFrequency);
    await this.change('csnet_compressor', readings.compressorRunning, 'heatpump_compressor_started', 'heatpump_compressor_stopped');
    await this.change('csnet_defrost', readings.defrosting, 'heatpump_defrost_started', 'heatpump_defrost_ended');
    await this.showOptionalReadings(readings, snapshot.elements.zones.filter((zone) => zone.parentId === indoorId));
    await this.showAlarm(readings.alarmCode, alarmUnit(indoor));
    await this.showEnergy(snapshot.energy, indoorId);
    const dhw = readings.dhwHeater === true || snapshot.elements.zones
      .some((zone) => zone.parentId === indoorId && operationStatusId(zone.operationStatus) === 'dhw_on');
    const lastContact = unitLastContact(snapshot.devices, indoorId);
    const zone = snapshot.elements.zones.find((item) => item.parentId === indoorId && item.zoneType === ZoneType.DHW);
    const tank = zone ? {
      on: zone.onOff === 1, scheduled: zone.timerRunning === true, temperature: zone.currentTemperature, target: zone.settingTemperature,
    } : null;
    await this.watchHealth(readings, lastContact, dhw, tank);
    // after watchHealth, which computes the cycle readings
    await this.triggerReadingChanges(before);
    await this.app.record(journalRow(indoorId, lastContact, dhw, readings, snapshot.elements.zones));
    await this.publishWidgetState(HEALTH_WIDGET_EVENT, this.widgetState());
    return null;
  }

  protected override async availabilityChanged(): Promise<void> {
    await this.publishWidgetState(HEALTH_WIDGET_EVENT, this.widgetState());
  }

  protected override async unitsChanged(): Promise<void> {
    await this.showWater();
    await this.showCurves();
    const text = this.healthText(this.health.active);
    await this.show('csnet_health_text', text);
    await this.showWarning(healthStatus(this.health.active) === 'ok' ? null : text);
    await this.publishWidgetState(HEALTH_WIDGET_EVENT, this.widgetState());
  }

  /** Water pressure and flow in the units the user chose. */
  private async showWater(): Promise<void> {
    if (!this.water) return;
    const { units } = this;
    const { pressure, flow } = this.water;
    await this.ensureOptions('csnet_water_pressure', { units: symbolOf('pressure', units), decimals: DECIMALS[units.pressure] });
    await this.ensureOptions('measure_water', { units: symbolOf('flow', units), decimals: DECIMALS[units.flow] });
    await this.show('csnet_water_pressure', pressure === null ? null : toDisplay(pressure, 'pressure', units));
    await this.show('measure_water', flow === null ? null : toDisplay(flow, 'flow', units));
  }

  /** The heat pump's health as the dashboard widget shows it. */
  widgetState(): HealthWidgetState {
    const available = this.getAvailable();
    const issues = activeIssues(this.health.active).map((issue) => ({
      check: issue.check, severity: issue.severity, since: issue.since, ...this.issueTexts(issue),
    }));
    const alarm = this.currentValue<boolean>('alarm_generic') === true
      ? { code: this.currentValue<string>('csnet_alarm_code'), text: this.currentValue<string>('csnet_alarm_text') }
      : null;
    const status = healthStatus(this.health.active);
    return {
      name: this.getName(),
      available,
      message: available ? null : this.unavailableMessage,
      status: alarm ? 'problem' : status,
      issues,
      alarm,
      pressure: this.currentValue<number>('csnet_water_pressure'),
      pressureUnit: this.shownUnit('csnet_water_pressure') ?? symbolOf('pressure', this.units),
      flow: this.currentValue<number>('measure_water'),
      flowUnit: this.shownUnit('measure_water') ?? symbolOf('flow', this.units),
    };
  }

  /** The unit a capability's value was written in: before any reading, the settings may differ. */
  private shownUnit(capability: string): string | null {
    if (!this.hasCapability(capability)) return null;
    const { units } = this.optionsOf(capability);
    return typeof units === 'string' ? units : null;
  }

  /** Whether a problem of this kind ('any' for any) is in progress. */
  hasHealthProblem(check: string): boolean {
    return check === 'any' ? Object.keys(this.health.active).length > 0 : check in this.health.active;
  }

  /** Look for signs of trouble in this poll, show the result and report what changed. */
  private async watchHealth(readings: UnitReadings, lastContact: number | null, dhw: boolean, tank: HealthSample['tank']): Promise<void> {
    const settings = this.getSettings() as Record<string, unknown>;
    const before = this.health.active;
    const time = Date.now();
    const { year, month, day } = dateParts(new Date(time), this.homey.clock.getTimezone());
    const today = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    // a silent unit sends old values: they would skew the days
    if (!this.health.active.unit_silent) await this.recordTrends(readings, time, today);
    const { state, raised, resolved } = checkHealth(this.health, {
      time,
      lastContact,
      pressure: readings.waterPressure,
      flow: readings.waterFlow,
      pumpRunning: readings.pumpRunning,
      compressorRunning: readings.compressorRunning,
      compressorFrequency: readings.compressorFrequency,
      dhw,
      // a missed poll or two breaks the series, whatever the reading interval
      maxGapMs: Math.max(DEFAULT_MAX_GAP_MS, this.app.getService().pollInterval * 1.5 + 5_000),
      defrosting: readings.defrosting,
      cooling: readings.cooling === true,
      waterOut: readings.waterOutletTemperature,
      waterIn: readings.waterInletTemperature,
      waterTarget: readings.waterTargetTemperature,
      tank,
      outdoor: readings.outdoorTemperature,
      discharge: readings.dischargeTemperature,
      evaporator: readings.evaporatorTemperature,
      backupHeater: readings.backupHeater,
      history: this.trends.history,
      today,
    }, healthSettings(settings));
    const counted = this.health.cycles;
    this.health = state;
    await this.showCycles(time, counted.starts.length !== state.cycles.starts.length || counted.runs.length !== state.cycles.runs.length);

    const key = (active: HealthState['active']) => HEALTH_CHECKS.map((check) => `${check}:${active[check]?.since ?? ''}`).join();
    if (key(before) !== key(state.active)) {
      await this.setStoreValue('health', state.active).catch((err) => this.error('Could not keep the health state', err));
    }
    const status = healthStatus(state.active);
    // Homey's Problem alarm, for the device's status indicator: a problem the monitoring
    // found, or the unit's own alarm (shown just before)
    await this.show('alarm_problem', status === 'problem' || this.getCapabilityValue('alarm_generic') === true);
    await this.show('csnet_health', status);
    const text = this.healthText(state.active);
    await this.show('csnet_health_text', text);
    await this.showWarning(status === 'ok' ? null : text);

    const notify = settings.health_notify !== false;
    for (const issue of raised) await this.reportHealth(issue, 'heatpump_health_problem', notify ? 'raised' : null);
    for (const issue of resolved) await this.reportHealth(issue, 'heatpump_health_resolved', notify ? 'resolved' : null);
  }

  /** Show the day's cycle figures; save the count at a start or a stop, and every so often. */
  private async showCycles(time: number, changed: boolean): Promise<void> {
    const { cycles } = this.health;
    const figures = {
      csnet_starts_per_hour: startsPerHour(cycles, time),
      csnet_run_duration: medianRunMinutes(cycles, time),
    };
    for (const [capability, value] of Object.entries(figures)) {
      await this.showOptional(capability, value);
      await this.showComputed(capability, value);
    }
    if (changed || time - this.cyclesSavedAt >= CYCLES_SAVE_MS) {
      this.cyclesSavedAt = time;
      await this.setStoreValue(CYCLES_STORE, cycles).catch((err) => this.error('Could not keep the cycles', err));
    }
  }

  /** Show what the monitoring found as the device's warning, or clear it. */
  private async showWarning(warning: string | null): Promise<void> {
    if (warning === this.warning) return;
    this.warning = warning;
    await (warning === null ? this.unsetWarning() : this.setWarning(warning))
      .catch((err) => this.error('Could not show the warning', err));
  }

  /** One problem: its whole text; several: their titles. */
  private healthText(active: HealthState['active']): string {
    const issues = activeIssues(active);
    const [only] = issues;
    if (!only) return this.homey.__('health.none');
    if (issues.length === 1) return `${this.issueTexts(only).title}: ${this.issueTexts(only).message}`;
    return issues.map((issue) => this.issueTexts(issue).title).join(' · ');
  }

  private issueTexts(issue: HealthIssue): { title: string; message: string } {
    const decimal = this.homey.i18n.getLanguage() === 'en' ? '.' : ',';
    const { units } = this;
    const quantities = HEALTH_VALUE_QUANTITIES[issue.check];
    const values: Record<string, string> = Object.fromEntries(Object.entries(issue.values).map(([name, value]) => {
      const quantity = quantities[name];
      return [name, quantity ? formatValue(value, quantity, units, decimal) : String(value).replace('.', decimal)];
    }));
    values.valve = formatValue(SAFETY_VALVE_BAR, 'pressure', units, decimal);
    values.freezing = formatValue(0, 'temperature', units, decimal);
    return {
      title: this.homey.__(`health.${issue.check}.title`),
      message: this.homey.__(`health.${issue.check}.message`, values),
    };
  }

  private async reportHealth(issue: HealthIssue, card: string, notification: 'raised' | 'resolved' | null): Promise<void> {
    const { title, message } = this.issueTexts(issue);
    this.log(card === 'heatpump_health_problem' ? 'Problem' : 'Problem over', issue.check, issue.values);
    await this.homey.flow.getDeviceTriggerCard(card)
      .trigger(this, { title, message, severity: this.homey.__(`health.severity.${issue.severity}`) }, { check: issue.check })
      .catch((err) => this.error(`Could not run ${card}`, err));
    if (notification) {
      const excerpt = this.homey.__(`health.notify.${notification}`, { device: this.getName(), title, message });
      await this.homey.notifications.createNotification({ excerpt })
        .catch((err) => this.error('Could not write the notification', err));
    }
  }

  /** A reading of the Flow cards, in the units the user chose; null when not known. */
  readingValue(id: string): number | null {
    const capability = HEATPUMP_READINGS[id];
    const value: unknown = capability && this.hasCapability(capability) ? this.getCapabilityValue(capability) : null;
    if (typeof value !== 'number') return null;
    return TEMPERATURE_READINGS.has(id) ? toDisplay(value, 'temperature', this.units) : value;
  }

  private readingValues(): Map<string, number | null> {
    return new Map(Object.keys(HEATPUMP_READINGS).map((id) => [id, this.readingValue(id)]));
  }

  /**
   * Run "a reading changed", "fell below" and "rose above" for each reading with a new
   * value (not on the first reading); the cards compare with their own value.
   */
  private async triggerReadingChanges(before: Map<string, unknown>): Promise<void> {
    const cards = ['heatpump_reading_changed', 'heatpump_reading_fell_below', 'heatpump_reading_rose_above'];
    for (const [id, value] of this.readingValues()) {
      const previous = before.get(id);
      if (value === null || typeof previous !== 'number' || value === previous) continue;
      for (const card of cards) {
        await this.homey.flow.getDeviceTriggerCard(card).trigger(this, { value }, { reading: id, previous, value })
          .catch((err) => this.error(`Could not run ${card}`, err));
      }
    }
  }

  /**
   * The readings not every unit has: refrigerant circuit, backup heaters, mixing valve,
   * estimated heat output. Each capability is added the first time the unit reports it.
   */
  private async showOptionalReadings(readings: UnitReadings, zones: CsnetZone[]): Promise<void> {
    const hasZone = (...types: number[]) => zones.some((zone) => zone.zoneType !== null && types.includes(zone.zoneType));
    await this.showReading('measure_temperature.outdoor_average', readings.outdoorAverageTemperature);
    await this.showReading('measure_temperature.exchanger_out', readings.exchangerOutletTemperature);
    await this.showReading('measure_temperature.discharge', readings.dischargeTemperature);
    await this.showReading('measure_temperature.evaporator', readings.evaporatorTemperature);
    await this.showReading('measure_temperature.gas', readings.gasTemperature);
    await this.showReading('measure_temperature.liquid', readings.liquidTemperature);
    await this.showReading('csnet_compressor_current', readings.compressorCurrent);
    await this.showReading('csnet_discharge_pressure', readings.dischargePressure);
    await this.showReading('csnet_suction_pressure', readings.suctionPressure);
    await this.showReading('csnet_heat_power', readings.heatOutput);
    await this.showReading('csnet_electric_power', readings.electricPower);
    this.curves = [
      { capability: 'csnet_heating_curve', curve: readings.curveC1, circuit: hasZone(ZoneType.C1_AIR, ZoneType.C1_WATER) },
      { capability: 'csnet_heating_curve.c2', curve: readings.curveC2, circuit: hasZone(ZoneType.C2_AIR, ZoneType.C2_WATER) },
    ];
    await this.showCurves();
    // the valve of a second, mixed circuit: units without one report 0
    await this.showReading('csnet_mixing_valve', readings.mixingValve, readings.mixingValve !== null
      && (readings.mixingValve > 0 || hasZone(ZoneType.C2_AIR, ZoneType.C2_WATER)));
    await this.showReading('csnet_dhw_heater', readings.dhwHeater, readings.dhwHeater !== null && hasZone(ZoneType.DHW));
    if (await this.showReading('csnet_backup_heater', null, readings.backupHeater !== null)) {
      await this.change('csnet_backup_heater', readings.backupHeater, 'heatpump_backup_heater_started', 'heatpump_backup_heater_stopped');
    }
  }

  private async showCurves(): Promise<void> {
    for (const { capability, curve, circuit } of this.curves) await this.showCurve(capability, curve, circuit);
  }

  /** A circuit's heating curve, as text; only for the circuits the unit has. */
  private async showCurve(capability: string, curve: HeatingCurve | null, circuit: boolean): Promise<void> {
    if (!curve || !circuit) return;
    const parts = [this.homey.__(`curve.${curve.type}`)];
    const degrees = (value: number, quantity: Quantity) => formatValue(value, quantity, this.units, this.homey.i18n.getLanguage() === 'en' ? '.' : ',');
    if (curve.fixed !== null) parts.push(degrees(curve.fixed, 'temperature'));
    if (curve.ecoOffset) parts.push(this.homey.__('curve.eco', { offset: degrees(curve.ecoOffset, 'temperature_delta') }));
    await this.showOptional(capability, null, true, OPTIONAL_CAPABILITIES[capability] ?? null);
    await this.show(capability, parts.join(' · '));
  }

  /** showOptional with the title of the capability, for the sub-capabilities. */
  private async showReading(capability: string, value: number | boolean | null, offered = value !== null): Promise<boolean> {
    return this.showOptional(capability, value, offered, OPTIONAL_CAPABILITIES[capability] ?? null);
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
    this.heatingToday = summary.todayHeating ?? zero;
    const month = summary.month ?? zero;
    await this.show('csnet_electricity_today', day.electricity);
    await this.show('csnet_heat_today', day.heat);
    await this.show('csnet_electricity_month', month.electricity);
    await this.show('csnet_heat_month', month.heat);
    await this.showComputed('csnet_cop_month', cop(summary.month));
    await this.showComputed('csnet_cop_year', cop(summary.year));
  }

}
