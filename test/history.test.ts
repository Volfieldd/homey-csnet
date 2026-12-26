/*
 * All data here is synthetic: made up by these tests, from no real installation.
 */
import assert from 'node:assert/strict';
import {
  mkdtemp, readdir, readFile, rename, rm, writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  after, before, describe, it,
} from 'node:test';
import { digestDay } from '../lib/analytics/digest.js';
import { CsnetClient } from '../lib/csnet/index.js';
import { CsnetService, DEVICES_STALE_MS, type Timers } from '../lib/CsnetService.js';
import { dateParts } from '../lib/energy.js';
import { addSample, buildQuarters, storedQuarterState } from '../lib/history/quarters.js';
import {
  BYTES_PER_UNIT_DAY, daysBefore, DEFAULT_RETENTION, estimateSize, filesToDelete, resolveRetention,
} from '../lib/history/retention.js';
import { parseCsv, sampleFromRow } from '../lib/history/schema.js';
import { HistoryStore } from '../lib/history/store.js';
import { QUARTER_MS, type QuarterBucket, type Sample } from '../lib/history/types.js';
import {
  Journal, JOURNAL_COLUMNS, JOURNAL_HEADER, journalLine, type JournalRow,
} from '../lib/journal.js';
import {
  FakeClock, FakeCsnet, fixture, json,
} from './helpers/fakeCsnet.js';
import { plusDays, syntheticRows } from './helpers/reportSources.js';

const DAY_MS = 86_400_000;
const at = (iso: string) => Date.parse(iso);
const iso = (time: number) => new Date(time).toISOString();
const enospc = () => Object.assign(new Error('no space left on device (injected)'), { code: 'ENOSPC' });
const csv = (...rows: JournalRow[]) => `${JOURNAL_HEADER}\n${rows.map((row) => `${journalLine(row)}\n`).join('')}`;

/** A made-up row with every column filled, as large as a real one can be. */
function syntheticRow(time: number, unit = 1): JournalRow {
  const wave = Math.sin(time / 3_600_000);
  const value = (base: number) => Math.round((base + wave) * 100) / 100;
  const row: JournalRow = Object.fromEntries(JOURNAL_COLUMNS.map((column) => [column, value(20)]));
  return {
    ...row,
    time: iso(time),
    unit,
    last_contact: iso(time - 9_000),
    acquisition_timestamp: iso(time),
    phase: 'heating',
    compressor: wave > 0,
    defrost: false,
    backup_heater: false,
    dhw_heater: false,
    dhw_boost: false,
    pump_running: true,
    cooling: false,
    dhw_antilegionella: false,
    water_pressure_bar: value(2),
    c1_status: 'heat_thermo_on',
    c2_status: 'heat_thermo_off',
    dhw_status: 'dhw_off',
    electric_power_source: 'estimated',
    heat_power_source: 'calculated',
    electricity_total_kwh: 12345,
    heat_total_kwh: 45678,
    heating_curve: 'C1 gradient eco 5, C2 points eco 5',
    operating_mode: 'heat',
    alarm_text: null,
    data_quality: 'ok',
    schema_version: 2,
  };
}

const sampleAt = (time: number, row: JournalRow = {}): Sample => sampleFromRow({ ...syntheticRow(time), ...row })!;

let scratch = '';
before(async () => {
  scratch = await mkdtemp(join(tmpdir(), 'history-'));
});
after(async () => {
  await rm(scratch, { recursive: true, force: true });
});

describe('retention', () => {
  it('keeps the settings within their limits', () => {
    assert.deepEqual(resolveRetention(), DEFAULT_RETENTION);
    assert.equal(resolveRetention({ journalDays: 3 }).journalDays, 7);
    assert.equal(resolveRetention({ journalDays: '1000' }).journalDays, 400);
    assert.equal(resolveRetention({ quarterDays: 'x', digestDays: null }).quarterDays, 400);
    assert.equal(resolveRetention({ journalMaxBytes: 1 }).journalMaxBytes, 10 * 1024 * 1024);
  });

  it('drops the expired days, then whole days oldest first, never today', () => {
    const file = (day: string, bytes: number, path = day) => ({
      path, day, bytes, keepDays: 10,
    });
    const files = [file('2026-12-23', 50), file('2026-12-20', 10, 'a'), file('2026-12-20', 10, 'b'), file('2026-12-21', 10),
      file('2026-12-01', 10)];
    assert.deepEqual(filesToDelete(files, '2026-12-23', 1000).map((item) => item.path), ['2026-12-01']);
    assert.deepEqual(filesToDelete(files, '2026-12-23', 70).map((item) => item.path), ['2026-12-01', 'a', 'b']);
    assert.deepEqual(filesToDelete(files, '2026-12-23', 0).map((item) => item.path), ['2026-12-01', 'a', 'b', '2026-12-21']);
  });

  it('estimates the size and says when a cap would cut the duration', () => {
    const one = estimateSize(DEFAULT_RETENTION);
    assert.equal(one.journal, 90 * BYTES_PER_UNIT_DAY.journal);
    assert.equal(one.capped, false);
    assert.equal(estimateSize(DEFAULT_RETENTION, 2, 5 * 60_000).journal, one.journal * 0.4);
    assert.equal(estimateSize({ ...DEFAULT_RETENTION, journalDays: 400 }, 2).capped, true);
  });
});

describe('schema', () => {
  const start = at('2026-12-23T10:00:00Z');

  it('reads back what a row holds', () => {
    const sample = sampleAt(start, { alarm_text: '=synthetic', water_pressure_bar: 1.7, electricity_month_kwh: null });
    assert.equal(sample.time, start);
    assert.equal(sample.unit, 1);
    assert.equal(sample.pressure, 1.7);
    assert.equal(sample.alarmText, '=synthetic');
    assert.equal(sample.electricityMonth, null);
    assert.equal(sample.acquiredAt, start);
    assert.equal(sample.dataQuality, 'ok');
    assert.deepEqual(sample.c1?.status, 'heat_thermo_on');
    assert.equal(sampleFromRow({}), null);
  });

  it('gives null for what old rows do not hold, and reads several headers in one text', () => {
    const old = 'time;unit;compressor;water_out;c1_status;c1_temperature;c1_target\n2026-12-23T09:00:00.000Z;1;1;35;;;\n';
    const [first, second] = parseCsv(`${old}${csv(syntheticRow(start))}`);
    assert.equal(first?.waterOut, 35);
    assert.equal(first?.compressorRunning, true);
    assert.equal(first?.pressure, null);
    assert.equal(first?.dataQuality, null);
    assert.equal(first?.c1, null);
    assert.equal(second?.time, start);
  });

  it('leaves out cut, corrupted and ill-fitting lines and unknown columns', () => {
    const header = '\uFEFFtime;unit;outdoor;extra_column';
    const lines = [
      '2026-12-23T09:00:00.000Z;1;4;x', '2026-12-23T09:0', 'garbage', '\u0000\u0000\u0000\u0000', '2026-12-23T09:01:00.000Z;1;4;x;5',
      'not-a-date;1;4;x', '2026-12-23T09:02:00.000Z;one;4;x', '2026-12-23T09:03:00.000Z;1;abc;x',
    ];
    const samples = parseCsv(`${header}\n${lines.join('\n')}\n2026-12-23T09:04:00.000Z;1;1`);
    assert.deepEqual(samples.map((sample) => sample.outdoor), [4, null]);
    assert.deepEqual(parseCsv(''), []);
    assert.deepEqual(parseCsv('2026-12-23T09:00:00.000Z;1;4\n'), [], 'no header, no meaning');
  });

  it('keeps one row per unit and time, the more complete, and filters by unit', () => {
    const rich = syntheticRow(start);
    const poor = { time: iso(start), unit: 1 };
    const text = csv(rich, poor, syntheticRow(start, 2), { ...rich, outdoor: -2 });
    assert.equal(parseCsv(text).length, 2);
    assert.equal(parseCsv(text, 1)[0]?.outdoor, -2);
    assert.equal(parseCsv(text, 2).length, 1);
  });

  it('drops the markers of absent probes', () => {
    const sample = sampleAt(start, {
      dhw_temperature_top: 255, dhw_temperature_bottom: -67, outdoor: -127, water_in: -20,
    });
    assert.deepEqual([sample.dhwTop, sample.dhwBottom, sample.outdoor, sample.waterIn], [null, null, null, -20]);
  });
});

describe('quarters', () => {
  const start = at('2026-12-23T10:00:00Z');

  it('gives the spread and fractions of the readings it has', () => {
    const [bucket] = buildQuarters([
      sampleAt(start, { water_pressure_bar: 1.5, compressor: true, dhw_status: 'dhw_on' }),
      sampleAt(start + 60_000, { water_pressure_bar: 2.1, compressor: false, defrost: null }),
      sampleAt(start + 120_000, { water_pressure_bar: null, compressor: null }),
    ], 1);
    assert.equal(bucket?.n, 3);
    assert.deepEqual(bucket?.metrics.pressure, [1.5, 1.8, 2.1]);
    assert.equal(bucket?.compressorOn, 0.5);
    assert.equal(bucket?.defrost, 0);
    assert.equal(bucket?.dhw, 0.333);
  });

  it('leaves holes as holes and never carries a value forward', () => {
    const buckets = buildQuarters([
      sampleAt(start, { water_pressure_bar: 1.5 }),
      sampleAt(start + 3 * QUARTER_MS, { water_pressure_bar: null, outdoor: null }),
    ], 1);
    assert.deepEqual(buckets.map((bucket) => bucket.time), [start, start + 3 * QUARTER_MS]);
    assert.equal(buckets[1]?.metrics.pressure, undefined);
    assert.equal(buckets[1]?.metrics.outdoor, undefined);
  });

  it('does not count stale, silent, repeated or out of order readings', () => {
    const buckets = buildQuarters([
      sampleAt(start),
      sampleAt(start + 60_000, { data_quality: 'carried_over' }),
      sampleAt(start + 120_000, { data_quality: 'silent' }),
      sampleAt(start + 180_000, { data_quality: null, last_contact: iso(start - 40 * 60_000) }),
      sampleAt(start + 240_000, { acquisition_timestamp: iso(start) }),
    ], 1);
    assert.equal(buckets[0]?.n, 1);
    const first = addSample(null, sampleAt(start));
    assert.equal(addSample(first.state, sampleAt(start)).state, first.state);
    assert.equal(addSample(first.state, sampleAt(start - 60_000)).state, first.state);
  });

  it('gives the same buckets one sample at a time, over a restart too', () => {
    const samples = Array.from({ length: 70 }, (_, i) => sampleAt(start + i * 60_000));
    const closed: QuarterBucket[] = [];
    let state = null;
    for (const sample of samples) {
      const next = addSample(storedQuarterState(JSON.parse(JSON.stringify(state))), sample);
      if (next.closed) closed.push(next.closed);
      state = next.state;
    }
    assert.deepEqual(closed, buildQuarters(samples, 1).slice(0, -1));
    assert.equal(storedQuarterState({ unit: 1 }), null);
  });

  it('counts 25 and 23 hour days when Europe/Paris changes time', async () => {
    for (const [day, hours] of [['2026-10-25', 25], ['2026-03-29', 23]] as const) {
      const journal = new Journal(join(scratch, `dst-${day}`));
      const rows: JournalRow[] = [];
      for (let time = at(`${day}T00:00:00Z`) - DAY_MS / 2; time < at(`${day}T00:00:00Z`) + 1.5 * DAY_MS; time += 60_000) {
        const parts = dateParts(new Date(time), 'Europe/Paris');
        const local = `${parts.year}-${String(parts.month).padStart(2, '0')}-${String(parts.day).padStart(2, '0')}`;
        if (local === day) rows.push(syntheticRow(time));
      }
      await writeDay(journal, join(scratch, `dst-${day}`), day, rows);
      const samples = parseCsv((await journal.read(day))!, 1);
      assert.equal(samples.length, hours * 60);
      const buckets = buildQuarters(samples, 1);
      assert.equal(buckets.length, hours * 4);
      assert.ok(buckets.every((bucket) => bucket.n === 15));
    }
  });
});

/** A day's file written at once (appending 1500 rows one by one is slow for nothing). */
async function writeDay(journal: Journal, folder: string, day: string, rows: JournalRow[]): Promise<void> {
  await journal.append(day, rows[0]!);
  await writeFile(join(folder, `${day}.csv`), csv(...rows));
}

const bucketAt = (time: number, n = 15): QuarterBucket => ({
  time, n, metrics: { pressure: [1.5, 1.6, 1.7] }, compressorOn: 0.5, defrost: 0, dhw: null,
});

describe('history store', () => {
  const start = at('2026-12-23T10:00:00Z');

  it('records two units apart and resumes the quarter in progress after a restart', async () => {
    const folder = join(scratch, 'record');
    const first = new HistoryStore(folder);
    for (let i = 0; i < 20; i++) {
      await first.record(sampleAt(start + i * 60_000, { unit: 1 }));
      await first.record(sampleAt(start + i * 60_000, { unit: 2, water_pressure_bar: 3 }));
    }
    assert.deepEqual((await first.readQuarters(1, 0, Infinity)).map((bucket) => bucket.n), [15]);
    await first.flush();
    const second = new HistoryStore(folder);
    for (let i = 20; i <= 30; i++) await second.record(sampleAt(start + i * 60_000, { unit: 1 }));
    assert.deepEqual((await second.readQuarters(1, 0, Infinity)).map((bucket) => bucket.n), [15, 15]);
    assert.deepEqual(await second.units(), [1, 2]);
    assert.deepEqual((await second.readQuarters(2, 0, Infinity)).map((bucket) => bucket.n), [15, 5]);
    assert.equal((await second.readQuarters(2, start, start + 1))[0]?.metrics.pressure?.[1], 3);
  });

  it('keeps the fuller of two buckets of a quarter', async () => {
    const store = new HistoryStore(join(scratch, 'merge'));
    await store.saveQuarters(1, [bucketAt(start, 10)]);
    await store.saveQuarters(1, [bucketAt(start, 4)]);
    assert.equal((await store.readQuarters(1, 0, Infinity))[0]?.n, 10);
    await store.saveQuarters(1, [bucketAt(start, 15), bucketAt(start)]);
    assert.deepEqual((await store.readQuarters(1, 0, Infinity)).map((bucket) => bucket.n), [15]);
  });

  it('skips corrupted files and writes over them', async () => {
    const folder = join(scratch, 'corrupt');
    const store = new HistoryStore(folder);
    await store.saveQuarters(1, [bucketAt(start - DAY_MS), bucketAt(start)]);
    await store.saveDigest(1, '2026-12-23', { starts: 3 });
    await writeFile(join(folder, 'u1', 'q-2026-12-23.json'), '{"version":1,"buck');
    await writeFile(join(folder, 'u1', 'd-2026-12-23.json'), '\u0000\u0000');
    await writeFile(join(folder, 'u1', 'pending.json'), 'nonsense');
    assert.deepEqual((await store.readQuarters(1, 0, Infinity)).map((bucket) => bucket.time), [start - DAY_MS]);
    assert.equal(await store.readDigest(1, '2026-12-23'), null);
    await store.record(sampleAt(start));
    await store.record(sampleAt(start + QUARTER_MS));
    assert.equal((await store.readQuarters(1, start, Infinity)).length, 1);
    await writeFile(join(folder, 'u1', 'q-2026-12-22.json'), '{"buckets":[null,{"time":"x"}]}');
    assert.equal((await store.readQuarters(1, 0, start)).length, 0);
  });

  it('keeps digests as given and refuses a name that is not a day or a unit', async () => {
    const store = new HistoryStore(join(scratch, 'digest'));
    assert.equal(await store.saveDigest(1, '2026-12-23', { a: [1, null] }), true);
    assert.deepEqual(await store.readDigest(1, '2026-12-23'), { a: [1, null] });
    assert.deepEqual(await store.digestDays(1), ['2026-12-23']);
    assert.equal(await store.saveDigest(1, '../../x', {}), false);
    assert.equal(await store.saveDigest(-1, '2026-12-23', {}), false);
    assert.equal(await store.saveDigest(1, '2026-12-24', undefined), false);
    assert.equal(await store.readDigest(1, '2026-12-24'), null);
  });

  it('does not throw on a full disk, keeps the old file and writes the bucket later', async () => {
    const folder = join(scratch, 'full');
    let full = false;
    const errors: string[] = [];
    const store = new HistoryStore(folder, {
      error: (message) => errors.push(message),
      fs: {
        writeFile: async (file, data, options) => {
          if (full) throw enospc();
          return writeFile(file, data, options);
        },
      },
    });
    await store.saveQuarters(1, [bucketAt(start - QUARTER_MS)]);
    const kept = await readFile(join(folder, 'u1', 'q-2026-12-23.json'), 'utf8');
    full = true;
    await store.record(sampleAt(start));
    await store.record(sampleAt(start + QUARTER_MS));
    await store.flush();
    assert.equal(await store.saveDigest(1, '2026-12-23', {}), false);
    assert.equal(await store.saveQuarters(1, [bucketAt(start)]), false);
    assert.ok(errors.length >= 3);
    assert.equal(await readFile(join(folder, 'u1', 'q-2026-12-23.json'), 'utf8'), kept);
    assert.deepEqual(await readdir(join(folder, 'u1')), ['q-2026-12-23.json']);
    full = false;
    await store.record(sampleAt(start + 2 * QUARTER_MS));
    assert.equal((await store.readQuarters(1, 0, Infinity)).length, 3);
  });

  it('leaves the previous file when the rename fails', async () => {
    const folder = join(scratch, 'rename');
    let broken = false;
    const store = new HistoryStore(folder, {
      fs: {
        rename: async (from, to) => {
          if (broken) throw enospc();
          return rename(from, to);
        },
      },
    });
    await store.saveDigest(1, '2026-12-23', 1);
    broken = true;
    assert.equal(await store.saveDigest(1, '2026-12-23', 2), false);
    assert.equal(await store.readDigest(1, '2026-12-23'), 1);
    assert.deepEqual(await readdir(join(folder, 'u1')), ['d-2026-12-23.json']);
  });

  it('keeps 400 days, purges the older and then the oldest over the cap, and can be emptied', async () => {
    const folder = join(scratch, 'long');
    const store = new HistoryStore(folder);
    const end = at('2026-12-23T00:00:00Z');
    for (let ago = 409; ago >= 0; ago--) {
      const day = end - ago * DAY_MS;
      await store.saveQuarters(1, Array.from({ length: 96 }, (_, i) => bucketAt(day + i * QUARTER_MS)));
      await store.saveDigest(1, daysBefore('2026-12-23', ago), { synthetic: ago });
    }
    await writeFile(join(folder, 'u1', 'q-2026-12-23.json.tmp'), 'left over');
    await store.purge('2026-12-23');
    assert.equal((await store.digestDays(1)).length, 400);
    let days = 0;
    for await (const day of store.eachQuarterDay(1, 0, Infinity)) {
      assert.equal(day.length, 96);
      days++;
    }
    assert.equal(days, 400);
    assert.equal((await store.readQuarters(1, end - 30 * DAY_MS, end)).length, 30 * 96);
    const usage = await store.usage();
    assert.equal(usage.files, 800);
    assert.equal(usage.total, usage.quarters + usage.digests);
    assert.ok(!(await readdir(join(folder, 'u1'))).some((name) => name.endsWith('.tmp')));

    store.configure({ ...DEFAULT_RETENTION, historyMaxBytes: Math.round(usage.total / 4) });
    await store.purge('2026-12-23');
    assert.ok((await store.usage()).total <= usage.total / 4);
    const left = await store.digestDays(1);
    assert.equal(left.at(-1), '2026-12-23');
    assert.ok(left.length > 90 && left.length < 110);

    await store.clear();
    assert.deepEqual(await store.units(), []);
    assert.deepEqual(await store.usage(), {
      quarters: 0, digests: 0, total: 0, files: 0,
    });
  });

  it('forgets what was in memory when emptied', async () => {
    const store = new HistoryStore(join(scratch, 'forget'));
    await store.record(sampleAt(start));
    await store.clear();
    await store.flush();
    assert.deepEqual(await store.units(), []);
  });

  it('rebuilds from the journal without counting twice', async () => {
    const folder = join(scratch, 'import');
    const journal = new Journal(join(folder, 'journal'));
    await writeDay(journal, join(folder, 'journal'), '2026-12-22', [0, 1, 2].map((i) => syntheticRow(start - DAY_MS + i * 60_000)));
    await writeDay(journal, join(folder, 'journal'), '2026-12-23', [syntheticRow(start), syntheticRow(start, 2)]);
    const store = new HistoryStore(join(folder, 'history'));
    assert.equal(await store.importJournal(journal), 2);
    assert.equal(await store.importJournal(journal), 2);
    assert.deepEqual((await store.readQuarters(1, 0, Infinity)).map((bucket) => bucket.n), [3, 1]);
    assert.deepEqual(await store.units(), [1, 2]);
  });
});

describe('measured size', () => {
  it('stays within the figures of the estimate, for a day, 90 days and 400 days', async (t) => {
    const folder = join(scratch, 'size');
    const start = at('2026-12-23T00:00:00Z');
    const rows = Array.from({ length: 1440 }, (_, i) => syntheticRow(start + i * 60_000));
    const journalBytes = Buffer.byteLength(csv(...rows));
    const store = new HistoryStore(folder);
    await store.saveQuarters(1, buildQuarters(parseCsv(csv(...rows)), 1));
    const quarterBytes = (await store.usage()).quarters;
    const mb = (bytes: number) => `${(bytes / 1024 / 1024).toFixed(1)} MB`;
    t.diagnostic(`journal: ${journalBytes} B a day, ${mb(90 * journalBytes)} for 90 days, ${mb(400 * journalBytes)} for 400`);
    t.diagnostic(`quarters: ${quarterBytes} B a day, ${mb(90 * quarterBytes)} for 90 days, ${mb(400 * quarterBytes)} for 400`);
    assert.ok(journalBytes <= BYTES_PER_UNIT_DAY.journal && journalBytes > BYTES_PER_UNIT_DAY.journal / 2);
    assert.ok(quarterBytes <= BYTES_PER_UNIT_DAY.quarters && quarterBytes > BYTES_PER_UNIT_DAY.quarters / 2);
  });

  it('stays within the figure of a daily summary, over the seasons', (t) => {
    let previous: Sample[] = [];
    let total = 0;
    const days = 24;
    for (let i = 0; i < days; i += 1) {
      const day = plusDays('2030-01-01', i * 15);
      const samples = parseCsv(`${JOURNAL_HEADER}\n${syntheticRows(day, { from: '2030-01-01' }).map(journalLine).join('\n')}\n`);
      total += JSON.stringify(digestDay(samples, { day, context: previous.slice(-200) })).length;
      previous = samples;
    }
    const bytes = Math.round(total / days);
    t.diagnostic(`digests: ${bytes} B a day, ${((400 * bytes) / 1024 / 1024).toFixed(1)} MB for 400 days`);
    assert.ok(bytes <= BYTES_PER_UNIT_DAY.digest && bytes > BYTES_PER_UNIT_DAY.digest / 2);
  });
});

describe('snapshot', () => {
  it('says when the units list was read', async () => {
    const server = new FakeCsnet();
    const clock = new FakeClock();
    server.authed('GET /data/elements', () => json(fixture('ha-yutaki-s/elements.json')));
    server.authed('GET /data/installationdevices', () => json(fixture('ha-yutaki-s/installation_devices.json')));
    const client = new CsnetClient({
      username: server.username, password: server.password, baseUrl: 'https://csnet.test', fetch: server.fetch, now: clock.now, sleep: clock.sleep,
    });
    const timers: Timers<number> = {
      setTimeout: () => 0, clearTimeout: () => undefined, setInterval: () => 0, clearInterval: () => undefined,
    };
    const service = new CsnetService(client, timers, clock.now);
    const first = await service.refresh();
    assert.equal(first?.devicesAt, first?.at);
    server.routes.set('GET /data/installationdevices', () => ({ status: 500, body: '' }));
    clock.time += 60_000;
    const second = await service.refresh();
    assert.equal(second?.devicesAt, first?.devicesAt);
    assert.ok(second!.devicesAt! < second!.at);
    clock.time += DEVICES_STALE_MS;
    assert.equal((await service.refresh())?.devicesAt, null);
  });
});
