import assert from 'node:assert/strict';
import {
  appendFile, mkdir, mkdtemp, readdir, readFile, rm, writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  after, before, describe, it,
} from 'node:test';
import {
  daysBefore, Journal, JOURNAL_COLUMNS, JOURNAL_HEADER, journalLine,
} from '../lib/journal.js';
import { journalRow } from '../lib/journalRow.js';
import type { CsnetZone } from '../lib/csnet/types.js';
import type { UnitReadings } from '../lib/unit.js';

describe('journal', () => {
  let folder = '';
  before(async () => {
    folder = await mkdtemp(join(tmpdir(), 'journal-'));
  });
  after(async () => {
    await rm(folder, { recursive: true, force: true });
  });

  it('leaves unknown values empty, keeps zeros and writes booleans as 1 and 0', () => {
    const cells = journalLine({
      time: 't', compressor: false, compressor_hz: 0, outdoor: -3, c1_status: 'a;b',
    }).split(';');
    assert.equal(cells.length, JOURNAL_COLUMNS.length);
    const cell = (name: typeof JOURNAL_COLUMNS[number]) => cells[JOURNAL_COLUMNS.indexOf(name)];
    assert.equal(cell('compressor'), '0');
    assert.equal(cell('compressor_hz'), '0');
    assert.equal(cell('outdoor'), '-3');
    assert.equal(cell('water_in'), '');
    assert.equal(cell('c1_status'), 'a b');
  });

  it('writes one file a day with its header once', async () => {
    const journal = new Journal(join(folder, 'days'));
    await Promise.all([journal.append('2026-12-23', { unit: 1 }), journal.append('2026-12-23', { unit: 2 })]);
    const lines = (await journal.read('2026-12-23'))!.trim().split('\n');
    assert.equal(lines.length, 3);
    assert.equal(lines[0], JOURNAL_COLUMNS.join(';'));
    assert.deepEqual(await journal.days(), ['2026-12-23']);
  });

  it('drops the days older than 90', async () => {
    assert.equal(daysBefore('2026-03-01', 1), '2026-02-28');
    const journal = new Journal(join(folder, 'old'));
    await journal.append(daysBefore('2026-12-23', 90), {});
    await journal.append(daysBefore('2026-12-23', 89), {});
    await journal.append('2026-12-23', {});
    assert.deepEqual(await journal.days(), ['2026-12-23', daysBefore('2026-12-23', 89)]);
  });

  it('reads nothing but a day, and can be emptied', async () => {
    const journal = new Journal(join(folder, 'clear'));
    await journal.append('2026-12-23', {});
    assert.equal(await journal.read('../clear/2026-12-23'), null);
    assert.equal(await journal.read(undefined), null);
    await journal.clear();
    assert.deepEqual(await journal.days(), []);
  });
});

describe('journal row', () => {
  it('takes the zones of its own unit and names the phase', () => {
    const readings = { compressorRunning: true, defrosting: false, compressorFrequency: 40 } as UnitReadings;
    const zone = {
      parentId: 7, zoneType: 3, operationStatus: null, currentTemperature: 50, settingTemperature: 54, doingBoost: false,
    } as CsnetZone;
    const row = journalRow(7, null, true, readings, [zone, { ...zone, parentId: 8, currentTemperature: 1 }], 0);
    assert.equal(row.phase, 'dhw');
    assert.equal(row.dhw_temperature, 50);
    assert.equal(row.time, '1970-01-01T00:00:00.000Z');
    assert.equal(row.last_contact, null);
  });
});

/** The columns of the first format: they must keep their names and places. */
const FIRST_COLUMNS = 'time;unit;last_contact;phase;compressor;compressor_hz;compressor_a;water_out;water_in;water_target;flow_l_min;'
  + 'pump_speed;outdoor;defrost;heat_kw;backup_heater;dhw_heater;c1_status;c1_temperature;c1_target;c2_status;c2_temperature;'
  + 'c2_target;dhw_status;dhw_temperature;dhw_target;dhw_boost;alarm_code';
const OLD_ROW = '2026-12-23T08:00:00.000Z;1;;heating;1;40;3;35;30;36;20;60;4;0;2.4;0;0;heat_thermo_on;20.5;21;;;;;;;;0';
const columns = (line: string) => Object.fromEntries(JOURNAL_HEADER.split(';').map((name, i) => [name, line.split(';')[i]]));
const enospc = () => Object.assign(new Error('no space left on device (injected)'), { code: 'ENOSPC' });

describe('journal formats', () => {
  let folder = '';
  before(async () => {
    folder = await mkdtemp(join(tmpdir(), 'journal2-'));
  });
  after(async () => {
    await rm(folder, { recursive: true, force: true });
  });

  /** A folder holding files as an earlier run left them. */
  async function seeded(name: string, files: Record<string, string>): Promise<string> {
    const path = join(folder, name);
    await mkdir(path, { recursive: true });
    for (const [file, text] of Object.entries(files)) await writeFile(join(path, file), text);
    return path;
  }

  it('keeps the first 28 columns and only adds after them', () => {
    assert.ok(JOURNAL_HEADER.startsWith(`${FIRST_COLUMNS};schema_version;water_pressure_bar;`));
    assert.ok(JOURNAL_HEADER.endsWith(';data_quality;acquisition_timestamp'));
    assert.equal(new Set(JOURNAL_COLUMNS).size, JOURNAL_COLUMNS.length);
  });

  it('neutralises formulas and line breaks in text, not negative numbers', () => {
    const row = columns(journalLine({
      alarm_text: '=HYPERLINK("x");\r\nrest', heating_curve: '  @cmd', phase: '+1+2', operating_mode: '-cmd', outdoor: -3, c1_status: '-4',
    }));
    assert.equal(row.alarm_text, '\'=HYPERLINK(\'x\')   rest');
    assert.equal(row.heating_curve, '\'  @cmd');
    assert.equal(row.phase, '\'+1+2');
    assert.equal(row.operating_mode, '\'-cmd');
    assert.equal(row.outdoor, '-3');
    assert.equal(row.c1_status, '-4');
  });

  it('never widens nor rewrites a file of another format, and reads the day as one CSV', async () => {
    const untouched = `${FIRST_COLUMNS}\n${OLD_ROW}\n`;
    const path = await seeded('migration', { '2026-12-23.csv': untouched });
    const journal = new Journal(path);
    await journal.append('2026-12-23', { time: '2026-12-23T09:00:00.000Z', unit: 1, water_pressure_bar: 1.8 });
    await journal.append('2026-12-23', { time: '2026-12-23T09:01:00.000Z', unit: 2, water_pressure_bar: 1.6 });
    assert.equal(await readFile(join(path, '2026-12-23.csv'), 'utf8'), untouched);
    assert.deepEqual((await readdir(path)).sort(), ['2026-12-23.csv', '2026-12-23.v2.csv']);
    assert.deepEqual(await journal.days(), ['2026-12-23']);
    const lines = (await journal.read('2026-12-23'))!.trim().split('\n');
    assert.equal(lines.length, 4);
    assert.equal(lines[0], JOURNAL_HEADER);
    const old = columns(lines[1]!);
    assert.equal(lines[1]!.split(';').length, JOURNAL_COLUMNS.length);
    assert.equal(old.c1_temperature, '20.5');
    assert.equal(old.water_pressure_bar, '');
    assert.equal(old.schema_version, '');
    assert.equal(columns(lines[3]!).water_pressure_bar, '1.6');
  });

  it('maps by name an old day alone, and a file whose columns are in another order', async () => {
    const path = await seeded('names', { '2026-12-22.csv': 'time;alarm_code;unit;unheard_of\n2026-12-22T00:00:00.000Z;7;1;x\n' });
    const lines = (await new Journal(path).read('2026-12-22'))!.trim().split('\n');
    assert.equal(lines[0], JOURNAL_HEADER);
    assert.equal(columns(lines[1]!).alarm_code, '7');
    assert.equal(columns(lines[1]!).unit, '1');
    assert.equal(columns(lines[1]!).phase, '');
  });

  it('goes to a further version when the second file differs too', async () => {
    const path = await seeded('versions', { '2026-12-23.csv': `${FIRST_COLUMNS}\n`, '2026-12-23.v2.csv': 'time;unit\n' });
    await new Journal(path).append('2026-12-23', { unit: 1 });
    assert.equal(await readFile(join(path, '2026-12-23.v3.csv'), 'utf8'), `${JOURNAL_HEADER}\n${journalLine({ unit: 1 })}\n`);
  });

  it('starts a new line after a line cut short, and leaves a cut header alone', async () => {
    const cut = await seeded('cut', { '2026-12-23.csv': `${JOURNAL_HEADER}\n2026-12-23T08:0` });
    await new Journal(cut).append('2026-12-23', { unit: 1 });
    assert.equal(await readFile(join(cut, '2026-12-23.csv'), 'utf8'), `${JOURNAL_HEADER}\n2026-12-23T08:0\n${journalLine({ unit: 1 })}\n`);

    const header = await seeded('cut-header', { '2026-12-23.csv': 'time;uni' });
    await new Journal(header).append('2026-12-23', { unit: 1 });
    assert.equal(await readFile(join(header, '2026-12-23.csv'), 'utf8'), 'time;uni');
    assert.deepEqual((await readdir(header)).sort(), ['2026-12-23.csv', '2026-12-23.v2.csv']);

    const empty = await seeded('empty', { '2026-12-23.csv': '' });
    await new Journal(empty).append('2026-12-23', { unit: 1 });
    assert.ok((await readFile(join(empty, '2026-12-23.csv'), 'utf8')).startsWith(`${JOURNAL_HEADER}\n`));
  });

  it('keeps as many days as configured, and drops the oldest over the size cap but never today', async () => {
    const days = Object.fromEntries(Array.from({ length: 12 }, (_, i) => [`${daysBefore('2026-12-23', i + 1)}.csv`, 'x'.repeat(1000)]));
    const path = await seeded('cap', days);
    const journal = new Journal(path, { days: 7 });
    await journal.purge('2026-12-23');
    assert.equal((await journal.days()).length, 6);
    journal.configure({ maxBytes: 2500 });
    await journal.purge('2026-12-23');
    assert.deepEqual(await journal.days(), ['2026-12-22', '2026-12-21']);
    assert.equal(await journal.size(), 2000);
    journal.configure({ maxBytes: 1 });
    await journal.append('2026-12-23', { unit: 1 });
    await journal.append('2026-12-23', { unit: 1 });
    assert.deepEqual(await journal.days(), ['2026-12-23']);
  });

  it('reports a full disk to its caller and records again afterwards', async () => {
    let full = false;
    const path = join(folder, 'full');
    const journal = new Journal(path, {
      fs: {
        appendFile: async (file, data, options) => {
          if (full) {
            await appendFile(file, String(data).slice(0, 12), options);
            throw enospc();
          }
          return appendFile(file, data, options);
        },
      },
    });
    await journal.append('2026-12-23', { unit: 1 });
    full = true;
    await assert.rejects(journal.append('2026-12-23', { unit: 2, time: '2026-12-23T00:00:00.000Z' }), { code: 'ENOSPC' });
    full = false;
    await journal.append('2026-12-23', { unit: 3 });
    const lines = (await journal.read('2026-12-23'))!.trim().split('\n');
    assert.equal(lines.length, 4);
    assert.equal(lines[3], journalLine({ unit: 3 }));
  });
});

describe('journal row, newer columns', () => {
  const readings = {
    compressorRunning: true,
    defrosting: false,
    waterPressure: 1.8,
    electricPower: 1.2,
    heatOutput: 4.1,
    pumpRunning: true,
    cooling: false,
    curveC1: { type: 'fixed', fixed: 40, ecoOffset: 5 },
    curveC2: { type: 'gradient', fixed: null, ecoOffset: null },
  } as UnitReadings;
  const zone = {
    parentId: 7, zoneType: 3, operationStatus: null, currentTemperature: 50, settingTemperature: 54, doingBoost: false, mode: 1,
  } as CsnetZone;
  const devices = (status: Record<string, unknown>) => ({ data: [{ indoors: [{ id: 7, heatingStatus: status }] }] });
  const time = Date.parse('2026-12-23T12:00:00Z');

  it('leaves empty what it was not told', () => {
    const row = journalRow(7, null, false, readings, [zone], time);
    assert.equal(row.schema_version, 2);
    assert.equal(row.water_pressure_bar, 1.8);
    assert.equal(row.electric_power_source, 'estimated');
    assert.equal(row.heat_power_source, 'calculated');
    assert.equal(row.heating_curve, 'C1 fixed 40 eco 5, C2 gradient');
    for (const column of ['electricity_total_kwh', 'dhw_temperature_top', 'data_quality', 'acquisition_timestamp', 'alarm_text'] as const) {
      assert.ok(row[column] === null || row[column] === undefined, column);
    }
  });

  it('takes energy, tank probes, anti-legionella and the alarm text from the extras', () => {
    const row = journalRow(7, null, false, readings, [{ ...zone, zoneType: 1, mode: null }, zone], time, {
      devices: devices({
        topTempDHW: 51, bottomTempDHW: 47, antiLegionellaStatusDHW: 1, mode: 2,
      }),
      energy: {
        total: { electricity: 100, heat: 320 }, today: null, todayHeating: null, month: { electricity: 10, heat: 35 }, year: { electricity: 0, heat: 0 },
      },
      alarmText: 'Synthetic alarm',
    });
    assert.equal(row.dhw_temperature_top, 51);
    assert.equal(row.dhw_temperature_bottom, 47);
    assert.equal(row.dhw_antilegionella, true);
    assert.equal(row.operating_mode, 'auto');
    assert.equal(row.electricity_total_kwh, 100);
    assert.equal(row.electricity_today_kwh, undefined);
    assert.equal(row.cop_month, 3.5);
    assert.equal(row.cop_year, null);
    assert.equal(row.alarm_text, 'Synthetic alarm');
  });

  it('drops the markers of absent probes, and every tank value without a tank', () => {
    for (const marker of [255, -67, -127]) {
      const row = journalRow(7, null, false, readings, [zone], time, { devices: devices({ topTempDHW: marker, bottomTempDHW: marker }) });
      assert.equal(row.dhw_temperature_top, null);
      assert.equal(row.dhw_temperature_bottom, null);
    }
    const status = devices({ topTempDHW: 80, bottomTempDHW: 80, antiLegionellaStatusDHW: 0 });
    const none = journalRow(7, null, false, readings, [{ ...zone, zoneType: 1 }], time, { devices: status });
    assert.equal(none.dhw_temperature_top, null);
    assert.equal(none.dhw_antilegionella, null);
    assert.equal(none.operating_mode, 'heat');
  });

  it('flags carried over and silent readings', () => {
    const quality = (lastContact: number, devicesAt: number | null) => journalRow(7, lastContact, false, readings, [], time, {
      devicesAt, polledAt: time,
    });
    assert.equal(quality(time, time).data_quality, 'ok');
    assert.equal(quality(time, time - 60_000).data_quality, 'carried_over');
    assert.equal(quality(time, time - 60_000).acquisition_timestamp, '2026-12-23T11:59:00.000Z');
    assert.equal(quality(time - 31 * 60_000, time).data_quality, 'silent');
    assert.equal(quality(time, null).data_quality, null);
  });
});
