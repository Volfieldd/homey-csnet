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

/** CSNet sends 255 for a tank probe it does not have (besides -67 and -127). */
export const TANK_PROBE_ABSENT = 255;

/** A tank temperature, or null when the value is one of the markers of an absent probe. */
export function tankProbe(value: number | null): number | null {
  return value === null || value <= MISSING_PROBE_BELOW || value === TANK_PROBE_ABSENT ? null : value;
}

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

/** CSNet's `otcTypeHeatC1/C2`: how the unit works out the water temperature. */
const CURVE_TYPES = ['none', 'points', 'gradient', 'fixed'] as const;
export type CurveType = typeof CURVE_TYPES[number];

export interface HeatingCurve {
  type: CurveType;
  /** °C, the water temperature of a fixed curve; null with another type. */
  fixed: number | null;
  /** °C taken off in eco. */
  ecoOffset: number | null;
}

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
  /** kW, estimated (see electricPower). */
  electricPower: number | null;
  curveC1: HeatingCurve | null;
  curveC2: HeatingCurve | null;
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

/** The heating curve of circuit 1 or 2, or null when the unit does not report it. */
export function heatingCurve(status: JsonObject, circuit: 1 | 2): HeatingCurve | null {
  const type = CURVE_TYPES[num(status[`otcTypeHeatC${circuit}`]) ?? -1];
  if (!type) return null;
  return {
    type,
    fixed: type === 'fixed' ? temperature(status[`fixTempHeatC${circuit}`]) : null,
    ecoOffset: temperature(status[`ecoOffsetTempHeatC${circuit}`]),
  };
}

/** Outdoor capacity codes that only exist with a three-phase supply (8 and 10 HP). */
const THREE_PHASE_CAPACITIES = [64, 80];
const WATTS_PER_AMP_SINGLE = 220;
const WATTS_PER_AMP_THREE = 400 * Math.sqrt(3) * 0.95;

/**
 * Electric power drawn (kW), estimated: CSNet measures none. Ported from the model of
 * mmornati/home-assistant-csnet-home (see NOTICE), without its self-calibration:
 * compressor frequency x pressure difference, kept inside the range of the current the
 * unit reports (whole Amps), plus fan, pump and electronics. The backup and tank heaters
 * are not counted. null when a value it needs is missing.
 */
export function electricPower(status: JsonObject): number | null {
  const hz = notNegative(status.ouHz);
  if (hz === null) return null;
  const speed = Math.min(notNegative(status.pumpSpeed) ?? 0, 100);
  const flowing = (notNegative(status.waterFlow) ?? 0) > 0 || hz > 0;
  const auxiliary = 15 + (flowing ? 47 * (speed / 100) ** 2 : 0);
  if (hz === 0) return Math.round(auxiliary / 10) / 100;

  const amps = notNegative(status.ouCurrent);
  if (amps === null) return null;
  const capacity = num(status.ouCapacityCode);
  // eslint-disable-next-line no-bitwise
  const threePhase = capacity !== null && THREE_PHASE_CAPACITIES.includes(capacity & 0x7f);
  const perAmp = threePhase ? WATTS_PER_AMP_THREE : WATTS_PER_AMP_SINGLE;
  const rpm = notNegative(status.fanRPM);
  const defrosting = (num(status.defrosting) ?? 0) >= 1;
  let fan = defrosting ? 0 : 40;
  if (rpm !== null) fan = 90 * Math.min(1, rpm / 900) ** 3;
  const base = 35 + fan;

  const high = num(status.ouDischargePress);
  const low = num(status.ouSuctionPress);
  const usesPressures = !defrosting && high !== null && low !== null && low !== SUCTION_PRESSURE_ABSENT && high > low;
  let outdoor = base + hz * 15;
  if (usesPressures) {
    const discharge = signedTemperature(status.ouDischargeTemperature) ?? 0;
    outdoor = base + hz * (high - low)
      * (hz > 115 ? 1 - (hz - 115) * 0.008 : 1)
      * (discharge > 90 ? 1 - (discharge - 90) * 0.025 : 1);
  }
  // a single-phase unit over-reads at low speed: there the current only caps
  const floor = hz >= 40 || !(!threePhase && usesPressures);
  outdoor = Math.min((amps + 0.99) * perAmp, Math.max(floor ? amps * perAmp : 0, outdoor));
  return Math.round((outdoor + auxiliary) / 10) / 100;
}

/** The alarm codes of an indoor unit and of its zones, as CSNet gives them. */
function alarmCodesOf(indoor: JsonObject, zones: readonly CsnetZone[]): number[] {
  const status = isObject(indoor.heatingStatus) ? indoor.heatingStatus : {};
  const indoorId = num(indoor.id);
  return [
    num(indoor.alarmCode),
    num(status.alarmNumber),
    ...zones.filter((zone) => indoorId === null || zone.parentId === indoorId).map((zone) => zone.alarmCode),
  ].filter((code): code is number => code !== null);
}

/**
 * The alarm code as CSNet gives it, for the event log: a unit's alarm first, else the
 * negative code of CSNet itself (-1: cloud connection lost), else 0; null when not known.
 * The readings show 0 for the negative ones.
 */
export function rawAlarmCode(indoor: JsonObject, zones: readonly CsnetZone[] = []): number | null {
  const codes = alarmCodesOf(indoor, zones);
  if (codes.length === 0) return null;
  return codes.find((code) => code > 0) ?? codes.find((code) => code < 0) ?? 0;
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
  const alarmCodes = alarmCodesOf(indoor, zones);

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
    electricPower: electricPower(status),
    curveC1: heatingCurve(status, 1),
    curveC2: heatingCurve(status, 2),
    heatOutput: heatOutput(waterFlow, exchangerOutletTemperature ?? waterOutletTemperature, waterInletTemperature, pumpRunning, cooling),
  };
}
