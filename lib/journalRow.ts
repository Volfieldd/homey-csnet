import { Mode, ZoneType } from './csnet/constants.js';
import type { CsnetZone, JsonObject } from './csnet/types.js';
import { cop, type EnergySummary } from './energy.js';
import { SILENT_AFTER_MS } from './health.js';
import { isObject, num } from './csnet/parse.js';
import { JOURNAL_SCHEMA_VERSION, type JournalRow } from './journal.js';
import { antiLegionellaRunning, dhwTankTemperatures, operationStatusId } from './mapping.js';
import {
  indoorUnitById, MISSING_PROBE_BELOW, type HeatingCurve, type UnitReadings,
} from './unit.js';

const C1: readonly number[] = [ZoneType.C1_AIR, ZoneType.C1_WATER];
const C2: readonly number[] = [ZoneType.C2_AIR, ZoneType.C2_WATER];
const iso = (time: number | null | undefined) => (time === null || time === undefined ? null : new Date(time).toISOString());

/** CSNet sends 255 for a tank probe it does not have (besides -67 and -127). */
const TANK_PROBE_ABSENT = 255;

/** What a row holds beyond the unit's readings; left empty when not given. */
export interface JournalExtra {
  /** The snapshot's units list: tank probes, anti-legionella, operating mode. */
  devices?: JsonObject | null;
  /** When that list was read (snapshot.devicesAt). */
  devicesAt?: number | null;
  /** When the snapshot was made (snapshot.at): an older list was carried over. */
  polledAt?: number | null;
  /** The energy records summed (lib/energy.ts). */
  energy?: EnergySummary | null;
  alarmText?: string | null;
}

const probe = (value: number | null) => (value === null || value <= MISSING_PROBE_BELOW || value === TANK_PROBE_ABSENT ? null : value);

function operatingMode(mode: number | null): 'cool' | 'heat' | 'auto' | null {
  if (mode === Mode.COOL) return 'cool';
  if (mode === Mode.HEAT) return 'heat';
  return mode === Mode.AUTO ? 'auto' : null;
}

function curveText(circuit: 1 | 2, curve: HeatingCurve | null | undefined): string[] {
  if (!curve) return [];
  const fixed = curve.fixed === null ? '' : ` ${curve.fixed}`;
  const eco = curve.ecoOffset === null ? '' : ` eco ${curve.ecoOffset}`;
  return [`C${circuit} ${curve.type}${fixed}${eco}`];
}

/** 'silent', 'carried_over' or 'ok'; null when the caller does not say when the list was read. */
function dataQuality(time: number, lastContact: number | null, extra: JournalExtra): 'ok' | 'carried_over' | 'silent' | null {
  const { devicesAt, polledAt } = extra;
  if (lastContact !== null && time - lastContact > SILENT_AFTER_MS) return 'silent';
  if (devicesAt === null || devicesAt === undefined || polledAt === null || polledAt === undefined) return null;
  return devicesAt < polledAt ? 'carried_over' : 'ok';
}

/** One poll of an indoor unit and its zones, as the journal keeps it. */
export function journalRow(
  unit: number,
  lastContact: number | null,
  dhw: boolean,
  readings: UnitReadings,
  zones: readonly CsnetZone[],
  time: number = Date.now(),
  extra: JournalExtra = {},
): JournalRow {
  const own = zones.filter((zone) => zone.parentId === unit);
  const c1 = own.find((zone) => zone.zoneType !== null && C1.includes(zone.zoneType));
  const c2 = own.find((zone) => zone.zoneType !== null && C2.includes(zone.zoneType));
  const tank = own.find((zone) => zone.zoneType === ZoneType.DHW);
  const status = (zone: CsnetZone | undefined) => (zone ? operationStatusId(zone.operationStatus) : null);
  let phase = 'heating';
  if (readings.defrosting === true) phase = 'defrost';
  else if (dhw) phase = 'dhw';
  else if (readings.compressorRunning === null) phase = 'unknown';
  else if (readings.cooling === true) phase = 'cooling';

  const devices = extra.devices ?? null;
  const indoor = devices ? indoorUnitById(devices, unit) : null;
  const heating = indoor && isObject(indoor.heatingStatus) ? indoor.heatingStatus : null;
  // the tank probes mean nothing on a unit without a tank
  const probes = tank ? dhwTankTemperatures(devices, unit) : { top: null, bottom: null };
  const { energy } = extra;
  const curves = [...curveText(1, readings.curveC1), ...curveText(2, readings.curveC2)];
  return {
    time: iso(time),
    unit,
    last_contact: iso(lastContact),
    phase,
    compressor: readings.compressorRunning,
    compressor_hz: readings.compressorFrequency,
    compressor_a: readings.compressorCurrent,
    water_out: readings.waterOutletTemperature,
    water_in: readings.waterInletTemperature,
    water_target: readings.waterTargetTemperature,
    flow_l_min: readings.waterFlow,
    pump_speed: readings.pumpSpeed,
    outdoor: readings.outdoorTemperature,
    defrost: readings.defrosting,
    heat_kw: readings.heatOutput,
    backup_heater: readings.backupHeater,
    dhw_heater: readings.dhwHeater,
    c1_status: status(c1),
    c1_temperature: c1?.currentTemperature,
    c1_target: c1?.settingTemperature,
    c2_status: status(c2),
    c2_temperature: c2?.currentTemperature,
    c2_target: c2?.settingTemperature,
    dhw_status: status(tank),
    dhw_temperature: tank?.currentTemperature,
    dhw_target: tank?.settingTemperature,
    dhw_boost: tank?.doingBoost,
    alarm_code: readings.alarmCode,

    schema_version: JOURNAL_SCHEMA_VERSION,
    water_pressure_bar: readings.waterPressure,
    exchanger_out: readings.exchangerOutletTemperature,
    discharge_temperature: readings.dischargeTemperature,
    evaporator_temperature: readings.evaporatorTemperature,
    gas_temperature: readings.gasTemperature,
    liquid_temperature: readings.liquidTemperature,
    discharge_pressure_bar: readings.dischargePressure,
    suction_pressure_bar: readings.suctionPressure,
    pump_running: readings.pumpRunning,
    cooling: readings.cooling,
    electric_power_kw: readings.electricPower,
    electric_power_source: typeof readings.electricPower === 'number' ? 'estimated' : null,
    heat_power_source: typeof readings.heatOutput === 'number' ? 'calculated' : null,
    electricity_total_kwh: energy?.total.electricity,
    heat_total_kwh: energy?.total.heat,
    electricity_today_kwh: energy?.today?.electricity,
    heat_today_kwh: energy?.today?.heat,
    electricity_month_kwh: energy?.month?.electricity,
    heat_month_kwh: energy?.month?.heat,
    cop_month: energy ? cop(energy.month) : null,
    cop_year: energy ? cop(energy.year) : null,
    outdoor_average: readings.outdoorAverageTemperature,
    dhw_temperature_top: probe(probes.top),
    dhw_temperature_bottom: probe(probes.bottom),
    dhw_antilegionella: tank ? antiLegionellaRunning(devices, unit) : null,
    heating_curve: curves.length > 0 ? curves.join(', ') : null,
    operating_mode: operatingMode(num(heating?.mode) ?? c1?.mode ?? c2?.mode ?? null),
    alarm_text: extra.alarmText,
    data_quality: dataQuality(time, lastContact, extra),
    acquisition_timestamp: iso(extra.devicesAt),
  };
}
