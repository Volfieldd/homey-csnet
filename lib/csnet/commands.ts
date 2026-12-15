/*
 * Derived from CSNet Home for Home Assistant
 *   https://github.com/mmornati/home-assistant-csnet-home
 *   Copyright Marco Mornati (mmornati) and the project's contributors
 *   Licensed under the Apache License, Version 2.0
 * Upstream: custom_components/csnet_home/api.py
 * Modified for Homey: TypeScript port; the forms are built by pure functions so they can be tested.
 * See CREDITS.md and NOTICE.
 */
/*
 * Every order is a form posted to /data/indoor/heat_setting, as the CSNet web app sends it.
 * The client adds `_csrf`.
 */

import { Mode, ZoneType } from './constants.js';
import { circuitForZone } from './parse.js';
import type { CsnetForm } from './types.js';

export type HvacMode = 'heat' | 'cool' | 'auto' | 'off';
export type Preset = 'eco' | 'comfort';
export type DhwMode = 'eco' | 'performance' | 'on' | 'off';

function base(parentId: number): CsnetForm {
  return { orderStatus: 'PENDING', indoorId: String(parentId) };
}

/** The form fields the web app adds to orders about one zone. */
function zoneBase(zoneType: number, parentId: number, nowMs: number): CsnetForm {
  return {
    id: `${parentId}${zoneType}`,
    updatedOn: String(Math.trunc(nowMs)),
    ...base(parentId),
  };
}

function runStopKey(zoneType: number): string {
  const { circuit, water } = circuitForZone(zoneType);
  return water ? `runStopC${circuit}` : `runStopC${circuit}Air`;
}

/** Target temperature of a zone. Room circuits take tenths of a degree, the others whole degrees. */
export function setTemperatureForm(zoneType: number, parentId: number, mode: number | null, temperature: number): CsnetForm {
  const form = base(parentId);
  const whole = String(Math.trunc(temperature));
  switch (zoneType) {
    case ZoneType.DHW:
      form.settingTempDHW = whole;
      break;
    case ZoneType.SWIMMING_POOL:
      form.settingTempSWP = whole;
      break;
    case ZoneType.C1_WATER:
      form[mode === Mode.COOL ? 'fixTempCoolC1' : 'fixTempHeatC1'] = whole;
      break;
    case ZoneType.C2_WATER:
      form[mode === Mode.COOL ? 'fixTempCoolC2' : 'fixTempHeatC2'] = whole;
      break;
    default:
      // round, not truncate: 19.9 * 10 is 198.99999999999997
      form[`settingTempRoomZ${zoneType}`] = String(Math.round(temperature * 10));
  }
  return form;
}

/** Fixed water temperature of a circuit (only meaningful when its water law type is "fixed"). */
export function setFixedWaterTemperatureForm(circuit: 1 | 2, parentId: number, mode: number, temperature: number): CsnetForm {
  const form = base(parentId);
  const whole = String(Math.trunc(temperature));
  if (mode === Mode.HEAT || mode === Mode.AUTO) form[`fixTempHeatC${circuit}`] = whole;
  if (mode === Mode.COOL || mode === Mode.AUTO) form[`fixTempCoolC${circuit}`] = whole;
  if (mode !== Mode.HEAT && mode !== Mode.COOL && mode !== Mode.AUTO) {
    throw new Error(`Invalid mode ${mode} for a fixed water temperature`);
  }
  return form;
}

/** Heat / cool / auto, which also switches the zone on; off only stops it and keeps the mode. */
export function setHvacModeForm(zoneType: number, parentId: number, hvacMode: HvacMode, nowMs: number): CsnetForm {
  const form = zoneBase(zoneType, parentId, nowMs);
  const key = runStopKey(zoneType);
  if (hvacMode === 'off') {
    form[key] = '0';
    return form;
  }
  const modes: Record<Exclude<HvacMode, 'off'>, number> = { heat: Mode.HEAT, cool: Mode.COOL, auto: Mode.AUTO };
  form.mode = String(modes[hvacMode]);
  form[key] = '1';
  return form;
}

/** Eco / comfort of a circuit. The web app also sends the current mode and run state when it knows them. */
export function setPresetForm(
  zoneType: number,
  parentId: number,
  preset: Preset,
  nowMs: number,
  current: { mode?: number | null; onOff?: number | null } = {},
): CsnetForm {
  const form = zoneBase(zoneType, parentId, nowMs);
  const { circuit } = circuitForZone(zoneType);
  if (current.mode !== undefined && current.mode !== null) form.mode = String(current.mode);
  if (current.onOff !== undefined && current.onOff !== null) form[runStopKey(zoneType)] = String(current.onOff);
  form[`ecoModeC${circuit}`] = preset === 'eco' ? '0' : '1';
  return form;
}

/** Hot water tank: performance = boost on, eco = boost off, on/off = run or stop. */
export function setDhwModeForm(parentId: number, dhwMode: DhwMode): CsnetForm {
  const form = base(parentId);
  switch (dhwMode) {
    case 'performance':
      form.boostDHW = '1';
      form.runStopDHW = '1';
      break;
    case 'eco':
      form.boostDHW = '0';
      form.runStopDHW = '1';
      break;
    case 'on':
      form.runStopDHW = '1';
      break;
    case 'off':
      form.runStopDHW = '0';
      break;
    default:
      throw new Error(`Unknown hot water mode ${String(dhwMode)}`);
  }
  return form;
}

/** Hot water boost alone ("forced" heating of the tank). */
export function setDhwBoostForm(parentId: number, on: boolean): CsnetForm {
  return { ...base(parentId), boostDHW: on ? '1' : '0' };
}

export function setSwimmingPoolForm(parentId: number, on: boolean): CsnetForm {
  return { ...base(parentId), runStopSWP: on ? '1' : '0' };
}

/** Silent mode is a setting of the whole unit: there is no per-circuit key. */
export function setSilentModeForm(zoneType: number, parentId: number, on: boolean, nowMs: number): CsnetForm {
  return { ...zoneBase(zoneType, parentId, nowMs), silentMode: on ? '1' : '0' };
}

/** Fan coil speed of a circuit (standard models: 0 off, 1 low, 2 medium, 3 auto). */
export function setFanSpeedForm(zoneType: number, parentId: number, speed: number, circuit: 1 | 2, nowMs: number): CsnetForm {
  return { ...zoneBase(zoneType, parentId, nowMs), [`fan${circuit}Speed`]: String(speed) };
}

/** Form for /data/deletemyspecificalarm. */
export function deleteAlarmForm(installationId: string | number, alarmId: string | number): CsnetForm {
  return { installationId: String(installationId), alarmId: String(alarmId) };
}
