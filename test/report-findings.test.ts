/*
 * Faults found in review of the report, each as a case. SYNTHETIC DATA ONLY: a made up
 * heat pump, its readings computed here.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { buildQuarters } from '../lib/history/quarters.js';
import type { Sample } from '../lib/history/types.js';
import { buildReport, ENGINE_VERSION } from '../lib/report/build.js';
import {
  addDays, bucketValue, daysBetween, zoneOf,
} from '../lib/report/chartData.js';
import { collect } from '../lib/report/collect.js';
import { comparisonDays, planComparison } from '../lib/report/compare.js';
import { eventDetails } from '../lib/report/eventView.js';
import type { Block, ChartSpec, ReportModel } from '../lib/report/model.js';
import type { ReportRequest, ReportSources } from '../lib/report/request.js';
import { createReportService } from '../lib/report/service.js';
import { METRIC_UNITS } from '../lib/units.js';
import {
  plusDays, request, syntheticSources, TIME_ZONE, translator, UNIT,
} from './helpers/reportSources.js';

const zone = zoneOf(TIME_ZONE);
const t = translator('en');

const NOTHING = Object.fromEntries(['compressorRunning', 'compressorHz', 'compressorA', 'waterOut', 'waterIn', 'waterTarget',
  'exchangerOut', 'flow', 'pumpSpeed', 'pumpRunning', 'pressure', 'outdoor', 'outdoorAverage', 'defrost', 'cooling', 'heatKw',
  'electricKw', 'backupHeater', 'dhwHeater', 'discharge', 'evaporator', 'gas', 'liquid', 'dischargePressure', 'suctionPressure',
  'c1', 'c2', 'dhw', 'dhwBoost', 'dhwTop', 'dhwBottom', 'antiLegionella', 'electricityTotal', 'heatTotal', 'electricityToday',
  'heatToday', 'electricityMonth', 'heatMonth', 'copMonth', 'copYear', 'alarmCode', 'alarmText', 'heatingCurve', 'operatingMode']
  .map((key) => [key, null]));

/** A plain heating reading. */
const reading = (time: number, changes: Partial<Sample> = {}): Sample => ({
  ...NOTHING,
  time,
  unit: UNIT,
  lastContact: time - 8000,
  acquiredAt: time,
  dataQuality: 'ok',
  compressorRunning: true,
  compressorHz: 40,
  waterOut: 35,
  waterIn: 30,
  waterTarget: 35,
  exchangerOut: 35,
  flow: 30,
  pumpSpeed: 60,
  pumpRunning: true,
  pressure: 1.8,
  outdoor: 7,
  defrost: false,
  cooling: false,
  backupHeater: false,
  dhwHeater: false,
  operatingMode: 'heat',
  alarmCode: 0,
  ...changes,
} as Sample);

interface Made {
  journalFrom?: string;
  /** Minutes between readings. */
  step?: number;
}

/** Sources over [from, to] whose readings `change` shapes minute by minute. */
function made(from: string, to: string, change: (day: string, minute: number) => Partial<Sample>, options: Made = {}): ReportSources {
  const all = daysBetween(from, to);
  const cache = new Map<string, Sample[]>();
  const now = zone.startOf(addDays(to, 1)) - 60_000;
  const samplesOf = (day: string): Sample[] => {
    if (!all.includes(day)) return [];
    let found = cache.get(day);
    if (!found) {
      found = [];
      const start = zone.startOf(day);
      const end = Math.min(zone.startOf(addDays(day, 1)), now + 1);
      for (let time = start, minute = 0; time < end; time += 60_000, minute += 1) {
        if (minute % (options.step ?? 1) === 0) found.push(reading(time, change(day, minute)));
      }
      cache.set(day, found);
    }
    return found;
  };
  const journal = all.filter((day) => day >= (options.journalFrom ?? from));
  const digests = new Map<string, string>();
  return {
    unit: UNIT,
    unitName: 'PAC Madame Exemple - 3 rue des Essais',
    appVersion: '9.9.9',
    language: 'en',
    timeZone: TIME_ZONE,
    units: METRIC_UNITS,
    t,
    now: () => now,
    journalEnabled: true,
    pollIntervalMs: 60_000,
    unitProfile: {
      profileId: 'yutaki-s-combi-r410a-5hp', status: 'confirmed', indoorRef: null, outdoorRef: null, lastMaintenance: addDays(to, -30),
    },
    journalDays: async () => [...journal].reverse(),
    readDay: async (day) => (journal.includes(day) ? samplesOf(day) : []),
    async* quarterDays(first, last) {
      for (const day of all) {
        if (day >= first && day <= last) yield { day, buckets: buildQuarters(samplesOf(day), UNIT) };
      }
    },
    readDigest: async (day) => digests.get(day) ?? null,
    writeDigest: async (day, json) => {
      digests.set(day, json);
    },
    digestDays: async () => [...digests.keys()].sort(),
    events: () => [],
    interventions: () => [],
  };
}

async function report(sources: ReportSources, from: string, to: string, extra: Partial<ReportRequest> = {}) {
  const asked = request(from, to, { unit: sources.unit, kind: 'detailed', ...extra });
  const plan = planComparison(asked.comparison, sources.interventions(), zone.dayOf);
  const data = await collect(sources, asked.period, comparisonDays(plan));
  return { data, ...await buildReport(sources, asked, data, plan) };
}

const blocks = (model: ReportModel): Block[] => model.sections.flatMap((section) => section.blocks);
const charts = (model: ReportModel): ChartSpec[] => blocks(model).flatMap((block) => (block.kind === 'chart' ? [block.chart] : []));
const text = (model: ReportModel): string => JSON.stringify(model);
const titles = (model: ReportModel) => blocks(model).flatMap((block) => (block.kind === 'items' ? block.items.map((item) => item.title) : []));
const chartTitled = (model: ReportModel, key: string) => charts(model).find((chart) => chart.title === t(`report.doc.chart.${key}`));

const END = '2026-03-31';
const synthetic = (days: number) => syntheticSources({ from: plusDays(END, 1 - days), to: END, language: 'en' });
const running = (minute: number) => minute % 60 < 40;
const cycle = (minute: number): Partial<Sample> => ({ compressorRunning: running(minute), compressorHz: running(minute) ? 40 : 0 });

describe('report review findings', () => {
  it('keeps a peak on every binned line, not only the first', async () => {
    const sources = synthetic(30);
    const inner = sources.readDay;
    sources.readDay = async (day) => (await inner(day)).map((sample, i) => (
      day === '2026-03-10' && i === 600 ? { ...sample, discharge: 112, evaporator: -40 } : sample));
    const { model } = await report(sources, plusDays(END, -29), END, { sections: ['refrigerant'] });
    // one chart a line: lines binned on one plot hide each other
    for (const [name, peak, pick] of [['discharge', 112, Math.max], ['evaporator', -40, Math.min]] as const) {
      const chart = charts(model).find((spec) => spec.title === `${t('report.doc.chart.refrigerant')} — ${t(`report.doc.series.${name}`)}`)!;
      assert.equal(chart.series.length, 1);
      const series = chart.series[0]!;
      const values = [...series.points.map((point) => point[1]), ...(series.envelope ?? []).flatMap((point) => [point[1], point[2]])];
      assert.equal(pick(...values.flatMap((value) => value ?? [])), peak, series.label);
    }
  });

  it('exports the readings of a short period, the summaries of a long one', async () => {
    const short = await report(synthetic(2), plusDays(END, -1), END);
    const rows = short.dataCsv.trim().split('\r\n');
    assert.match(rows[0]!, /Time/);
    for (const name of [t('report.doc.series.waterOut'), t('report.doc.series.compressorHz'), t('report.doc.series.pumpSpeed'),
      t('report.doc.series.discharge')]) assert.ok(rows[0]!.includes(name), name);
    assert.ok(rows.length > 2500, String(rows.length));
    assert.match(rows[1]!, /^\uFEFF?"?\d{4}-\d\d-\d\dT\d\d:\d\d/);
    const month = await report(synthetic(30), plusDays(END, -29), END);
    const quarters = month.dataCsv.trim().split('\r\n').length;
    assert.ok(quarters > 2500 && quarters < 3000, String(quarters));
  });

  it('shows the compressor statistics with their denominators', async () => {
    const { model } = await report(synthetic(14), plusDays(END, -13), END, { sections: ['compressor'] });
    const all = text(model);
    for (const word of ['P95', 'P25', t('report.doc.stats.under5'), t('report.doc.stats.per_running_hour'), t('report.doc.stats.very_short'),
      t('report.doc.stats.by_waterTarget'), t('report.doc.stats.by_pumpSpeed')]) assert.ok(all.includes(word), word);
  });

  it('gives the facts and what is missing for each stop reason', async () => {
    const { model } = await report(synthetic(14), plusDays(END, -13), END, { sections: ['compressor'] });
    const all = text(model);
    assert.ok(all.includes(t('analytics.missing.stop_code')), 'missing elements');
    assert.ok(all.includes(t('report.doc.stops.facts')), 'observed facts');
    assert.doesNotMatch(all, /__\w+__/);
  });

  it('charts hot water phases and defrosts', async () => {
    const { model } = await report(synthetic(60), plusDays(END, -59), END, { sections: ['dhw_defrost'] });
    for (const key of ['dhw_daily', 'defrost_count', 'defrost_minutes']) assert.ok(chartTitled(model, key), key);
    assert.ok(text(model).includes(t('report.doc.defrost.recovery')));
  });

  it('shows current, frequency, delta T classes and monthly COP', async () => {
    const { model } = await report(synthetic(60), plusDays(END, -59), END, { sections: ['refrigerant', 'thermal', 'energy'] });
    for (const key of ['compressor_current', 'refrigerant_frequency']) assert.ok(chartTitled(model, key), key);
    for (const key of ['report.doc.thermal.delta_by', 'report.doc.energy.monthly', 'report.doc.energy.rolling']) {
      assert.ok(text(model).includes(t(key).split('__')[0]!), key);
    }
  });

  it('states the versions and leaves the device name out', async () => {
    const sources = made('2026-03-01', '2026-03-07', (_, minute) => cycle(minute));
    const { model } = await report(sources, '2026-03-01', '2026-03-07');
    assert.ok(model.footer.text.includes('9.9.9') && model.footer.text.includes(ENGINE_VERSION) && model.footer.text.includes('1.0.0'), model.footer.text);
    assert.ok(!text(model).includes('Exemple'), 'a free text name may hold a name and an address');
  });

  it('rates the data of each measure', async () => {
    const sources = made('2026-03-01', '2026-03-05', (_, minute) => ({ ...cycle(minute), pressure: minute < 288 ? 1.8 : null }));
    const { model } = await report(sources, '2026-03-01', '2026-03-05');
    assert.equal(chartTitled(model, 'pressure')!.meta.rating, t('monitoring.coverage.insufficient'));
    assert.ok(text(model).includes(t('report.doc.table.quality')));
    const availability = await createReportService(() => sources).availability(UNIT, { from: '2026-03-01', to: '2026-03-05' });
    assert.ok(availability.quality.some((item) => item.metric === t('report.doc.series.pressure') && item.rating === t('monitoring.coverage.insufficient')));
    assert.deepEqual(availability.speeds, [60]);
  });

  it('does not explain a slow loss by water expansion', async () => {
    const from = '2026-03-01';
    const sources = made(from, '2026-04-29', (day, minute) => {
      const i = daysBetween(from, day).length - 1;
      return { ...cycle(minute), waterIn: Math.round(40 - i * 0.2), pressure: Math.round((2.2 - i / 59) * 50) / 50 };
    });
    const { model } = await report(sources, from, '2026-04-29');
    assert.doesNotMatch(text(model), /expansion of the water|correlation/);
  });

  it('judges the days known by 15 minute summaries, and says how many days the figures cover', async () => {
    const sources = made('2026-01-01', '2026-03-31', (day, minute) => ({
      ...cycle(minute), ...(day >= '2026-01-10' && day <= '2026-01-14' ? { pressure: 0.6 } : {}),
    }), { journalFrom: '2026-03-01' });
    const { model } = await report(sources, '2026-01-01', '2026-03-31');
    assert.ok(titles(model).includes(t('report.doc.priority.pressure_below')), titles(model).join());
    const all = text(model);
    assert.ok(!all.includes(t('report.doc.comment.range_in', { range: '1 – 3 bar' }).split('.')[0]!), 'no all clear');
    assert.ok(all.includes(t('report.doc.hydraulic.partial', { judged: 31, days: 90 })), 'days judged');
    const table = blocks(model).find((block) => block.kind === 'table' && block.rows.some((row) => row[0]!.startsWith('Water pressure')));
    assert.ok(table && table.kind === 'table' && table.rows[0]![1] === '0.6', 'the minimum of the period');
  });

  it('keeps the pauses of the pump out of the flow of a 15 minute summary', () => {
    const start = zone.startOf('2026-03-01');
    const paused = {
      flow: 0, pumpRunning: false, compressorRunning: false, compressorHz: 0,
    };
    const samples = Array.from({ length: 15 }, (_, i) => reading(start + i * 60_000, i < 5 ? {} : paused));
    assert.equal(bucketValue(buildQuarters(samples, UNIT)[0]!, 'flow')![1], 30);
  });

  it('judges the flow range on established space heating only', async () => {
    const sources = made('2026-03-01', '2026-03-07', (_, minute) => (minute >= 600 && minute < 640
      ? { flow: 16.7, dhw: { status: 'dhw_on', temperature: 45, target: 52 } } : { dhw: { status: 'dhw_off', temperature: 50, target: 52 } }));
    const { model, data } = await report(sources, '2026-03-01', '2026-03-07');
    assert.equal(data.digest!.hydraulic.flowRange.belowMs, 0);
    assert.ok(!titles(model).includes(t('report.doc.priority.flow_below')));
    assert.ok(text(model).includes(t('report.doc.comment.flow_dhw', { flow: '16.7\u00a0L/min' }).split(':')[0]!));
  });

  it('does not say the compressor did not run in a hot water only period', async () => {
    const sources = made('2026-07-01', '2026-07-10', (_, minute) => {
      const on = minute >= 360 && minute < 405;
      return {
        compressorRunning: on,
        compressorHz: on ? 50 : 0,
        pumpRunning: on,
        flow: on ? 30 : 0,
        pumpSpeed: on ? 80 : 0,
        dhw: { status: on ? 'dhw_on' : 'dhw_off', temperature: 45, target: 50 },
        c1: { status: 'off', temperature: 24, target: 20 },
      };
    });
    const { model } = await report(sources, '2026-07-01', '2026-07-10');
    const note = chartTitled(model, 'frequency')!.note!;
    assert.ok(note.startsWith(t('report.doc.window.hot_water')), note);
  });

  it('does not take the hot water pump speed for a setting change', async () => {
    const sources = made('2026-03-01', '2026-03-07', (_, minute) => (minute % 720 < 40
      ? { pumpSpeed: 80, dhw: { status: 'dhw_on', temperature: 45, target: 52 } } : { dhw: { status: 'dhw_off', temperature: 50, target: 52 } }));
    const { data } = await report(sources, '2026-03-01', '2026-03-07');
    assert.deepEqual(data.changes, []);
  });

  it('wants two readings before a pressure priority', async () => {
    const once = made('2026-03-01', '2026-03-07', (day, minute) => ({ ...cycle(minute), pressure: day === '2026-03-03' && minute === 500 ? 0.98 : 1.02 }));
    assert.ok(!titles((await report(once, '2026-03-01', '2026-03-07')).model).includes(t('report.doc.priority.pressure_below')));
    const twice = made('2026-03-01', '2026-03-07', (day, minute) => ({ ...cycle(minute), pressure: day === '2026-03-03' && minute >= 500 && minute < 502 ? 0.98 : 1.02 }));
    assert.ok(titles((await report(twice, '2026-03-01', '2026-03-07')).model).includes(t('report.doc.priority.pressure_below')));
  });

  it('expects the readings at the interval they were recorded with', async () => {
    const sources = made('2026-03-01', '2026-03-07', (_, minute) => cycle(minute), { step: 5 });
    const { data, model } = await report(sources, '2026-03-01', '2026-03-07');
    assert.ok(data.coveredMs / data.spanMs > 0.99, String(data.coveredMs / data.spanMs));
    assert.ok(!titles(model).includes(t('report.doc.priority.coverage')));
    const chart = chartTitled(model, 'pressure')!;
    assert.ok(chart.series[0]!.points.filter((point) => point[1] === null).length < 3, 'a line, not dots');
  });

  it('keeps a comparison chosen with sections that leave it out', async () => {
    const sources = synthetic(20);
    const { model } = await report(sources, plusDays(END, -19), END, {
      sections: ['energy'],
      comparison: { mode: 'periods', before: { from: '2026-03-12', to: '2026-03-20' }, after: { from: '2026-03-21', to: END } },
    });
    assert.ok(model.sections.some((section) => section.title === t('report.doc.section.comparison')));
  });

  it('describes an event in full, with what was done about it', async () => {
    const sources = syntheticSources({ from: '2026-01-01', to: END, language: 'en' });
    const event = sources.events().find((item) => item.code === 'short_cycling')!;
    const interventions = [{ ...sources.interventions()[0]!, events: [event.id] }];
    const details = eventDetails(event, {
      t, language: 'en', timeZone: TIME_ZONE, units: METRIC_UNITS, unitProfile: sources.unitProfile, interventions,
    });
    for (const key of ['value', 'median', 'duration', 'calendar', 'confidence', 'cause', 'check', 'reference', 'interventions']) {
      assert.ok(details.some((item) => item.key === t(`report.doc.detail.${key}`) && item.value), key);
    }
    const { eventsCsv } = await report({ ...sources, interventions: () => interventions }, '2026-01-01', END, { sections: ['events'] });
    assert.ok(eventsCsv.split('\r\n')[0]!.includes(t('report.doc.detail.interventions')));
    assert.ok(eventsCsv.split('\r\n')[0]!.includes(t('report.doc.detail.confidence')));
  });

  it('says of a documented alarm which unit, how far it stops it and when it is raised', async () => {
    const sources = syntheticSources({ from: '2026-01-01', to: END, language: 'en' });
    const alarm = sources.events().find((item) => item.code.startsWith('alarm:'))!;
    const details = eventDetails(alarm, {
      t, language: 'en', timeZone: TIME_ZONE, units: METRIC_UNITS, unitProfile: sources.unitProfile, interventions: [],
    });
    for (const key of ['unit', 'severity', 'trigger', 'consequence', 'reported']) {
      assert.ok(details.some((item) => item.key === t(`report.doc.detail.${key}`) && item.value), key);
    }
    const { model, eventsCsv } = await report(sources, '2026-01-01', END, { sections: ['events'] });
    assert.ok(text(model).includes(t('report.doc.events.documents')));
    assert.ok(eventsCsv.split('\r\n')[0]!.includes(t('report.doc.detail.trigger')));
  });

  it('shows one value a day over months, and reads each measure only when it says something', async () => {
    const { model } = await report(synthetic(90), plusDays(END, -89), END, { sections: ['hydraulic', 'refrigerant', 'compressor'] });
    const delta = chartTitled(model, 'delta')!;
    assert.ok(delta.series[0]!.points.length <= 90 + 90, String(delta.series[0]!.points.length));
    assert.ok(delta.note!.includes(t('report.doc.chart.note_established')));
    assert.ok(text(model).includes(t('report.doc.stats.by_month')));
  });
});
