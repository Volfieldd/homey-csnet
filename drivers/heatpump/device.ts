import { describeAlarm, type AlarmUnit } from '../../lib/alarm.js';
import CsnetDevice from '../../lib/CsnetDevice.js';
import type { CsnetSnapshot } from '../../lib/CsnetService.js';
import {
  cop, dateParts, energySummary, type EnergyAmounts,
} from '../../lib/energy.js';
import { num } from '../../lib/csnet/parse.js';
import {
  activeIssues, checkHealth, emptyHealthState, HEALTH_CHECKS, healthSettings, healthStatus, storedIssues,
  HEALTH_VALUE_QUANTITIES, type HealthIssue, type HealthState,
} from '../../lib/health.js';
import {
  alarmUnit, indoorUnitById, unitLastContact, unitReadings, type UnitReadings,
} from '../../lib/unit.js';
import {
  DECIMALS, formatValue, symbolOf, toDisplay,
} from '../../lib/units.js';
import { HEATPUMP_READINGS, TEMPERATURE_READINGS } from './readings.js';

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
    this.health = { ...emptyHealthState(), active: storedIssues(this.getStoreValue('health')) };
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
    await this.showAlarm(readings.alarmCode, alarmUnit(indoor));
    await this.showEnergy(snapshot.energy, indoorId);
    await this.triggerReadingChanges(before);
    await this.watchHealth(readings, unitLastContact(snapshot.devices, indoorId));
    await this.publishWidgetState(HEALTH_WIDGET_EVENT, this.widgetState());
    return null;
  }

  protected override async availabilityChanged(): Promise<void> {
    await this.publishWidgetState(HEALTH_WIDGET_EVENT, this.widgetState());
  }

  protected override async unitsChanged(): Promise<void> {
    await this.showWater();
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
      pressureUnit: symbolOf('pressure', this.units),
      flow: this.currentValue<number>('measure_water'),
      flowUnit: symbolOf('flow', this.units),
    };
  }

  /** Whether a problem of this kind ('any' for any) is in progress. */
  hasHealthProblem(check: string): boolean {
    return check === 'any' ? Object.keys(this.health.active).length > 0 : check in this.health.active;
  }

  /** Look for signs of trouble in this poll, show the result and report what changed. */
  private async watchHealth(readings: UnitReadings, lastContact: number | null): Promise<void> {
    const settings = this.getSettings() as Record<string, unknown>;
    const before = this.health.active;
    const { state, raised, resolved } = checkHealth(this.health, {
      time: Date.now(),
      lastContact,
      pressure: readings.waterPressure,
      flow: readings.waterFlow,
      pumpRunning: readings.pumpRunning,
      compressorRunning: readings.compressorRunning,
      defrosting: readings.defrosting,
      cooling: readings.cooling === true,
      waterOut: readings.waterOutletTemperature,
      waterIn: readings.waterInletTemperature,
      waterTarget: readings.waterTargetTemperature,
    }, healthSettings(settings));
    this.health = state;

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
