import CsnetZoneDevice from '../../lib/CsnetZoneDevice.js';
import { endBoost, startBoost } from '../../lib/boost.js';
import type { CsnetSnapshot } from '../../lib/CsnetService.js';
import type { Preset } from '../../lib/csnet/commands.js';
import type { CsnetZone } from '../../lib/csnet/types.js';
import type { TemperatureUnit } from '../../lib/units.js';
import {
  availableThermostatModes, defaultHeatingRange, hasPreset, heatingTargetRange, isWaterCircuit, operationStatusId, preset,
  thermostatMode, zoneStateFor, type TargetRange, type ThermostatMode,
} from '../../lib/mapping.js';

/** What the dashboard widget shows of a circuit. */
export interface HeatingWidgetState {
  name: string;
  available: boolean;
  message: string | null;
  /** Controlled on the water temperature rather than the room's. */
  water: boolean;
  current: number | null;
  target: number | null;
  min: number;
  max: number;
  step: number;
  mode: ThermostatMode | null;
  /** comfort / eco, null on circuits without the choice */
  preset: Preset | null;
  /** What the circuit is doing, in the user's language. */
  operation: string | null;
  /** The heat pump works for this circuit now. */
  running: boolean;
  /** The unit to show temperatures in; the values above are in °C. */
  temperatureUnit: TemperatureUnit;
}

/** Store key of the boost running: what it added to the target (°C). */
const BOOST_STORE_KEY = 'boost';

/** The event the widget listens to; its data is the device id and a HeatingWidgetState. */
export const HEATING_WIDGET_EVENT = 'heating_state';

/** A heating circuit (C1 or C2), controlled on the room or on the water temperature. */
export default class HeatingZoneDevice extends CsnetZoneDevice {

  protected override async registerListeners(): Promise<void> {
    this.registerCapabilityListener('target_temperature', async (value: number) => {
      const { mode } = this.expectedZoneState();
      const target = this.boundedTarget(value);
      await this.order(
        () => this.app.getService().client.setTemperature(this.zoneStore.zoneType, this.zoneStore.parentId, mode, target),
        { target_temperature: target },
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
      () => this.app.getService().client.setPreset(this.zoneStore.zoneType, this.zoneStore.parentId, value, this.expectedZoneState()),
      { csnet_preset: value },
    );
    if (this.hasCapability('csnet_preset') && previous !== value) {
      await this.setCapabilityValue('csnet_preset', value);
      await this.triggerPresetChanged(value);
    }
  }

  /** What the boost running adds to the target (°C), or null when none runs. */
  boostRunning(): number | null {
    const value: unknown = this.getStoreValue(BOOST_STORE_KEY);
    return typeof value === 'number' && Number.isFinite(value) ? value : null;
  }

  /**
   * Raise the target by `offset` °C until `stopBoost`, from a Flow card. A boost already
   * running is replaced rather than added to.
   */
  async startBoost(offset: number): Promise<void> {
    this.requireZone();
    const plan = startBoost(this.expectedValue<number>('target_temperature'), this.boostRunning(), offset, this.targetRange());
    if (!plan) throw new Error(this.homey.__('errors.no_reading_yet'));
    await this.triggerCapabilityListener('target_temperature', plan.target);
    await this.setStoreValue(BOOST_STORE_KEY, plan.applied);
  }

  /** Take off what the boost added. Nothing happens when no boost runs. */
  async stopBoost(): Promise<void> {
    const running = this.boostRunning();
    if (running === null) return;
    const target = endBoost(this.expectedValue<number>('target_temperature'), running, this.targetRange());
    if (target !== null) {
      this.requireZone();
      await this.triggerCapabilityListener('target_temperature', target);
    }
    await this.unsetStoreValue(BOOST_STORE_KEY);
  }

  /** Mode and run state with the orders given so far, not only those the readings show. */
  private expectedZoneState(): { mode: number | null; onOff: number | null } {
    return zoneStateFor(this.expectedValue<ThermostatMode>('thermostat_mode'), this.requireZone());
  }

  protected override async availabilityChanged(): Promise<void> {
    await this.publishWidgetState(HEATING_WIDGET_EVENT, this.widgetState());
  }

  protected override async unitsChanged(): Promise<void> {
    await this.publishWidgetState(HEATING_WIDGET_EVENT, this.widgetState());
  }

  /** The circuit as the dashboard widget shows it. */
  widgetState(): HeatingWidgetState {
    const available = this.getAvailable();
    const water = isWaterCircuit(this.zoneStore.zoneType);
    const operation = this.currentValue<string>('csnet_operation_status');
    return {
      name: this.getName(),
      available,
      message: available ? null : this.unavailableMessage,
      water,
      current: this.currentValue<number>('measure_temperature'),
      target: this.currentValue<number>('target_temperature'),
      ...this.targetRange(),
      mode: this.currentValue<ThermostatMode>('thermostat_mode'),
      preset: this.currentValue<Preset>('csnet_preset'),
      operation: operation ? this.operationTitle(operation) : null,
      running: operation === 'heat_thermo_on' || operation === 'cool_thermo_on',
      temperatureUnit: this.units.temperature,
    };
  }

  protected override defaultTargetRange(): TargetRange {
    return defaultHeatingRange(isWaterCircuit(this.zoneStore.zoneType));
  }

  /**
   * Turn the circuit on or off from the widget. It comes back on in the mode it had
   * (CSNet keeps it while the circuit is off), heating when that is unknown.
   */
  async setPowerFromWidget(on: boolean): Promise<void> {
    const mode = on ? this.resumeMode() : 'off';
    await this.triggerCapabilityListener('thermostat_mode', mode);
  }

  private resumeMode(): ThermostatMode {
    const zone = this.requireZone();
    const mode = thermostatMode({ onOff: 1, mode: zone.mode });
    return mode && availableThermostatModes(zone).includes(mode) ? mode : 'heat';
  }

  private async triggerPresetChanged(value: Preset): Promise<void> {
    await this.homey.flow.getDeviceTriggerCard('heating_zone_preset_changed')
      .trigger(this, { preset: this.homey.__(`preset.${value}`) }, { preset: value })
      .catch((err) => this.error('Flow trigger failed', err));
  }

  protected override async applyZone(zone: CsnetZone, snapshot: CsnetSnapshot): Promise<void> {
    const range = heatingTargetRange(zone, snapshot.devices);
    await this.ensureOptions('target_temperature', { min: range.min, max: range.max, step: range.step });

    await this.show('measure_temperature', zone.currentTemperature);
    await this.show('target_temperature', zone.settingTemperature);
    await this.show('thermostat_mode', thermostatMode(zone));
    await this.showOperation(operationStatusId(zone.operationStatus), 'heating_zone_operation_changed');

    await this.ensureCapability('csnet_preset', hasPreset(zone));
    const current = preset(zone);
    if (current && this.hasCapability('csnet_preset')) {
      const before = this.getCapabilityValue('csnet_preset') as Preset | null;
      await this.show('csnet_preset', current);
      const after = this.getCapabilityValue('csnet_preset') as Preset | null;
      // a change made elsewhere (CSNet app, unit controller, schedule)
      if (before !== null && after !== before) await this.triggerPresetChanged(current);
    }
    await this.publishWidgetState(HEATING_WIDGET_EVENT, this.widgetState());
  }

}
