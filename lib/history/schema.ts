/*
 * The journal's CSV files read back as samples (./types.ts), whatever their version:
 * columns are found by name, an absent or unreadable value is null, and a line that does
 * not fit its header (cut short, corrupted) is left out.
 */
import { JOURNAL_HEADER, journalLine, type JournalRow } from '../journal.js';
import { MISSING_PROBE_BELOW } from '../unit.js';
import type { CircuitSample, Sample } from './types.js';

const SEPARATOR = ';';
const ISO_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{3})?Z$/;
const NUMBER = /^-?\d+(\.\d+)?([eE][+-]?\d+)?$/;
const TANK_PROBE_ABSENT = 255;

type Cell = (column: string) => string;

function time(value: string): number | null {
  const at = ISO_TIME.test(value) ? Date.parse(value) : NaN;
  return Number.isNaN(at) ? null : at;
}

function number(value: string): number | null {
  const n = NUMBER.test(value) ? Number(value) : NaN;
  return Number.isFinite(n) ? n : null;
}

/** A temperature; the markers of an absent probe are no reading. */
function temperature(value: string): number | null {
  const n = number(value);
  return n === null || n <= MISSING_PROBE_BELOW || n === TANK_PROBE_ABSENT ? null : n;
}

function boolean(value: string): boolean | null {
  if (value === '1') return true;
  return value === '0' ? false : null;
}

function text(value: string): string | null {
  // the quote added against spreadsheet formulas is not part of the text
  return value === '' ? null : value.replace(/^'(?=\s*[=+\-@])/, '');
}

function circuit(cell: Cell, name: 'c1' | 'c2' | 'dhw'): CircuitSample | null {
  const value: CircuitSample = {
    status: text(cell(`${name}_status`)),
    temperature: temperature(cell(`${name}_temperature`)),
    target: temperature(cell(`${name}_target`)),
  };
  return value.status === null && value.temperature === null && value.target === null ? null : value;
}

function sample(cell: Cell): Sample | null {
  const at = time(cell('time'));
  const unit = number(cell('unit'));
  if (at === null || unit === null || !Number.isInteger(unit)) return null;
  const quality = cell('data_quality');
  return {
    time: at,
    unit,
    lastContact: time(cell('last_contact')),
    acquiredAt: time(cell('acquisition_timestamp')),
    dataQuality: quality === 'ok' || quality === 'carried_over' || quality === 'silent' ? quality : null,
    compressorRunning: boolean(cell('compressor')),
    compressorHz: number(cell('compressor_hz')),
    compressorA: number(cell('compressor_a')),
    waterOut: temperature(cell('water_out')),
    waterIn: temperature(cell('water_in')),
    waterTarget: temperature(cell('water_target')),
    exchangerOut: temperature(cell('exchanger_out')),
    flow: number(cell('flow_l_min')),
    pumpSpeed: number(cell('pump_speed')),
    pumpRunning: boolean(cell('pump_running')),
    pressure: number(cell('water_pressure_bar')),
    outdoor: temperature(cell('outdoor')),
    outdoorAverage: temperature(cell('outdoor_average')),
    defrost: boolean(cell('defrost')),
    cooling: boolean(cell('cooling')),
    heatKw: number(cell('heat_kw')),
    electricKw: number(cell('electric_power_kw')),
    backupHeater: boolean(cell('backup_heater')),
    dhwHeater: boolean(cell('dhw_heater')),
    discharge: temperature(cell('discharge_temperature')),
    evaporator: temperature(cell('evaporator_temperature')),
    gas: temperature(cell('gas_temperature')),
    liquid: temperature(cell('liquid_temperature')),
    dischargePressure: number(cell('discharge_pressure_bar')),
    suctionPressure: number(cell('suction_pressure_bar')),
    c1: circuit(cell, 'c1'),
    c2: circuit(cell, 'c2'),
    dhw: circuit(cell, 'dhw'),
    dhwBoost: boolean(cell('dhw_boost')),
    dhwTop: temperature(cell('dhw_temperature_top')),
    dhwBottom: temperature(cell('dhw_temperature_bottom')),
    antiLegionella: boolean(cell('dhw_antilegionella')),
    electricityTotal: number(cell('electricity_total_kwh')),
    heatTotal: number(cell('heat_total_kwh')),
    electricityToday: number(cell('electricity_today_kwh')),
    heatToday: number(cell('heat_today_kwh')),
    electricityMonth: number(cell('electricity_month_kwh')),
    heatMonth: number(cell('heat_month_kwh')),
    copMonth: number(cell('cop_month')),
    copYear: number(cell('cop_year')),
    alarmCode: number(cell('alarm_code')),
    alarmText: text(cell('alarm_text')),
    heatingCurve: text(cell('heating_curve')),
    operatingMode: text(cell('operating_mode')),
  };
}

const known = (value: Sample) => Object.values(value).filter((item) => item !== null).length;

/**
 * The samples of a CSV (of one unit when given), oldest first. Of two rows of the same
 * unit and time, the more complete is kept, the later one when they are as complete.
 */
export function parseCsv(csv: string, unit?: number): Sample[] {
  const lines = csv.split('\n');
  // what follows the last line break is nothing, or a line cut while being written
  lines.pop();
  let columns: Map<string, number> | null = null;
  const samples = new Map<string, Sample>();
  for (const raw of lines) {
    const line = raw.replace(/^\uFEFF/, '').replace(/\r$/, '');
    if (line.startsWith(`time${SEPARATOR}`)) {
      columns = new Map(line.split(SEPARATOR).map((name, index) => [name, index]));
      continue;
    }
    if (!columns || line.includes('\u0000')) continue;
    const cells = line.split(SEPARATOR);
    if (cells.length !== columns.size) continue;
    const names: Map<string, number> = columns;
    const value = sample((column) => cells[names.get(column) ?? -1] ?? '');
    if (!value || (unit !== undefined && value.unit !== unit)) continue;
    const key = `${value.unit}/${value.time}`;
    const previous = samples.get(key);
    if (!previous || known(value) >= known(previous)) samples.set(key, value);
  }
  return [...samples.values()].sort((a, b) => a.time - b.time || a.unit - b.unit);
}

/** A row as journalRow() makes it, as a sample: feeds the history when the journal is off. */
export function sampleFromRow(row: JournalRow): Sample | null {
  return parseCsv(`${JOURNAL_HEADER}\n${journalLine(row)}\n`)[0] ?? null;
}
