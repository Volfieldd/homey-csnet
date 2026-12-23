import { ZoneType } from './csnet/constants.js';
import type { CsnetZone } from './csnet/types.js';
import type { JournalRow } from './journal.js';
import { operationStatusId } from './mapping.js';
import type { UnitReadings } from './unit.js';

const C1: readonly number[] = [ZoneType.C1_AIR, ZoneType.C1_WATER];
const C2: readonly number[] = [ZoneType.C2_AIR, ZoneType.C2_WATER];
const iso = (time: number | null) => (time === null ? null : new Date(time).toISOString());

/** One poll of an indoor unit and its zones, as the journal keeps it. */
export function journalRow(
  unit: number,
  lastContact: number | null,
  dhw: boolean,
  readings: UnitReadings,
  zones: readonly CsnetZone[],
  time: number = Date.now(),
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
  };
}
