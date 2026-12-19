/*
 * Derived from CSNet Home for Home Assistant
 *   https://github.com/mmornati/home-assistant-csnet-home
 *   Copyright Marco Mornati (mmornati) and the project's contributors
 *   Licensed under the Apache License, Version 2.0
 * Upstream: custom_components/csnet_home/sensor.py, custom_components/csnet_home/binary_sensor.py, custom_components/csnet_home/unit_sensors.py
 * Modified for Homey: field names, scales, probe markers and status flags, rewritten for one Homey device;
 *   refrigerant readings (signed bytes, absent suction sensor) as the upstream compressor sensors read them.
 * See CREDITS.md and NOTICE.
 */
/*
 * Readings of the indoor unit (heat pump) from /data/installationdevices.
 */
import { Mode } from './csnet/constants.js';
import { findIndoorUnit, isObject, num } from './csnet/parse.js';
import type { AlarmUnit } from './alarm.js';
import type { CsnetZone, JsonObject } from './csnet/types.js';

/** CSNet sends -127 or -67 for a temperature probe the unit does not have. */
export const MISSING_PROBE_BELOW = -60;

/** Bits of heatingStatus.systemStatus2Flags (from the CSNet web app). */
export const STATUS_FLAG_BITS = {
  waterPump1: 2,
  compressor: 5,
  boiler: 6,
  dhwHeater: 7,
  spaceHeater: 8,
  c1Demand: 13,
  c2Demand: 14,
} as const;

/** ouSuctionPress of a unit without that sensor (0x80). */
export const SUCTION_PRESSURE_ABSENT = 128;

/** Specific heat of water: kW per (L/min x K). 4.186 kJ/(kg K) / 60 s. */
export const WATER_KW_PER_LMIN_K = 4.186 / 60;

/** heatingStatus.unitModel */
export const UNIT_MODELS: readonly string[] = ['Yutaki S', 'Yutaki SC', 'Yutaki S80', 'Yutaki M', 'Yutaki SC Lite', 'Yutampo'];

export interface UnitReadings {
  outdoorTemperature: number | null;
  waterInletTemperature: number | null;
  waterOutletTemperature: number | null;
  waterTargetTemperature: number | null;
  /** L/min (CSNet: tenths of m³/h). */
  waterFlow: number | null;
  /** bar (CSNet: fiftieths of a bar). */
  waterPressure: number | null;
  /** % */
  pumpSpeed: number | null;
  /** Hz */
  compressorFrequency: number | null;
  compressorRunning: boolean | null;
  /** The water pump runs. */
  pumpRunning: boolean | null;
  defrosting: boolean | null;
  /** The unit is in cooling mode. */
  cooling: boolean | null;
  /** 0 when there is no alarm. */
  alarmCode: number | null;

  /** °C, average of the last hours as the unit computes it. */
  outdoorAverageTemperature: number | null;
  /** °C, water leaving the heat pump's exchanger, before a backup heater or boiler. */
  exchangerOutletTemperature: number | null;
  /** °C, refrigerant leaving the compressor. */
  dischargeTemperature: number | null;
  /** °C, refrigerant in the outdoor coil. */
  evaporatorTemperature: number | null;
  /** °C, refrigerant gas pipe at the indoor exchanger. */
  gasTemperature: number | null;
  /** °C, refrigerant liquid pipe at the indoor exchanger. */
  liquidTemperature: number | null;
  /** A, as the unit reports it (whole amps, truncated). */
  compressorCurrent: number | null;
  /** bar, high side. */
  dischargePressure: number | null;
  /** bar, low side; null on units without the sensor. */
  suctionPressure: number | null;
  /** %, mixing valve of a second circuit. */
  mixingValve: number | null;
  /** The electric backup heater of the heating, or a boiler, runs. */
  backupHeater: boolean | null;
  /** The electric heater of the hot water tank runs. */
  dhwHeater: boolean | null;
  /**
   * kW, heat the heat pump puts in the water now, from the flow and the temperature
   * difference across its exchanger. 0 while the pump stands still. Estimated.
   */
  heatOutput: number | null;
}

function temperature(value: unknown): number | null {
  const n = num(value);
  return n === null || n <= MISSING_PROBE_BELOW ? null : n;
}

/**
 * A temperature the outdoor unit sends as an unsigned byte: 246 is -10 °C. The probe
 * markers (-127, -67) are filtered as for the other temperatures.
 */
function signedTemperature(value: unknown): number | null {
  const n = num(value);
  if (n === null) return null;
  const signed = n > 127 && n <= 255 ? n - 256 : n;
  return signed <= MISSING_PROBE_BELOW ? null : signed;
}

function notNegative(value: unknown): number | null {
  const n = num(value);
  return n === null || n < 0 ? null : n;
}

function flag(flags: number | null, bit: number): boolean | null {
  if (flags === null || flags < 0) return null;
  return (flags & (1 << bit)) !== 0;
}

/** The indoor units of the installation, with their device (the CSNet gateway). */
export function listIndoorUnits(installationDevices: unknown): JsonObject[] {
  if (!isObject(installationDevices) || !Array.isArray(installationDevices.data)) return [];
  return installationDevices.data
    .filter(isObject)
    .flatMap((device) => (Array.isArray(device.indoors) ? device.indoors.filter(isObject) : []))
    .filter((indoor) => num(indoor.id) !== null && isObject(indoor.heatingStatus));
}

/** The indoor unit with this id, or null (no fallback to another unit). */
export function indoorUnitById(installationDevices: unknown, indoorId: number): JsonObject | null {
  const indoor = findIndoorUnit(installationDevices, indoorId);
  return indoor && isObject(indoor.heatingStatus) ? indoor : null;
}

/**
 * When CSNet Manager last heard from the gateway of this indoor unit (ms since 1970),
 * or null when it does not say.
 */
export function unitLastContact(installationDevices: unknown, indoorId: number): number | null {
  if (!isObject(installationDevices) || !Array.isArray(installationDevices.data)) return null;
  const device = installationDevices.data.filter(isObject).find((item) => Array.isArray(item.indoors)
    && item.indoors.some((indoor) => isObject(indoor) && num(indoor.id) === indoorId));
  const time = device ? num(device.lastComm) : null;
  return time !== null && time > 0 ? time : null;
}

/** "Yutaki SC" and the like, or null when the model is unknown. */
export function unitModelName(indoor: JsonObject): string | null {
  const status = isObject(indoor.heatingStatus) ? indoor.heatingStatus : {};
  const model = num(status.unitModel);
  return model !== null && model >= 0 ? UNIT_MODELS[model] ?? null : null;
}

/** What the alarm tables need to know of an indoor unit. */
export function alarmUnit(indoor: JsonObject): AlarmUnit {
  const status = isObject(indoor.heatingStatus) ? indoor.heatingStatus : {};
  return { unitModel: num(status.unitModel), ouCode: num(status.ouCode) };
}

/**
 * Heat put in the water (kW, two decimals): flow (L/min) x temperature rise x specific
 * heat. While cooling, the heat taken out. 0 when the pump stands still; null when a
 * value is missing.
 */
export function heatOutput(
  flow: number | null,
  waterOut: number | null,
  waterIn: number | null,
  pumpRunning: boolean | null,
  cooling: boolean | null,
): number | null {
  if (pumpRunning === false) return 0;
  if (flow === null || waterOut === null || waterIn === null) return null;
  const rise = cooling ? waterIn - waterOut : waterOut - waterIn;
  return Math.round(Math.max(0, rise) * flow * WATER_KW_PER_LMIN_K * 100) / 100;
}

export function unitReadings(indoor: JsonObject, zones: readonly CsnetZone[] = []): UnitReadings {
  const status = isObject(indoor.heatingStatus) ? indoor.heatingStatus : {};
  const flags = num(status.systemStatus2Flags);
  const frequency = notNegative(status.ouHz);
  const flow = notNegative(status.waterFlow);
  const pressure = num(status.waterPressure);
  const target = temperature(status.waterTempSetting);

  let compressorRunning = flag(flags, STATUS_FLAG_BITS.compressor);
  if (compressorRunning === null && frequency !== null) compressorRunning = frequency > 0;

  const defrost = num(status.defrosting);
  const mode = num(status.mode);
  const indoorId = num(indoor.id);
  const alarmCodes = [
    num(indoor.alarmCode),
    num(status.alarmNumber),
    ...zones.filter((zone) => indoorId === null || zone.parentId === indoorId).map((zone) => zone.alarmCode),
  ].filter((code): code is number => code !== null);

  // tenths of m³/h to L/min (x 100 / 60), one decimal
  const waterFlow = flow === null ? null : Math.round((flow * 50) / 3) / 10;
  const waterOutletTemperature = temperature(status.waterOutletTemp);
  const waterInletTemperature = temperature(status.waterInletTemp);
  const exchangerOutletTemperature = temperature(status.waterOutletHPTemp);
  const pumpRunning = flag(flags, STATUS_FLAG_BITS.waterPump1);
  const cooling = mode === null || mode < 0 ? null : mode === Mode.COOL;
  const discharge = notNegative(status.ouDischargePress);
  const suction = notNegative(status.ouSuctionPress);
  const space = flag(flags, STATUS_FLAG_BITS.spaceHeater);
  const boiler = flag(flags, STATUS_FLAG_BITS.boiler);

  return {
    outdoorTemperature: temperature(status.outdoorAmbientTemp),
    waterInletTemperature,
    waterOutletTemperature,
    waterTargetTemperature: target !== null && target > 0 ? target : null,
    waterFlow,
    waterPressure: pressure === null || pressure <= 0 ? null : Math.round((pressure / 50) * 100) / 100,
    pumpSpeed: notNegative(status.pumpSpeed),
    compressorFrequency: frequency,
    compressorRunning,
    pumpRunning,
    defrosting: defrost === null || defrost < 0 ? null : defrost >= 1,
    cooling,
    alarmCode: alarmCodes.length === 0 ? null : alarmCodes.find((code) => code > 0) ?? 0,
    outdoorAverageTemperature: temperature(status.outdoorAmbientAverageTemp),
    exchangerOutletTemperature,
    dischargeTemperature: signedTemperature(status.ouDischargeTemperature),
    evaporatorTemperature: signedTemperature(status.ouEvapTemperature),
    gasTemperature: temperature(status.gasTemp),
    liquidTemperature: temperature(status.liquidTemp),
    compressorCurrent: notNegative(status.ouCurrent),
    dischargePressure: discharge === null || discharge === 0 ? null : discharge,
    suctionPressure: suction === null || suction === SUCTION_PRESSURE_ABSENT ? null : suction,
    mixingValve: notNegative(status.mixingValveOpening),
    backupHeater: space === null && boiler === null ? null : space === true || boiler === true,
    dhwHeater: flag(flags, STATUS_FLAG_BITS.dhwHeater),
    // the heat pump's own heat: at its exchanger outlet, before a backup heater
    heatOutput: heatOutput(waterFlow, exchangerOutletTemperature ?? waterOutletTemperature, waterInletTemperature, pumpRunning, cooling),
  };
}
