import { dhwBoostStop } from '../../lib/boost.js';
import { toDisplay, type TemperatureUnit } from '../../lib/units.js';
import CsnetZoneDevice from '../../lib/CsnetZoneDevice.js';
import type { CsnetSnapshot } from '../../lib/CsnetService.js';
import type { CsnetZone } from '../../lib/csnet/types.js';
import { coldestTemperature, followCycle, storedCycle } from '../../lib/legionella.js';
import {
  antiLegionellaRunning, antiLegionellaSetting, DHW_DEFAULT_MAX, dhwTankTemperatures, dhwTargetRange, operationStatusId,
  type TargetRange,
} from '../../lib/mapping.js';
import { WATER_HEATER_MIN_TEMPERATURE } from '../../lib/csnet/constants.js';
import { MISSING_PROBE_BELOW } from '../../lib/unit.js';

/** Titles of the tank's probes, added once the unit reports them. */
const TANK_PROBES = {
  'measure_temperature.top': {
    en: 'Top of the tank', fr: 'Haut du ballon', nl: 'Bovenin de boiler', de: 'Speicher oben',
  },
  'measure_temperature.bottom': {
    en: 'Bottom of the tank', fr: 'Bas du ballon', nl: 'Onderin de boiler', de: 'Speicher unten',
  },
} as const;

/** A probe's temperature, or null when the unit does not have it. */
const probe = (value: number | null) => (value === null || value <= MISSING_PROBE_BELOW ? null : value);

/** Device store key of the anti-legionella cycle in progress. */
const CYCLE_STORE = 'legionella_cycle';

/** Device store key of when the running boost was first seen (ms). */
const BOOST_SINCE_STORE = 'boost_since';

/** After ordering the boost off, how long to wait before ordering it again. */
const BOOST_STOP_RETRY_MS = 3 * 60_000;

/** What the dashboard widget shows of the tank. */
export interface DhwWidgetState {
  name: string;
  available: boolean;
  message: string | null;
  current: number | null;
  target: number | null;
  min: number;
  max: number;
  step: number;
  on: boolean | null;
  boost: boolean | null;
  /** The unit's anti-legionella cycle is running. */
  legionella: boolean | null;
  /** Its setting (°C), when known. */
  legionellaTarget: number | null;
  /** The unit to show temperatures in; the values above are in °C. */
  temperatureUnit: TemperatureUnit;
}

/** The event the widget listens to; its data is the device id and a DhwWidgetState. */
export const DHW_WIDGET_EVENT = 'dhw_state';

/** The domestic hot water tank. */
export default class DhwDevice extends CsnetZoneDevice {

  private legionellaTarget: number | null = null;
  private boostStopSentAt = 0;
  /** The max temperature setting just changed, before Homey saves it; undefined: read the setting. */
  private maxTemperature: number | undefined;

  protected override async registerListeners(): Promise<void> {
    // devices paired before 0.1.0 had 0 ("what the unit reports") in this setting
    if (!(Number(this.getSetting('max_temperature')) > 0)) {
      await this.setSettings({ max_temperature: DHW_DEFAULT_MAX }).catch((err) => this.error('Could not set the default max', err));
    }
    const { parentId, zoneType } = this.zoneStore;

    this.registerCapabilityListener('target_temperature', async (value: number) => {
      const zone = this.requireZone();
      const target = this.boundedTarget(value);
      await this.order(
        () => this.app.getService().client.setTemperature(zoneType, parentId, zone.mode, target),
        { target_temperature: target },
      );
    });

    this.registerCapabilityListener('onoff', async (value: boolean) => {
      await this.order(
        () => this.app.getService().client.setDhwMode(parentId, value ? 'on' : 'off'),
        { onoff: value },
      );
    });

    // Boost (forced heating) also switches the tank on, as the CSNet web app does.
    // It is offered even where the unit reports hasBoost = false: some units say so
    // and run the boost anyway.
    this.registerCapabilityListener('power_boost', async (value: boolean) => {
      const { client } = this.app.getService();
      await this.order(
        () => (value ? client.setDhwMode(parentId, 'performance') : client.setDhwBoost(parentId, false)),
        value ? { power_boost: true, onoff: true } : { power_boost: false },
      );
      // a new order starts the maximum duration over
      this.boostStopSentAt = 0;
      await this.unsetStoreValue(BOOST_SINCE_STORE);
    });
  }

  /** The tank as the dashboard widget shows it. */
  widgetState(): DhwWidgetState {
    const available = this.getAvailable();
    return {
      name: this.getName(),
      available,
      message: available ? null : this.unavailableMessage,
      current: this.currentValue<number>('measure_temperature'),
      target: this.currentValue<number>('target_temperature'),
      ...this.targetRange(),
      on: this.currentValue<boolean>('onoff'),
      boost: this.currentValue<boolean>('power_boost'),
      legionella: this.currentValue<boolean>('csnet_antilegionella'),
      legionellaTarget: this.legionellaTarget,
      temperatureUnit: this.units.temperature,
    };
  }

  protected override defaultTargetRange(): TargetRange {
    return { min: WATER_HEATER_MIN_TEMPERATURE, max: DHW_DEFAULT_MAX, step: 1 };
  }

  /** Turn hot water production on or off from the widget. */
  async setPowerFromWidget(on: boolean): Promise<void> {
    await this.triggerCapabilityListener('onoff', on);
  }

  async setBoostFromWidget(on: boolean): Promise<void> {
    await this.triggerCapabilityListener('power_boost', on);
  }

  override async onSettings({ newSettings, changedKeys }: { newSettings: Record<string, unknown>; changedKeys: string[] }): Promise<void> {
    if (!changedKeys.includes('max_temperature')) return;
    // the new range at once, in turn with the readings (they also follow the anti-legionella cycle)
    this.maxTemperature = Number(newSettings.max_temperature) || 0;
    this.serially(async () => {
      if (this.zone && this.snapshot) await this.applyZone(this.zone, this.snapshot);
    }).catch((err) => this.error('Could not apply the new maximum', err));
  }

  protected override async availabilityChanged(): Promise<void> {
    await this.publishWidgetState(DHW_WIDGET_EVENT, this.widgetState());
  }

  protected override async unitsChanged(): Promise<void> {
    await this.publishWidgetState(DHW_WIDGET_EVENT, this.widgetState());
  }

  /** Show the unit's anti-legionella cycle, and say what it did when it ends. */
  private async followLegionella(zone: CsnetZone, snapshot: CsnetSnapshot): Promise<void> {
    const running = antiLegionellaRunning(snapshot.devices, zone.parentId);
    this.legionellaTarget = antiLegionellaSetting(snapshot.devices, zone.parentId);
    const before = this.getCapabilityValue('csnet_antilegionella') as boolean | null;
    await this.show('csnet_antilegionella', running);
    if (running === null) return;

    const tank = dhwTankTemperatures(snapshot.devices, zone.parentId);
    const temperature = coldestTemperature(tank.top, tank.bottom) ?? zone.currentTemperature;
    const stored = storedCycle(this.getStoreValue(CYCLE_STORE));
    const { cycle, report } = followCycle(stored, running, Date.now(), temperature, this.legionellaTarget);
    if (JSON.stringify(cycle) !== JSON.stringify(stored)) {
      await this.setStoreValue(CYCLE_STORE, cycle).catch((err) => this.error('Could not keep the cycle', err));
    }

    if (before === null || running === before) return;
    const trigger = (card: string, tokens: Record<string, unknown>) => this.homey.flow.getDeviceTriggerCard(card)
      .trigger(this, tokens).catch((err) => this.error('Flow trigger failed', err));
    // temperatures in the unit the user chose
    const shown = (value: number | null | undefined) => (typeof value === 'number' ? toDisplay(value, 'temperature', this.units) : 0);
    if (running) {
      await trigger('dhw_antilegionella_started', { target: shown(this.legionellaTarget) });
    } else {
      await trigger('dhw_antilegionella_ended', {
        duration: report?.minutes ?? 0,
        temperature: shown(report?.temperature),
        target: shown(report?.target ?? this.legionellaTarget),
        reached: report?.reached === true,
      });
    }
  }

  /**
   * Turn the boost off as the settings ask. Checked at each reading, so it also covers
   * a boost started from CSNet Manager or the unit.
   */
  private async followBoost(zone: CsnetZone): Promise<void> {
    if (zone.doingBoost === null) return;
    const stored: unknown = this.getStoreValue(BOOST_SINCE_STORE);
    if (!zone.doingBoost) {
      this.boostStopSentAt = 0;
      if (typeof stored === 'number') await this.unsetStoreValue(BOOST_SINCE_STORE);
      return;
    }
    const since = typeof stored === 'number' ? stored : Date.now();
    if (typeof stored !== 'number') await this.setStoreValue(BOOST_SINCE_STORE, since);

    // an order to start or stop is still on its way
    if (this.getCapabilityValue('power_boost') !== true) return;
    if (Date.now() - this.boostStopSentAt < BOOST_STOP_RETRY_MS) return;

    const reason = dhwBoostStop(
      {
        // the anti-legionella cycle heats past the target: leave it alone
        whenHot: this.getSetting('boost_off_when_hot') === true && this.getCapabilityValue('csnet_antilegionella') !== true,
        maxMinutes: Number(this.getSetting('boost_max_minutes')) || 0,
      },
      // the target as shown: one just set in Homey may not be in the reading yet
      { current: zone.currentTemperature, target: this.currentValue<number>('target_temperature') },
      (Date.now() - since) / 60_000,
    );
    if (!reason) return;

    this.log(`Turning the boost off (${reason})`);
    try {
      await this.order(
        () => this.app.getService().client.setDhwBoost(this.zoneStore.parentId, false),
        { power_boost: false },
      );
      this.boostStopSentAt = Date.now();
      await this.setCapabilityValue('power_boost', false);
    } catch (err) {
      this.error('Could not turn the boost off, trying again at the next reading', err);
    }
  }

  protected override async applyZone(zone: CsnetZone, snapshot: CsnetSnapshot): Promise<void> {
    const maxOverride = this.maxTemperature ?? (Number(this.getSetting('max_temperature')) || 0);
    const range = dhwTargetRange(zone, snapshot.devices, maxOverride);
    await this.ensureOptions('target_temperature', { min: range.min, max: range.max, step: range.step });

    await this.show('measure_temperature', zone.currentTemperature);
    await this.show('target_temperature', zone.settingTemperature);
    await this.show('onoff', zone.onOff === null ? null : zone.onOff === 1);
    await this.show('power_boost', zone.doingBoost);
    await this.showOperation(operationStatusId(zone.operationStatus), 'dhw_operation_changed');

    const tank = dhwTankTemperatures(snapshot.devices, zone.parentId);
    await this.showOptional('measure_temperature.top', probe(tank.top), probe(tank.top) !== null, TANK_PROBES['measure_temperature.top']);
    await this.showOptional('measure_temperature.bottom', probe(tank.bottom), probe(tank.bottom) !== null, TANK_PROBES['measure_temperature.bottom']);

    await this.followLegionella(zone, snapshot);
    await this.followBoost(zone);
    await this.publishWidgetState(DHW_WIDGET_EVENT, this.widgetState());
  }

}
