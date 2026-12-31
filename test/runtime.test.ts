/*
 * Daily upkeep, notices that do not repeat, references after an intervention, and the
 * figures of days and periods.
 */
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it, type TestContext } from 'node:test';

import { compareCells } from '../lib/analytics/comparison.js';
import { analyseRuns, summariseRuns } from '../lib/analytics/compressor.js';
import { digestDay, mergeDigests, summarise } from '../lib/analytics/digest.js';
import { buildSeries } from '../lib/analytics/phases.js';
import * as health from '../lib/health.js';
import { HistoryStore } from '../lib/history/store.js';
import type { Sample } from '../lib/history/types.js';
import { Journal } from '../lib/journal.js';
import { MaintenanceData, DATA_KEYS, type Notice } from '../lib/maintenance/data.js';
import { Maintenance } from '../lib/maintenance/maintenance.js';
import { referenceRestarts, type Intervention } from '../lib/monitoring/interventions.js';
import { limitsOf, parseDigest } from '../lib/report/collect.js';
import type { ReportSources } from '../lib/report/request.js';
import { METRIC_UNITS } from '../lib/units.js';
import {
  plusDays, syntheticRows, TIME_ZONE, UNIT,
} from './helpers/reportSources.js';

const MIN = 60_000;
const HOUR = 60 * MIN;
const NOW = Date.UTC(2030, 0, 10, 8);

const memory = () => {
  const values = new Map<string, unknown>();
  const writes: string[] = [];
  return {
    values,
    writes,
    get: (key: string) => values.get(key),
    set: (key: string, value: unknown) => {
      writes.push(key);
      values.set(key, JSON.parse(JSON.stringify(value)));
    },
    unset: (key: string) => values.delete(key),
  };
};

const reading = (time: number, patch: Partial<health.HealthSample> = {}): health.HealthSample => ({
  time,
  lastContact: time,
  pressure: 1.8,
  flow: 20,
  pumpRunning: true,
  compressorRunning: false,
  defrosting: false,
  cooling: false,
  waterOut: 30,
  waterIn: 28,
  waterTarget: 35,
  maxGapMs: 95_000,
  ...patch,
});

/** A device's polls, one a minute: the notices, all marked as delivered. */
function device() {
  const settings = memory();
  let time = NOW;
  const data = new MaintenanceData(settings, () => time);
  let state = health.emptyHealthState();
  const told: string[] = [];
  const poll = (minute: number, patch: Partial<health.HealthSample> = {}, code: number | null = 0) => {
    time = NOW + minute * MIN;
    const result = health.checkHealth(state, reading(time, patch), health.DEFAULT_HEALTH_SETTINGS);
    state = result.state;
    const notices: Notice[] = data.healthPoll(UNIT, time, result, { alarm: { code, description: null } });
    for (const notice of notices) {
      told.push(`${notice.kind} ${notice.event.code}`);
      if (notice.kind !== 'resolved') data.notified(notice.event.id);
    }
    return result;
  };
  return {
    data, settings, poll, told,
  };
}

describe('notices', () => {
  it('tells a flapping alarm once, and its end once it lasts', () => {
    const { poll, told } = device();
    for (let minute = 0; minute < 60; minute += 1) poll(minute, {}, Math.floor(minute / 2) % 2 ? 0 : 42);
    assert.deepEqual(told, ['opened alarm:42']);
    for (let minute = 60; minute < 90; minute += 1) poll(minute);
    assert.deepEqual(told, ['opened alarm:42', 'resolved alarm:42']);
  });

  it('tells a pressure hovering at the limit once', () => {
    const { poll, told } = device();
    for (let minute = 0; minute < 180; minute += 1) poll(minute, { pressure: minute % 8 < 2 ? 0.98 : 1.08 });
    assert.deepEqual(told, ['opened pressure_low']);
  });

  it('tells again what came back after its end was told, and stays', () => {
    const { poll, told } = device();
    let minute = 0;
    const run = (length: number, pressure: number) => {
      for (const end = minute + length; minute < end; minute += 1) poll(minute, { pressure });
    };
    run(10, 0.95);
    run(40, 1.2);
    run(30, 0.95);
    assert.deepEqual(told, ['opened pressure_low', 'resolved pressure_low']);
    run(60, 0.95);
    assert.deepEqual(told, ['opened pressure_low', 'resolved pressure_low', 'opened pressure_low']);
    run(40, 1.2);
    assert.equal(told[3], 'resolved pressure_low');
    assert.equal(told.length, 4);
  });

  it('tells the end of what a long outage made inconclusive', () => {
    const { poll, told, data } = device();
    for (let minute = 0; minute < 10; minute += 1) poll(minute, { flow: 0 });
    assert.deepEqual(told, ['opened circulation']);
    for (let minute = 480; minute < 520; minute += 1) poll(minute);
    assert.deepEqual(told, ['opened circulation', 'resolved circulation']);
    assert.equal(data.eventsOf(UNIT).find((event) => event.code === 'circulation')?.state, 'RESOLVED');
  });

  it('keeps one episode of an alarm over days without data', () => {
    const { poll, data } = device();
    poll(0, {}, 26);
    for (let minute = 1; minute <= 2 * 1440; minute += 5) poll(minute, { dataQuality: 'carried_over' }, 26);
    const [alarm] = data.eventsOf(UNIT).filter((event) => event.code === 'alarm:26');
    assert.deepEqual([alarm?.state, alarm?.episodes.length], ['INCONCLUSIVE', 1]);
  });

  it('writes the event log only when it changes', () => {
    const { poll, settings } = device();
    for (let minute = 0; minute < 1440; minute += 1) poll(minute);
    assert.equal(settings.writes.filter((key) => key === DATA_KEYS.events).length, 0);
    assert.ok(settings.writes.filter((key) => key === DATA_KEYS.lastData).length <= 25);
  });
});

describe('interventions', () => {
  const done = (type: Intervention['type'], time: number): Intervention => ({
    id: type, unit: UNIT, type, time, description: null, oldValue: null, newValue: null, comment: null, events: [], createdAt: time,
  });

  it('starts the references they concern over', () => {
    const list = [done('refill', NOW - HOUR), done('water_law_change', NOW - 2 * HOUR), done('other', NOW), done('bleed', NOW + HOUR)];
    const restarts = referenceRestarts(list, NOW, () => '2030-01-10');
    assert.deepEqual([restarts.pressure?.time, restarts.cop?.time, restarts.flow], [NOW - HOUR, NOW - 2 * HOUR, undefined]);
  });

  it('ends a fall judged against the pressure from before, without saying it recovered', () => {
    let state = health.emptyHealthState();
    let restarts = {};
    const poll = (minute: number, pressure: number) => {
      const result = health.checkHealth(state, reading(NOW + minute * MIN, { pressure, restarts }), health.DEFAULT_HEALTH_SETTINGS);
      state = result.state;
      return result;
    };
    for (let minute = 0; minute < 90; minute += 1) poll(minute, 2.3);
    for (let minute = 90; minute < 110; minute += 1) poll(minute, 1.6);
    assert.ok(state.active.pressure_drop);
    restarts = { pressure: { time: NOW + 110 * MIN, day: '2030-01-10' } };
    const after = poll(110, 1.6);
    assert.equal(state.active.pressure_drop, undefined);
    assert.deepEqual(after.resolved.map((issue) => [issue.check, issue.resolution]), [['pressure_drop', 'manual']]);
    for (let minute = 111; minute < 200; minute += 1) poll(minute, 1.6);
    assert.equal(state.active.pressure_drop, undefined);
  });

  it('judges a trend on the days after them only', () => {
    const history = Array.from({ length: 10 }, (_, i) => ({
      day: plusDays('2030-01-01', i),
      pressureLow: 2 - i * 0.05,
      pressureWater: null,
      flows: [],
      outdoor: null,
      compressorMinutes: 0,
      starts: 0,
      defrosts: 0,
      defrostMinutes: 0,
      backupMinutes: 0,
      heatingHeat: null,
      heatingElectricity: null,
    }));
    const raised = (day?: string) => health.checkHealth(health.emptyHealthState(), reading(NOW, {
      history, today: '2030-01-11', ...(day ? { restarts: { pressure: { time: NOW - HOUR, day } } } : {}),
    }), health.DEFAULT_HEALTH_SETTINGS).raised.map((issue) => issue.check);
    assert.deepEqual(raised(), ['pressure_trend']);
    assert.deepEqual(raised('2030-01-08'), []);
  });

  it('reads the short cycle limits of the device', () => {
    const settings = health.healthSettings({ health_cycles_starts: 6, health_cycles_minutes: 7, health_cycles_days: 5 });
    assert.deepEqual([settings.shortRunStarts, settings.shortRunMinutes, settings.shortRunDays], [6, 7, 5]);
    assert.deepEqual([health.healthSettings({}).shortRunStarts, health.healthSettings({}).shortRunDays], [4, 3]);
  });
});

const sample = (time: number, patch: Partial<Sample> = {}): Sample => ({
  time,
  unit: 1,
  lastContact: time,
  dataQuality: 'ok',
  compressorRunning: false,
  compressorHz: 0,
  waterOut: 32,
  waterIn: 30,
  waterTarget: 35,
  flow: 20,
  pumpSpeed: 70,
  pumpRunning: true,
  pressure: 1.8,
  outdoor: 4,
  defrost: false,
  cooling: false,
  c1: { status: 'heat_thermo_on', temperature: 19, target: 20 },
  c2: null,
  dhw: null,
  alarmCode: 0,
  ...patch,
} as Sample);

describe('figures', () => {
  const run = (from: number, length: number, patch: (minute: number) => Partial<Sample> = () => ({})) => (
    Array.from({ length }, (_, minute) => {
      const on = Math.floor(minute / 6) % 2 === 1;
      return sample(from + minute * MIN, { compressorRunning: on, compressorHz: on ? 45 : 0, ...patch(minute) });
    }));

  it('counts no heating time with every circuit off', () => {
    const off = run(NOW, 180, () => ({
      compressorRunning: false, compressorHz: 0, c1: { status: 'off', temperature: 24, target: 20 },
    }));
    const summary = summariseRuns(analyseRuns(buildSeries(off), 'heating').aggregate);
    assert.deepEqual([summary.observableHours, summary.startsPerObservableHour], [0, null]);
  });

  it('counts once a stretch of short cycles over midnight', () => {
    const midnight = Date.UTC(2030, 0, 2);
    const all = run(midnight - 2 * HOUR, 240);
    const first = all.slice(0, 120);
    const merged = mergeDigests([
      digestDay(first, { day: '2030-01-01' }),
      digestDay(all.slice(120), { day: '2030-01-02', context: first }),
    ])!;
    const whole = digestDay(all, { day: '2030-01-01' });
    assert.equal(merged.shortCycling.length, 1);
    const figures = ({ start, end, starts }: { start: number; end: number; starts: number }) => [start, end, starts];
    assert.deepEqual(figures(merged.shortCycling[0]!), figures(whole.shortCycling[0]!));
  });

  it('compares the whole days of two periods', () => {
    // runs long enough for the heating to be established
    const day = (at: number, outdoor: number) => digestDay(Array.from({ length: 600 }, (_, minute) => {
      const on = Math.floor(minute / 30) % 2 === 1;
      return sample(at + minute * MIN, { compressorRunning: on, compressorHz: on ? 45 : 0, outdoor });
    }), { day: '2030-01-01' }).cells;
    const metrics = (a: number, b: number) => Object.fromEntries(compareCells(day(NOW, a), day(NOW, b))
      .metrics.map((item) => [item.metric, item]));
    const near = metrics(4, 4);
    for (const name of ['flowMedian', 'waterOut', 'waterIn', 'roomTemperature', 'outdoor', 'startsPerHour', 'medianRunMinutes',
      'medianStopMinutes', 'dutyPercent'] as const) assert.notEqual(near[name]!.before, null, name);
    // no counters: not known
    assert.equal(near.cop!.before, null);
    const apart = metrics(-5, 12);
    assert.deepEqual([apart.medianRunMinutes!.before, apart.outdoor!.difference], [null, 17]);
    assert.ok(summarise(digestDay(run(NOW, 60), { day: '2030-01-01' })));
  });
});

describe('daily upkeep', () => {
  async function setup(context: TestContext, journalOn = true) {
    const folder = await mkdtemp(join(tmpdir(), 'csnet-upkeep-'));
    context.after(() => rm(folder, { recursive: true, force: true }));
    const settings = memory();
    settings.values.set('journal', journalOn);
    const clock = { now: 0 };
    const journal = new Journal(join(folder, 'journal'));
    const history = new HistoryStore(join(folder, 'history'));
    const maintenance = new Maintenance({
      host: {
        settings,
        units: () => [],
        t: (key) => key,
        language: () => 'en',
        timeZone: () => TIME_ZONE,
        appVersion: () => '1',
        displayUnits: () => METRIC_UNITS,
        now: () => clock.now,
        pollIntervalMs: () => MIN,
        error: (message, err) => assert.fail(`${message} ${String(err)}`),
      },
      journal,
      history,
      createReports: () => ({ cancel: () => {} }) as never,
    });
    const record = async (day: string) => {
      const rows = syntheticRows(day, { from: '2030-01-01' }).filter((_, i) => i % 2 === 0);
      for (const row of rows) {
        clock.now = Date.parse(String(row.time));
        await maintenance.record(row);
      }
    };
    return {
      maintenance, settings, clock, journal, history, record,
    };
  }

  it('sums each day up as it ends, and keeps it after the journal is purged, without any report', async (context) => {
    const {
      maintenance, settings, clock, journal, history, record,
    } = await setup(context);
    settings.values.set('retention_journal_days', 7);
    await maintenance.applyRetention();
    for (let i = 0; i < 10; i += 1) await record(plusDays('2030-01-01', i));
    assert.equal((await journal.days()).includes('2030-01-01'), false);
    assert.equal((await history.digestDays(UNIT))[0], '2030-01-01');
    assert.equal((await history.digestDays(UNIT)).length, 9);
    // as the report reads it
    const sources = { unitProfile: maintenance.data.profileOf(UNIT) } as ReportSources;
    const digest = parseDigest(JSON.stringify(await history.readDigest(UNIT, '2030-01-01')), UNIT, '2030-01-01', limitsOf(sources));
    assert.ok(digest && digest.compressor.all.starts > 0 && digest.energy[0]?.csnet);

    // a restart catches up with the days not summed up, before the retention drops them
    clock.now += 86_400_000;
    await maintenance.applyRetention();
    assert.equal((await history.digestDays(UNIT)).length, 10);
    await maintenance.clearData();
    assert.equal(settings.values.has('digested_through'), false);
    assert.deepEqual(await history.units(), []);
  });

  it('drops what is too old with the journal off too', async (context) => {
    const {
      maintenance, settings, clock, journal, record,
    } = await setup(context);
    settings.values.set('retention_journal_days', 7);
    await maintenance.applyRetention();
    await record('2030-01-01');
    settings.values.set('journal', false);
    clock.now += 20 * 86_400_000;
    await maintenance.record({});
    assert.deepEqual(await journal.days(), []);
  });
});
