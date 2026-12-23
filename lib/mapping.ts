/*
 * Derived from CSNet Home for Home Assistant
 *   https://github.com/mmornati/home-assistant-csnet-home
 *   Copyright Marco Mornati (mmornati) and the project's contributors
 *   Licensed under the Apache License, Version 2.0
 * Upstream: custom_components/csnet_home/climate.py, custom_components/csnet_home/water_heater.py, custom_components/csnet_home/api.py
 * Modified for Homey: modes, presets and temperature limits rewritten as pure functions for Homey capabilities.
 * See CREDITS.md and NOTICE.
 */
/**
 * From CSNet readings to Homey capability values, and back. Pure functions, tested
 * without Homey.
 */

import {
  HEATING_MAX_TEMPERATURE, HEATING_MIN_TEMPERATURE, Mode, OperationStatus, WATER_CIRCUIT_MAX_HEAT, WATER_CIRCUIT_MIN_HEAT,
  WATER_HEATER_MAX_TEMPERATURE, WATER_HEATER_MIN_TEMPERATURE, ZoneType,
} from './csnet/constants.js';
import type { Preset } from './csnet/commands.js';
import { indoorSection, num, temperatureLimits } from './csnet/parse.js';
import type { CsnetZone, JsonObject } from './csnet/types.js';

export type ThermostatMode = 'heat' | 'cool' | 'auto' | 'off';

export type OperationStatusId =
  | 'off'
  | 'heat_demand_off'
  | 'heat_thermo_off'
  | 'heat_thermo_on'
  | 'cool_demand_off'
  | 'cool_thermo_off'
  | 'cool_thermo_on'
  | 'dhw_off'
  | 'dhw_on'
  | 'swp_off'
  | 'swp_on'
  | 'alarm';

const OPERATION_STATUS_IDS: Record<number, OperationStatusId> = {
  [OperationStatus.OFF]: 'off',
  [OperationStatus.COOL_DEMAND_OFF]: 'cool_demand_off',
  [OperationStatus.COOL_THERMO_OFF]: 'cool_thermo_off',
  [OperationStatus.COOL_THERMO_ON]: 'cool_thermo_on',
  [OperationStatus.HEAT_DEMAND_OFF]: 'heat_demand_off',
  [OperationStatus.HEAT_THERMO_OFF]: 'heat_thermo_off',
  [OperationStatus.HEAT_THERMO_ON]: 'heat_thermo_on',
  [OperationStatus.DHW_OFF]: 'dhw_off',
  [OperationStatus.DHW_ON]: 'dhw_on',
  [OperationStatus.SWP_OFF]: 'swp_off',
  [OperationStatus.SWP_ON]: 'swp_on',
  [OperationStatus.ALARM]: 'alarm',
};

export function operationStatusId(status: number | null): OperationStatusId | null {
  return status === null ? null : OPERATION_STATUS_IDS[status] ?? null;
}

/** Zone types each driver pairs. */
export const HEATING_ZONE_TYPES: readonly number[] = [ZoneType.C1_AIR, ZoneType.C2_AIR, ZoneType.C1_WATER, ZoneType.C2_WATER];
export const DHW_ZONE_TYPES: readonly number[] = [ZoneType.DHW];

export function thermostatMode(zone: Pick<CsnetZone, 'onOff' | 'mode'>): ThermostatMode | null {
  if (zone.onOff === 0) return 'off';
  if (zone.onOff !== 1) return null;
  if (zone.mode === Mode.HEAT) return 'heat';
  if (zone.mode === Mode.COOL) return 'cool';
  if (zone.mode === Mode.AUTO) return 'auto';
  return null;
}

/**
 * The CSNet mode and run state a circuit will have in this thermostat mode: what the
 * orders sent with them (target, comfort / eco) must carry. Off keeps the last mode.
 */
export function zoneStateFor(
  mode: ThermostatMode | null,
  zone: Pick<CsnetZone, 'onOff' | 'mode'>,
): { mode: number | null; onOff: number | null } {
  switch (mode) {
    case 'off': return { mode: zone.mode, onOff: 0 };
    case 'heat': return { mode: Mode.HEAT, onOff: 1 };
    case 'cool': return { mode: Mode.COOL, onOff: 1 };
    case 'auto': return { mode: Mode.AUTO, onOff: 1 };
    default: return { mode: zone.mode, onOff: zone.onOff };
  }
}

export const THERMOSTAT_MODE_TITLES: Readonly<Record<ThermostatMode, Record<'en' | 'fr' | 'nl' | 'de', string>>> = {
  heat: {
    en: 'Heat', fr: 'Chauffage', nl: 'Verwarmen', de: 'Heizen',
  },
  cool: {
    en: 'Cool', fr: 'Rafraîchissement', nl: 'Koelen', de: 'Kühlen',
  },
  auto: {
    en: 'Auto', fr: 'Auto', nl: 'Auto', de: 'Auto',
  },
  off: {
    en: 'Off', fr: 'Arrêt', nl: 'Uit', de: 'Aus',
  },
};

/** Modes the zone offers: off and heat always, cool and auto when the unit has them. */
export function availableThermostatModes(zone: Pick<CsnetZone, 'hasCooling' | 'hasAuto'>): ThermostatMode[] {
  const modes: ThermostatMode[] = ['heat'];
  if (zone.hasCooling) modes.push('cool');
  if (zone.hasAuto) modes.push('auto');
  modes.push('off');
  return modes;
}

/** eco / comfort, or null when the circuit has no such choice (-1). */
export function preset(zone: Pick<CsnetZone, 'ecoComfort'>): Preset | null {
  if (zone.ecoComfort === 0) return 'eco';
  if (zone.ecoComfort === 1) return 'comfort';
  return null;
}

/** The circuit offers eco / comfort (CSNet sends -1 where it does not). */
export function hasPreset(zone: Pick<CsnetZone, 'ecoComfort'>): boolean {
  return zone.ecoComfort === 0 || zone.ecoComfort === 1;
}

export interface TargetRange {
  min: number;
  max: number;
  step: number;
}

/** A target rounded to the step and kept within the range; null when it is not a number. */
export function boundTarget(value: number, range: TargetRange): number | null {
  if (!Number.isFinite(value)) return null;
  return Math.min(range.max, Math.max(range.min, Math.round(value / range.step) * range.step));
}

/** A circuit controlled on the water temperature (rather than the room's). */
export function isWaterCircuit(zoneType: number | null): boolean {
  return zoneType === ZoneType.C1_WATER || zoneType === ZoneType.C2_WATER;
}

/**
 * Range of a heating zone's target before the unit reports one: the CSNet web app's
 * defaults. Room circuits take tenths of a degree, water circuits whole degrees.
 */
export function defaultHeatingRange(water: boolean): TargetRange {
  return water
    ? { min: WATER_CIRCUIT_MIN_HEAT, max: WATER_CIRCUIT_MAX_HEAT, step: 1 }
    : { min: HEATING_MIN_TEMPERATURE, max: HEATING_MAX_TEMPERATURE, step: 0.5 };
}

/** Range and step of the target temperature of a heating zone. */
export function heatingTargetRange(zone: CsnetZone, devices: JsonObject | null): TargetRange {
  const zoneType = zone.zoneType ?? ZoneType.C1_AIR;
  const fallback = defaultHeatingRange(isWaterCircuit(zoneType));
  const limits = temperatureLimits(zoneType, zone.mode, devices, zone.parentId);
  return { min: limits.min ?? fallback.min, max: limits.max ?? fallback.max, step: fallback.step };
}

/** Highest hot water target when the unit reports none and the user set none. */
export const DHW_DEFAULT_MAX = 60;

/**
 * Range of the hot water target. Many units report dhwMax = 0 (no limit): the
 * highest target is then the user's setting, or DHW_DEFAULT_MAX. A limit the unit
 * reports always wins over a higher setting.
 */
export function dhwTargetRange(zone: CsnetZone, devices: JsonObject | null, maxSetting = 0): TargetRange {
  const min = WATER_HEATER_MIN_TEMPERATURE;
  const reported = num(indoorSection(devices, 'heatingStatus', zone.parentId)?.dhwMax);
  let max = maxSetting > min ? Math.min(maxSetting, WATER_HEATER_MAX_TEMPERATURE) : DHW_DEFAULT_MAX;
  if (reported !== null && reported > min) max = Math.min(max, reported);
  return { min, max, step: 1 };
}

/** Anti-legionella cycle running, from the indoor unit's heatingStatus (null when not reported). */
export function antiLegionellaRunning(devices: JsonObject | null, parentId: number | null): boolean | null {
  const status = indoorSection(devices, 'heatingStatus', parentId);
  const value = num(status?.antiLegionellaStatusDHW);
  return value === null ? null : value > 0;
}

/** Temperatures at the top and the bottom of the tank (°C), null where not reported. */
export function dhwTankTemperatures(devices: JsonObject | null, parentId: number | null): { top: number | null; bottom: number | null } {
  const status = indoorSection(devices, 'heatingStatus', parentId);
  return { top: num(status?.topTempDHW), bottom: num(status?.bottomTempDHW) };
}

/** Anti-legionella target temperature (°C), or null. */
export function antiLegionellaSetting(devices: JsonObject | null, parentId: number | null): number | null {
  const status = indoorSection(devices, 'heatingStatus', parentId);
  const value = num(status?.antiLegionellaSettingDHW);
  return value !== null && value > 0 ? value : null;
}
