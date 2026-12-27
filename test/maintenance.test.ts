import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it, type TestContext } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';

import api from '../api.js';
import { DEFAULT_MAX_GAP_MS } from '../lib/cycles.js';
import * as health from '../lib/health.js';
import { HistoryStore } from '../lib/history/store.js';
import { Journal, type JournalRow } from '../lib/journal.js';
import { DATA_KEYS, MaintenanceData } from '../lib/maintenance/data.js';
import { addDays, dayStart, localDay } from '../lib/maintenance/days.js';
import { Maintenance, type MaintenanceHost } from '../lib/maintenance/maintenance.js';
import { eventTitle, issueTexts } from '../lib/maintenance/texts.js';
import { referenceById } from '../lib/manufacturer/references.js';
import { DATA_LOSS_MS } from '../lib/monitoring/events.js';
import type { ReportRequest, ReportService, ReportSources } from '../lib/report/request.js';
import { createReportService } from '../lib/report/service.js';
import { COP_TREND, FLOW_TREND, PRESSURE_TREND } from '../lib/trends.js';
import { rawAlarmCode, tankProbe } from '../lib/unit.js';
import { METRIC_UNITS } from '../lib/units.js';

const MINUTE = 60_000;
const NOW = Date.parse('2026-01-15T12:00:00Z');
const UNIT = 7;

const t = (key: string, values: Record<string, string | number> = {}) => [key, ...Object.values(values)].join(' ');

function memory() {
  const values = new Map<string, unknown>();
  return {
    values,
    get: (key: string) => values.get(key),
    set: (key: string, value: unknown) => values.set(key, JSON.parse(JSON.stringify(value))),
    unset: (key: string) => values.delete(key),
  };
}

async function setup(context: TestContext, reports?: (factory: (unit: number) => ReportSources) => ReportService) {
  const folder = await mkdtemp(join(tmpdir(), 'csnet-maintenance-'));
  context.after(() => rm(folder, { recursive: true, force: true }));
  const settings = memory();
  const clock = { now: NOW };
  const host: MaintenanceHost = {
    settings,
    units: () => [{
      id: UNIT, name: 'Heat pump', unitModel: 1, ouCapacityCode: 40,
    }],
    t,
    language: () => 'en',
    timeZone: () => 'Europe/Paris',
    appVersion: () => '1.0.0',
    displayUnits: () => METRIC_UNITS,
    now: () => clock.now,
    pollIntervalMs: () => MINUTE,
    error: (message, err) => assert.fail(`${message} ${err as string}`),
  };
  const journal = new Journal(join(folder, 'journal'));
  const history = new HistoryStore(join(folder, 'history'));
  const started: ReportRequest[] = [];
  const cancelled: string[] = [];
  let sourcesFor: ((unit: number) => ReportSources) | null = null;
  const maintenance = new Maintenance({
    host,
    journal,
    history,
    createReports: (factory) => {
      if (reports) return reports(factory);
      sourcesFor = factory;
      return {
        start: (request: ReportRequest) => {
          started.push(request);
          return { job: `job-${started.length}` };
        },
        cancel: (job: string) => cancelled.push(job),
      } as unknown as ReportService;
    },
  });
  return {
    maintenance, settings, clock, journal, history, started, cancelled, sources: () => sourcesFor!(UNIT),
  };
}

const row = (time: number, pressure = 1.6): JournalRow => ({
  time: new Date(time).toISOString(), unit: UNIT, water_pressure_bar: pressure, schema_version: 2,
});

const reading = (time: number, patch: Partial<health.HealthSample> = {}): health.HealthSample => ({
  time,
  lastContact: time,
  pressure: 0.6,
  flow: 20,
  pumpRunning: true,
  compressorRunning: true,
  defrosting: false,
  cooling: false,
  waterOut: 35,
  waterIn: 30,
  waterTarget: 35,
  ...patch,
});

/** Readings a minute through the checks and into the log. */
function watch(data: MaintenanceData, minutes: number[], patch: Partial<health.HealthSample> = {}, alarm: number | null = 0) {
  let state = health.emptyHealthState();
  return minutes.flatMap((minute) => {
    const time = NOW + minute * MINUTE;
    const result = health.checkHealth(state, reading(time, patch), health.DEFAULT_HEALTH_SETTINGS);
    state = result.state;
    return data.healthPoll(UNIT, time, result, { alarm: { code: alarm, description: null } });
  });
}

describe('local days', () => {
  it('start at local midnight, on both sides of a clock change', () => {
    assert.equal(dayStart('2026-01-15', 'Europe/Paris'), Date.parse('2026-01-14T23:00:00Z'));
    assert.equal(dayStart('2026-03-29', 'Europe/Paris'), Date.parse('2026-03-28T23:00:00Z'));
    assert.equal(dayStart('2026-03-30', 'Europe/Paris'), Date.parse('2026-03-29T22:00:00Z'));
    assert.equal(localDay(Date.parse('2026-01-14T23:30:00Z'), 'Europe/Paris'), '2026-01-15');
    assert.equal(addDays('2026-12-31', 1), '2027-01-01');
  });
});

describe('the application\'s references', () => {
  it('give the value each rule runs on', () => {
    const settings = health.DEFAULT_HEALTH_SETTINGS;
    const used: Record<health.HealthCheck, number> = {
      unit_silent: health.SILENT_AFTER_MS / MINUTE,
      pressure_low: settings.pressureMin,
      pressure_drop: settings.pressureDrop,
      pressure_high: settings.pressureMax,
      circulation: settings.flowMin,
      no_heat: health.NO_HEAT_DELTA,
      slow_heating: health.SLOW_HEATING_GAP,
      dhw_cold: health.DHW_COLD_GAP,
      short_cycling: settings.startsPerHour,
      discharge_high: settings.dischargeMax,
      refrigerant: health.REFRIGERANT.dischargeGap,
      defrost_long: health.DEFROST_LONG_MS / MINUTE,
      defrost_frequent: health.DEFROSTS_PER_WINDOW,
      backup_heater: settings.backupOutdoorMin,
      pressure_trend: PRESSURE_TREND.slope,
      flow_trend: FLOW_TREND.drop * 100,
      cop_trend: COP_TREND.drop * 100,
    };
    for (const check of health.HEALTH_CHECKS) {
      assert.equal(referenceById(health.RULE_REFERENCES[check])?.value, used[check], check);
    }
    assert.equal(referenceById('app.unit_silent.loss')?.value, health.SILENT_LOSS_MS / MINUTE);
    assert.equal(referenceById('app.pressure_fall.drop')?.value, health.PRESSURE_FALL);
    assert.equal(referenceById('app.pressure_high.signal')?.value, health.PRESSURE_SIGNAL_BAR);
    assert.equal(referenceById('app.short_cycling.repeated_starts')?.value, health.SHORT_CYCLES.startsPerHour);
    assert.equal(referenceById('app.reading_gap')?.value, DEFAULT_MAX_GAP_MS / 1000);
  });
});

describe('raw readings', () => {
  it('keeps the code of a lost cloud, after any alarm of the unit', () => {
    assert.equal(rawAlarmCode({ id: 1, alarmCode: -1, heatingStatus: {} }), -1);
    assert.equal(rawAlarmCode({ id: 1, alarmCode: -1, heatingStatus: { alarmNumber: 70 } }), 70);
    assert.equal(rawAlarmCode({ id: 1, alarmCode: 0, heatingStatus: {} }), 0);
    assert.equal(rawAlarmCode({ id: 1, heatingStatus: {} }), null);
  });

  it('knows the markers of an absent tank probe', () => {
    assert.deepEqual([-127, -67, 255, null, 48].map(tankProbe), [null, null, null, null, 48]);
  });
});

describe('texts', () => {
  const issue = (values: Record<string, number>, variant?: string): health.HealthIssue => ({
    check: 'circulation', severity: 'warning', since: 0, values, ...(variant ? { variant } : {}),
  });

  it('uses the message of the variant and says how often it came back', () => {
    const texts = issueTexts(issue({ flow: 40, max: 30, recurrence: 3 }, 'flow_high'), t, METRIC_UNITS, 'fr');
    assert.equal(texts.title, 'health.circulation.title');
    assert.match(texts.message, /^monitoring\.message\.flow_high .*40\u00a0L\/min.*monitoring\.message\.recurrence/);
    assert.match(issueTexts(issue({ flow: 2.5, min: 5 }, 'flow_protection'), t, METRIC_UNITS, 'fr').message, /^health\.circulation\.message 2,5/);
  });

  it('names an alarm of the unit by its code and meaning', () => {
    const event = { code: 'alarm:70', nativeCode: 70, context: { display: '70' } };
    assert.match(eventTitle(event as never, t, 'en'), /^maintenance\.alarm_title 70report\.render\.colon.+/);
  });
});

describe('the event log', () => {
  it('notifies a problem once, and its end only after that', () => {
    const data = new MaintenanceData(memory(), () => NOW);
    const notices = watch(data, [0, 1, 2]);
    assert.deepEqual(notices.map((notice) => [notice.kind, notice.event.code, notice.event.level]), [['opened', 'pressure_low', 2]]);
    data.notified(notices[0]!.event.id);
    assert.deepEqual(watch(data, [3, 4]), []);
  });

  it('keeps level 3 quiet unless asked for', () => {
    const cold = {
      pressure: 1.6,
      tank: {
        on: true, scheduled: false, temperature: 30, target: 55,
      },
      compressorRunning: false,
    };
    const run = (maintenance: boolean) => {
      const data = new MaintenanceData(memory(), () => NOW);
      let state = health.emptyHealthState();
      return [0, 360].flatMap((minute) => {
        const time = NOW + minute * MINUTE;
        const result = health.checkHealth(state, reading(time, cold), health.DEFAULT_HEALTH_SETTINGS);
        state = result.state;
        return data.healthPoll(UNIT, time, result, { maintenance }).map((notice) => notice.event.code);
      });
    };
    assert.deepEqual(run(false), []);
    assert.deepEqual(run(true), ['dhw_cold']);
  });

  it('never ends an alarm on old readings, but logs a new one', () => {
    const data = new MaintenanceData(memory(), () => NOW);
    watch(data, [0], { pressure: 1.6 }, 70);
    watch(data, [1], { pressure: 1.6, dataQuality: 'carried_over' }, 0);
    assert.equal(data.eventsOf(UNIT)[0]?.state, 'ACTIVE');
    watch(data, [2], { pressure: 1.6, dataQuality: 'carried_over' }, 11);
    assert.ok(data.eventsOf(UNIT).some((event) => event.code === 'alarm:11'));
  });

  it('makes what was open inconclusive after hours without readings, and keeps it over a restart', () => {
    const settings = memory();
    const data = new MaintenanceData(settings, () => NOW);
    watch(data, [0, 1, 2]);
    data.dataLoss(UNIT, NOW + DATA_LOSS_MS);
    assert.equal(data.eventsOf(UNIT)[0]?.state, 'ACTIVE');
    data.dataLoss(UNIT, NOW + DATA_LOSS_MS + 2 * MINUTE);
    assert.equal(data.eventsOf(UNIT)[0]?.state, 'INCONCLUSIVE');
    assert.deepEqual(new MaintenanceData(settings, () => NOW).eventsOf(UNIT), data.eventsOf(UNIT));
  });

  it('keeps the settings changes it sees', () => {
    const settings = memory();
    const data = new MaintenanceData(settings, () => NOW);
    const sample = (time: number, c1: string) => ({
      time, pumpSpeed: null, pumpRunning: null, curves: { c1 },
    });
    data.observe(UNIT, sample(NOW, 'gradient'));
    data.observe(UNIT, sample(NOW + MINUTE, 'points'));
    assert.deepEqual(new MaintenanceData(settings, () => NOW).observedChanges(UNIT).map((change) => [change.from, change.to]), [['gradient', 'points']]);
  });
});

describe('the journal and the history', () => {
  it('keeps nothing with the journal off', async (context) => {
    const { maintenance, journal, history } = await setup(context);
    await maintenance.record(row(NOW));
    await maintenance.flush();
    assert.deepEqual(await journal.days(), []);
    assert.deepEqual(await history.units(), []);
  });

  it('keeps both with it on, gives a report its days, and deletes everything', async (context) => {
    const {
      maintenance, settings, journal, history, sources, cancelled,
    } = await setup(context);
    settings.values.set('journal', true);
    // 23:40 and 00:10 local, on two local days of one UTC day
    for (const minute of [-800, -799, -770, -769, -740]) await maintenance.record(row(NOW + minute * MINUTE));
    await maintenance.flush();
    const source = sources();
    assert.equal((await source.readDay(localDay(NOW, 'Europe/Paris'))).length, 5);
    const days: string[] = [];
    for await (const day of source.quarterDays('2026-01-14', '2026-01-15')) days.push(day.day);
    assert.deepEqual(days, ['2026-01-14', '2026-01-15']);
    await source.writeDigest('2026-01-14', '{"version":1}');
    assert.equal(await source.readDigest('2026-01-14'), '{"version":1}');
    assert.deepEqual(await source.digestDays(), ['2026-01-14']);

    const report = maintenance.startReport({ unit: UNIT, period: { from: '2026-01-14', to: '2026-01-15' }, kind: 'summary' });
    await maintenance.clearData();
    assert.deepEqual(cancelled, [report.job]);
    // a report still running writes nothing back
    await source.writeDigest('2026-01-14', '{"version":1}');
    assert.deepEqual(await journal.days(), []);
    assert.deepEqual(await history.units(), []);
  });

  it('applies the retention chosen, within its limits', async (context) => {
    const { maintenance, settings } = await setup(context);
    assert.deepEqual([maintenance.retention.journalDays, maintenance.retention.quarterDays], [90, 400]);
    settings.values.set('retention_journal_days', 30);
    settings.values.set('retention_history_days', 5000);
    assert.deepEqual([maintenance.retention.journalDays, maintenance.retention.digestDays], [30, 400]);
  });

  it('sums up once what the journal already held', async (context) => {
    const {
      maintenance, settings, journal, history,
    } = await setup(context);
    await journal.append('2026-01-14', row(NOW - 1440 * MINUTE));
    settings.values.set('journal', true);
    await maintenance.importJournal();
    assert.equal((await history.readQuarters(UNIT, 0, NOW)).length, 1);
    assert.equal(settings.values.get('history_imported'), true);
  });
});

describe('retention of interventions and observed changes', () => {
  const DAY = 86_400_000;

  it('keeps interventions for good unless a retention is chosen', async (context) => {
    const { maintenance, settings } = await setup(context);
    const add = (days: number) => maintenance.postIntervention({ unit: UNIT, type: 'refill', time: NOW - days * DAY });
    add(900);
    add(100);
    await maintenance.applyRetention();
    assert.equal(maintenance.data.interventionsOf(UNIT).length, 2);
    assert.equal((await maintenance.state()).retention.interventionDays, null);
    // under the least allowed: brought up to it
    settings.values.set('retention_intervention_days', 30);
    await maintenance.applyRetention();
    assert.equal((await maintenance.state()).retention.interventionDays, 400);
    assert.deepEqual(maintenance.data.interventionsOf(UNIT).map((item) => NOW - item.time), [100 * DAY]);
  });

  it('keeps observed settings changes 400 days, more than a hundred of them', () => {
    const data = new MaintenanceData(memory(), () => NOW);
    const see = (time: number, flowMin: number) => data.observe(UNIT, {
      time, pumpSpeed: null, pumpRunning: null, thresholds: { flowMin },
    });
    for (let i = 0; i < 200; i += 1) see(NOW + i * MINUTE, i);
    assert.equal(data.observedChanges(UNIT).length, 199);
    see(NOW + 401 * DAY, 999);
    assert.equal(data.observedChanges(UNIT).length, 1);
  });
});

describe('the settings page\'s routes', () => {
  const period = { from: '2026-01-01', to: '2026-01-15' };

  it('refuses what it cannot check', async (context) => {
    const { maintenance, started } = await setup(context);
    const request = { unit: UNIT, period, kind: 'detailed' };
    for (const [bad, error] of [
      [{ unit: 8 }, 'unit'],
      [{ kind: 'all' }, 'request'],
      [{ period: { from: '2026-01-15', to: '2026-01-01' } }, 'period'],
      [{ period: { from: '2024-01-01', to: '2026-01-01' } }, 'period'],
      [{ period: { from: '2026-01-01', to: '2026-02-30' } }, 'period'],
      [{ period: { from: '2026-01-01', to: '2026-01-16' } }, 'period'],
      [{ sections: ['secrets'] }, 'request'],
      [{ note: 'x'.repeat(2001) }, 'note'],
      [{ comparison: { mode: 'intervention', interventionId: 'none', days: 7 } }, 'intervention'],
      [{ comparison: { mode: 'pump_speed', first: 50, second: 50 } }, 'request'],
    ] as const) {
      assert.throws(() => maintenance.startReport({ ...request, ...bad }), new RegExp(`maintenance.error.${error}`), JSON.stringify(bad));
    }
    assert.throws(() => maintenance.reportFile({ job: 'job-1', format: 'exe' }), /error.request/);
    assert.throws(() => maintenance.events({ unit: '8' }), /error.unit/);
    assert.throws(() => maintenance.acknowledge({ unit: UNIT, id: 'none' }), /error.event/);
    assert.throws(() => maintenance.putProfile({ unit: UNIT, profile: { profileId: 'x', status: 'confirmed' } }), /error.profile/);
    assert.equal(started.length, 0);

    maintenance.startReport({
      ...request, sections: ['events', 'priorities'], note: 'line\r\ntwo\u0007',
    });
    assert.deepEqual(started[0], {
      ...request, sections: ['priorities', 'events'], note: 'line\ntwo', technicianNote: '', comparison: null,
    });
  });

  it('gives the state, and keeps the model declared', async (context) => {
    const { maintenance, settings } = await setup(context);
    const profile = maintenance.putProfile({
      unit: UNIT, profile: { profileId: 'yutaki-s-combi-r410a-5hp', status: 'confirmed', lastMaintenance: '2025-10-01' },
    });
    assert.equal(profile.lastMaintenance, '2025-10-01');
    assert.ok(settings.values.has(DATA_KEYS.profiles));
    const state = await maintenance.state();
    assert.deepEqual(state.units[0]?.profile, profile);
    assert.equal(state.units[0]?.suggestion?.profileId, 'yutaki-s-combi-r410a-5hp');
    assert.equal(state.profiles[0]?.name, 'manufacturer.profile.generic');
    assert.equal(state.journalEnabled, false);
    assert.ok(state.storage.estimated > 0);
    assert.equal(state.today, '2026-01-15');
  });

  it('takes no comment nor intervention on a candidate, which may still be dropped', async (context) => {
    const { maintenance } = await setup(context);
    watch(maintenance.data, [0]);
    const [event] = maintenance.data.eventsOf(UNIT);
    event!.state = 'CANDIDATE';
    assert.throws(() => maintenance.comment({ unit: UNIT, id: event!.id, comment: 'seen' }), /maintenance.error.event/);
    assert.deepEqual(maintenance.postIntervention({
      unit: UNIT, type: 'refill', date: '2026-01-15', events: [event!.id],
    }).events, []);
  });

  it('adds, changes and deletes interventions, linked to their events', async (context) => {
    const { maintenance } = await setup(context);
    watch(maintenance.data, [0, 1, 2]);
    const [event] = maintenance.events({ unit: UNIT });
    assert.equal(event?.title, 'health.pressure_low.title');
    maintenance.acknowledge({ unit: UNIT, id: event!.id });
    maintenance.comment({ unit: UNIT, id: event!.id, comment: 'seen' });
    assert.deepEqual([maintenance.events({ unit: UNIT })[0]?.state, maintenance.events({ unit: UNIT })[0]?.comment], ['ACKNOWLEDGED', 'seen']);

    const added = maintenance.postIntervention({
      unit: UNIT, type: 'refill', date: '2026-01-15', events: [event!.id, 'unknown'],
    });
    assert.deepEqual(added.events, [event!.id]);
    const linked = () => maintenance.data.eventsOf(UNIT)[0]!.interventions;
    assert.deepEqual(linked(), [added.id]);
    const changed = maintenance.postIntervention({
      ...added, type: 'bleed', events: [],
    });
    assert.deepEqual([changed.id, changed.type, maintenance.interventions({ unit: UNIT }).length], [added.id, 'bleed', 1]);
    assert.deepEqual(linked(), []);
    assert.throws(() => maintenance.postIntervention({ unit: UNIT, type: 'nothing', date: '2026-01-15' }), /interventions.error.type/);
    assert.equal(maintenance.deleteIntervention({ unit: UNIT, id: added.id }), true);
    assert.deepEqual(maintenance.interventions({ unit: UNIT }), []);
  });

  it('has the report service build a report from what is kept', async (context) => {
    const { maintenance, settings } = await setup(context, createReportService);
    settings.values.set('journal', true);
    for (let minute = -120; minute <= 0; minute += 1) await maintenance.record(row(NOW + minute * MINUTE));
    watch(maintenance.data, [0, 1, 2]);
    assert.throws(() => maintenance.reportStatus({ job: 'none' }), /report\.doc\.error\.unknown_job/);
    const available = await maintenance.availability({ unit: String(UNIT), ...period });
    // the reading of this very instant is not in the past yet
    assert.deepEqual([available.rows, available.resolution], [120, 'minute']);

    const { job } = maintenance.startReport({ unit: UNIT, period, kind: 'detailed' });
    for (let attempt = 0; attempt < 500 && maintenance.reportStatus({ job }).state === 'running'; attempt += 1) {
      await delay(10);
    }
    assert.deepEqual(maintenance.reportStatus({ job }), { state: 'done', progress: 1, error: null });
    // the name the user gave the unit stays out of the report
    const { html } = maintenance.reportPreview({ job });
    assert.ok(html.includes('HOMEY / CSNET') && !html.includes('Heat pump'));
    assert.equal(maintenance.reportFile({ job, format: 'pdf' }).mime, 'application/pdf');
    maintenance.cancelReport({ job });
  });

  it('declares every route of the contract, none public', () => {
    const declared = (JSON.parse(readFileSync('.homeycompose/app.json', 'utf8')) as {
      api: Record<string, { method: string; path: string; public?: boolean }>;
    }).api;
    assert.deepEqual(Object.keys(declared).sort(), Object.keys(api).sort());
    assert.ok(Object.values(declared).every((route) => route.public !== true));
    const routes = new Set(Object.values(declared).map((route) => `${route.method} ${route.path}`));
    const contract = readFileSync('lib/report/request.ts', 'utf8').matchAll(/^ \*\s+(GET|PUT|POST|DELETE)\s+(\/[a-z/]+)/gm);
    for (const [, method, path] of contract) assert.ok(routes.has(`${method} ${path}`), `${method} ${path}`);
  });
});
