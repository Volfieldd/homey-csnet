// All data here is synthetic (test/helpers/reportSources.ts).
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { inflateSync } from 'node:zlib';

import { buildReport } from '../lib/report/build.js';
import { zoneOf } from '../lib/report/chartData.js';
import {
  collect, parseDigest, limitsOf, shortCyclingConfig,
} from '../lib/report/collect.js';
import { comparisonDays, planComparison } from '../lib/report/compare.js';
import { csvCell } from '../lib/report/csv.js';
import type { Block, ChartSpec, ReportModel } from '../lib/report/model.js';
import { renderHtml } from '../lib/report/renderHtml.js';
import { paginate, renderPdf } from '../lib/report/renderPdf.js';
import {
  REPORT_SECTIONS, type ReportRequest, type ReportService, type ReportSources,
} from '../lib/report/request.js';
import { createReportService, RESULT_TTL_MS } from '../lib/report/service.js';
import {
  dayStart, plusDays, request, syntheticSources, UNIT, type SyntheticOptions, type SyntheticSources,
} from './helpers/reportSources.js';

const END = '2026-03-31';
const PRIVATE_UNIT = 987654321;

const made = (days: number, options: Partial<SyntheticOptions> = {}) => syntheticSources({ from: plusDays(END, 1 - days), to: END, ...options });

async function build(sources: ReportSources, asked: ReportRequest) {
  const zone = zoneOf(sources.timeZone);
  const plan = planComparison(asked.comparison, sources.interventions(), zone.dayOf);
  const data = await collect(sources, asked.period, comparisonDays(plan));
  return { data, ...await buildReport(sources, asked, data, plan) };
}

const report = (sources: ReportSources, days: number, extra: Partial<ReportRequest> = {}) => build(
  sources,
  request(plusDays(END, 1 - days), END, { unit: sources.unit, ...extra }),
);

const blocksOf = (model: ReportModel): Block[] => model.sections.flatMap((section) => section.blocks);
const chartsOf = (model: ReportModel): ChartSpec[] => blocksOf(model).flatMap((block) => (block.kind === 'chart' ? [block.chart] : []));
const textOf = (model: ReportModel): string => JSON.stringify(model);

/** The text a PDF draws: its streams inflated. */
function pdfText(pdf: Uint8Array): string {
  const bytes = Buffer.from(pdf);
  let text = bytes.toString('latin1');
  for (let at = bytes.indexOf('stream\n'); at >= 0; at = bytes.indexOf('stream\n', at + 7)) {
    const end = bytes.indexOf('\nendstream', at);
    try {
      text += inflateSync(bytes.subarray(at + 7, end)).toString('latin1');
    } catch {
      // not a compressed stream
    }
  }
  return text;
}

async function finish(service: ReportService, job: string): Promise<string> {
  for (let i = 0; i < 100_000; i += 1) {
    const { state } = service.status(job);
    if (state !== 'running') return state;
    await new Promise<void>((resolve) => {
      setImmediate(resolve);
    });
  }
  throw new Error('the job did not end');
}

/** Every chart says what it shows and from what. */
function assertCharts(model: ReportModel): void {
  for (const chart of chartsOf(model)) {
    assert.ok(chart.title && chart.series.length > 0, 'title and series');
    assert.ok(chart.series.every((series) => series.label));
    const { meta } = chart;
    assert.ok(meta.source && meta.period && meta.resolution, `meta of ${chart.title}`);
    assert.ok(meta.points > 0, `points of ${chart.title}`);
    assert.ok(meta.coverage === null || (meta.coverage >= 0 && meta.coverage <= 1), `coverage of ${chart.title}`);
  }
}

describe('report periods', () => {
  for (const days of [1, 7, 30, 90]) {
    it(`builds a summary and a detailed report over ${days} day(s)`, async () => {
      const sources = made(days, { settingsChanges: true });
      for (const kind of ['summary', 'detailed'] as const) {
        const { model, data } = await report(sources, days, { kind });
        assert.equal(data.days.length, days);
        assert.equal(new Set(data.days.map((day) => day.day)).size, days, 'no day twice');
        assertCharts(model);
        const pages = paginate(model).length;
        assert.ok(kind === 'summary' ? pages === 2 : pages > 2 && pages <= 12, `${kind}: ${pages} pages`);
        assert.ok(renderPdf(model).length < 1_000_000);
        assert.ok(renderHtml(model).startsWith('<!DOCTYPE html>') || renderHtml(model).startsWith('<!doctype html>'));
      }
    });
  }

  it('builds a year from 30 days of journal and 15 minute summaries', async () => {
    const sources = made(365, { journalDays: 30 });
    const { model, data } = await report(sources, 365, { kind: 'detailed' });
    assert.equal(data.days.length, 365);
    assert.equal(data.days.filter((day) => day.basis === 'minute').length, 30);
    assert.equal(data.days.filter((day) => day.basis === 'quarter').length, 335);
    // collecting reads each journal day once; drawing a chart reads again a few of them only
    assert.ok(sources.reads.length < 36, String(sources.reads.length));
    const again = made(365, { journalDays: 30 });
    await collect(again, { from: plusDays(END, -364), to: END });
    assert.deepEqual([...again.reads].sort(), [...new Set(again.reads)].sort());
    assert.equal(again.reads.length, 30);
    // old days have no cycle counts, and say so
    assert.ok(data.days.filter((day) => day.basis === 'quarter').every((day) => day.starts === null));
    assertCharts(model);
    assert.ok(chartsOf(model).every((chart) => chart.series.every((series) => series.points.length <= 2500)), 'long periods are binned');
    assert.ok(renderPdf(model).length < 1_500_000);
  });

  it('keeps the digest of each finished day, and uses it once the journal has moved on', async () => {
    const sources = made(10);
    await report(sources, 10);
    assert.equal(sources.digests.size, 9, 'today is not stored');
    assert.ok(!sources.digests.has(END));
    const later = made(10, { journalDays: 3 });
    for (const [day, json] of sources.digests) later.digests.set(day, json);
    const { data } = await report(later, 10);
    assert.equal(data.days.filter((day) => day.basis === 'digest').length, 7);
    assert.ok(data.days.every((day) => day.starts !== null));
    assert.equal(data.digest!.days.length, 10);
  });

  it('refuses a stored digest of another unit or a damaged one', async () => {
    const sources = made(3);
    await report(sources, 3);
    const [day, json] = [...sources.digests][0]!;
    const limits = limitsOf(sources);
    assert.ok(parseDigest(json, UNIT, day, limits));
    assert.equal(parseDigest(json, UNIT + 1, day, limits), null);
    assert.equal(parseDigest('{"version":1}', UNIT, day, limits), null);
    assert.equal(parseDigest('not json', UNIT, day, limits), null);
  });
});

describe('report layout', () => {
  const HOUR = 3_600_000;
  const NOTE = 'Bruit de circulation entendu le soir (note de test).';
  const notes = { note: NOTE, technicianNote: NOTE };
  const smallest = (model: ReportModel) => {
    let size = Number.POSITIVE_INFINITY;
    const visit = (shapes: ReturnType<typeof paginate>[number]) => {
      for (const shape of shapes) {
        if (shape.type === 'clip') visit(shape.shapes);
        else if (shape.type === 'text') size = Math.min(size, shape.size);
      }
    };
    paginate(model).forEach(visit);
    return size;
  };

  for (const language of ['fr', 'en', 'de', 'nl']) {
    it(`holds the summary on two pages, nothing under 7 points (${language})`, async () => {
      for (const options of [{ settingsChanges: true }, { manyAlarms: 300 }, { profile: { profileId: 'generic' } }]) {
        const { model } = await report(made(30, { language, ...options }), 30, notes);
        assert.equal(paginate(model).length, 2, JSON.stringify(options));
        assert.ok(smallest(model) >= 7);
      }
    });
  }

  it('gives long notes a third page, without cutting them', async () => {
    const long = `${'Observation longue sur le bruit et les radiateurs. '.repeat(39)}fin-de-note`.slice(-2000);
    const { model } = await report(made(40), 40, { note: long, technicianNote: long });
    assert.equal(paginate(model).length, 3);
    assert.equal(pdfText(renderPdf(model)).split('fin-de-note').length - 1, 2);
  });

  it('keeps the detailed report of 90 days within twelve pages, with all its charts', async () => {
    const { model } = await report(made(90, { settingsChanges: true }), 90, { kind: 'detailed', ...notes });
    const pages = paginate(model).length;
    assert.ok(pages <= 12, `${pages} pages`);
    assert.ok(chartsOf(model).length >= 25, `${chartsOf(model).length} charts`);
    assert.ok(smallest(model) >= 7);
  });

  it('draws flow and pump speed over time, each on its axis, the speed as steps', async () => {
    for (const days of [1, 90]) {
      const { model } = await report(made(days, { settingsChanges: true }), days);
      const chart = chartsOf(model).find((item) => item.y2)!;
      assert.equal(chart.x.kind, 'time');
      assert.equal(chart.y2!.unit, '%');
      assert.notEqual(chart.unit, '%');
      const [flow, speed] = chart.series;
      assert.ok(flow!.axis === undefined && flow!.points.some((point) => point[1] !== null));
      assert.ok(speed!.axis === 'right' && speed!.step);
      const speeds = new Set(speed!.points.flatMap((point) => point[1] ?? []));
      // the made up pump runs at 55 %, 80 % in hot water, and at 70 % after the change
      for (const value of days === 1 ? [55, 80] : [55, 70]) assert.ok(speeds.has(value), `${days} day(s): ${[...speeds].join(' ')}`);
    }
  });

  it('shows the compressor over a few hours, so that each cycle shows, and says why', async () => {
    const { model } = await report(made(30), 30);
    const chart = chartsOf(model).find((item) => item.unit === 'Hz')!;
    assert.ok(chart.x.kind === 'time' && chart.x.to - chart.x.from === 6 * HOUR);
    const values = chart.series[0]!.points.map((point) => point[1]);
    const starts = values.filter((value, i) => value !== null && value > 0 && values[i - 1] === 0).length;
    assert.ok(starts >= 2, `${starts} starts`);
    assert.match(chart.note!, /6/);
    assert.ok(chart.note!.length > 40, chart.note);
  });
});

describe('report contents', () => {
  it('says there is nothing when there is no history, without inventing figures', async () => {
    const sources = made(7, { story: false });
    const empty: ReportSources = {
      ...sources,
      journalDays: async () => [],
      readDay: async () => [],
      async* quarterDays() {
        // nothing
      },
    };
    const { model, data } = await report(empty, 7, { kind: 'detailed' });
    assert.equal(data.days.length, 0);
    assert.equal(chartsOf(model).length, 0);
    const cards = blocksOf(model).flatMap((block) => (block.kind === 'kpis' ? block.cards : []));
    assert.ok(cards.length >= 6 && cards.every((card) => card.value === null));
    assert.ok(renderPdf(model).length > 1000);
    const service = createReportService(() => empty);
    const availability = await service.availability(UNIT, { from: plusDays(END, -6), to: END });
    assert.equal(availability.resolution, 'none');
    assert.equal(availability.usableDays, 0);
    assert.equal(availability.available, null);
  });

  it('keeps holes as holes', async () => {
    // the fifth day of the story misses 13:00 to 15:30
    const sources = syntheticSources({ from: '2026-03-01', to: '2026-03-10', story: false });
    const { model, data } = await build(sources, request('2026-03-05', '2026-03-05'));
    const from = dayStart('2026-03-05') + 13 * 3_600_000;
    const to = from + 150 * 60_000;
    const inHole = (x: number) => x >= from && x < to;
    const timed = chartsOf(model).filter((chart) => chart.x.kind === 'time');
    // the compressor chart shows a few hours only, which may not be these
    const lines = timed.filter((chart) => chart.x.kind === 'time' && chart.x.from <= from && chart.x.to >= to);
    assert.ok(lines.length >= 2);
    for (const chart of timed) {
      for (const series of chart.series) assert.ok(series.points.every((point) => !inHole(point[0]) || point[1] === null), chart.title);
    }
    for (const chart of lines) {
      for (const series of chart.series) {
        assert.ok(series.points.every((point) => !inHole(point[0]) || point[1] === null), chart.title);
        assert.ok(series.maxGap !== null && series.maxGap <= 95_000);
      }
      assert.ok(chart.gaps?.some((gap) => gap.from <= from + 60_000 && gap.to >= to - 60_000), `${chart.title} shows its gap`);
    }
    assert.ok(data.coveredMs < data.spanMs);
  });

  it('keeps the extreme values through the binning', async () => {
    const sources = made(90);
    const day = plusDays(END, -40);
    const inner = sources.readDay;
    sources.readDay = async (asked) => (await inner(asked)).map((sample, i) => (
      asked === day && (i === 300 || i === 301) ? { ...sample, pressure: 0.42 } : sample));
    const { model, data, dataCsv } = await report(sources, 90, { kind: 'detailed', sections: ['priorities', 'hydraulic'] });
    assert.equal(data.days.find((item) => item.day === day)!.pressure!.min, 0.42);
    // the window chosen around the excursion, then the whole period: both show the value
    const charts = chartsOf(model).filter((chart) => chart.x.kind === 'time' && chart.unit === 'bar');
    assert.equal(charts.length, 2);
    for (const chart of charts) {
      const series = chart.series[0]!;
      const values = [...series.points.map((point) => point[1]), ...(series.envelope ?? []).map((point) => point[1])];
      assert.equal(Math.min(...values.flatMap((value) => value ?? [])), 0.42, chart.meta.resolution);
    }
    assert.ok(charts[1]!.series[0]!.envelope, 'the long period keeps an envelope');
    assert.ok(dataCsv.includes('0,42'), 'the French export has a decimal comma');
  });

  it('draws documented thresholds only for a confirmed model', async () => {
    const confirmed = await report(made(7), 7, { kind: 'detailed' });
    assert.ok(chartsOf(confirmed.model).some((chart) => chart.thresholds?.length));
    for (const profile of [{ status: 'declared' as const }, { status: 'detected' as const }, { profileId: 'generic', status: 'confirmed' as const }]) {
      const { model } = await report(made(7, { profile }), 7, { kind: 'detailed' });
      assert.ok(chartsOf(model).every((chart) => !chart.thresholds?.length && !chart.bands?.length), JSON.stringify(profile));
      assert.ok(!textOf(model).includes('p. 128'), JSON.stringify(profile));
      assert.ok(!textOf(model).includes('RWD-4.0'), 'no reference of an unconfirmed model');
    }
  });

  it('ranks many alarms, keeping three to five priorities and every occurrence', async () => {
    const sources = made(30, { manyAlarms: 300 });
    const { model, eventsCsv } = await report(sources, 30, { kind: 'detailed' });
    const items = blocksOf(model).flatMap((block) => (block.kind === 'items' ? block.items : []));
    assert.ok(items.length >= 3 && items.length <= 5);
    assert.equal(new Set(items.map((item) => item.title)).size, items.length, 'one entry a code');
    assert.equal(eventsCsv.trim().split('\r\n').length - 1, sources.events().length);
    assert.ok(paginate(model).length < 26);
  });

  it('lists several setting changes, seen and declared', async () => {
    const { model, data } = await report(made(90, { settingsChanges: true }), 90, { kind: 'detailed', sections: ['thermal'] });
    assert.ok(data.changes.some((change) => change.kind === 'pump_speed'));
    assert.ok(data.changes.some((change) => change.kind === 'heating_curve'));
    const table = model.sections.at(-1)!.blocks.find((block) => block.kind === 'table');
    assert.ok(table && table.kind === 'table' && table.rows.length >= 3);
  });

  it('only builds the sections asked for', async () => {
    const all = await report(made(7), 7, { kind: 'detailed' });
    assert.equal(all.model.sections.length, 2 + REPORT_SECTIONS.length - 1);
    const some = await report(made(7), 7, { kind: 'detailed', sections: ['energy', 'checklist'] });
    assert.equal(some.model.sections.length, 4);
    const sheet = some.model.sections.at(-1)!.blocks;
    assert.ok(sheet.some((block) => block.kind === 'checklist') && sheet.some((block) => block.kind === 'signature'));
  });

  it('compares before and after an intervention, or says the data are not enough', async () => {
    const sources = made(40, { settingsChanges: true });
    sources.interventions().push({
      id: 'compare-me', unit: UNIT, type: 'other', time: dayStart(plusDays(END, -10)), description: '', oldValue: null, newValue: null, comment: null, events: [], createdAt: 0,
    });
    const long = await report(sources, 40, { kind: 'detailed', sections: ['comparison'], comparison: { mode: 'intervention', interventionId: 'compare-me', days: 9 } });
    assert.ok(long.model.sections.at(-1)!.blocks.some((block) => block.kind === 'table'));
    const short = await report(made(2), 2, {
      kind: 'detailed',
      sections: ['comparison'],
      comparison: { mode: 'periods', before: { from: '2026-01-01', to: '2026-01-02' }, after: { from: END, to: END } },
    });
    assert.ok(!short.model.sections.at(-1)!.blocks.some((block) => block.kind === 'table'), 'no figures without data');
  });

  it('prints < and > as typed, escaped in the HTML', async () => {
    const { model } = await report(made(3), 3, { note: 'Pression < 1 bar avant appoint, >2 après' });
    assert.ok(textOf(model).includes('Pression < 1 bar avant appoint, >2'));
    assert.ok(renderHtml(model).includes('Pression &lt; 1 bar avant appoint, &gt;2'));
    assert.ok(pdfText(renderPdf(model)).includes('Pression < 1 bar'));
  });

  it('needs as many short runs as the starts limit asks, as the monitoring does', () => {
    assert.equal(shortCyclingConfig(undefined).runs, 6);
    assert.equal(shortCyclingConfig({ startsPerHour: 4, medianRunMinutes: 10 }).runs, 6);
    assert.equal(shortCyclingConfig({ startsPerHour: 8, medianRunMinutes: 10 }).runs, 12);
  });

  it('keeps long accented notes: markup escaped, control characters removed', async () => {
    const note = `Écart à vérifier : « départ trop chaud » ${'été œuvre '.repeat(150)}\n<script>alert(1)</script>\u0007`.slice(0, 2000);
    const sources = made(3);
    const { model } = await report(sources, 3, { note, technicianNote: note });
    const text = textOf(model);
    assert.ok(text.includes('Écart à vérifier') && text.includes('œuvre'));
    assert.ok(!text.includes('\\u0007'));
    assert.ok(!renderHtml(model).includes('<script>alert'));
    assert.ok(renderHtml(model).includes('&lt;script&gt;alert'));
    assert.ok(renderPdf(model).length > 1000);
  });

  it('writes no identifier in any output', async () => {
    const sources = made(30, {
      unit: PRIVATE_UNIT, manyAlarms: 5, unitName: 'Maison jean.dupont@example.com SN1234567890 192.168.1.20',
    });
    const built = await report(sources, 30, { kind: 'detailed' });
    const outputs = [textOf(built.model), renderHtml(built.model), pdfText(renderPdf(built.model)), built.eventsCsv, built.dataCsv, built.basename];
    for (const output of outputs) {
      for (const secret of [String(PRIVATE_UNIT), 'example.com', '1234567890', '192.168.1.20', 'test-intervention-']) {
        assert.ok(!output.includes(secret), secret);
      }
      for (const event of sources.events()) assert.ok(!output.includes(event.id), 'event id');
    }
    assert.match(built.basename, /^CSNET_Maintenance_[A-Za-z0-9.-]+_\d{4}-\d\d-\d\d_\d{4}-\d\d-\d\d$/);
  });

  it('never mixes two units', async () => {
    const mine = made(30, { story: false });
    const other = made(30, { unit: PRIVATE_UNIT, manyAlarms: 40 });
    const inner = mine.readDay;
    const mixed: ReportSources = {
      ...mine,
      // as if the store answered with both
      readDay: async (day) => [...await inner(day), ...(await other.readDay(day)).map((sample) => ({ ...sample, pressure: 9.9 }))],
      events: () => other.events(),
      interventions: () => other.interventions(),
    };
    const { data, eventsCsv, model } = await report(mixed, 30);
    assert.ok(data.days.every((day) => day.pressure!.max < 3));
    assert.equal(data.alarms.length, 0);
    assert.equal(eventsCsv.trim().split('\r\n').length, 1, 'only the header');
    assert.ok(chartsOf(model).every((chart) => !chart.markers?.length));
  });

  it('shows the units the user chose', async () => {
    const { model } = await report(made(3, { units: { temperature: 'fahrenheit', pressure: 'psi', flow: 'gpm' } }), 3);
    const units = chartsOf(model).map((chart) => chart.unit);
    assert.ok(units.includes('psi'), units.join(','));
    assert.ok(!units.includes('bar'));
  });
});

describe('CSV exports', () => {
  it('neutralises formulas', () => {
    for (const value of ['=1+1', '+cmd', '-2+3', '@sum', '\t=1', '＝1']) assert.ok(csvCell(value).replace(/^"/, '').startsWith('\''), value);
    assert.equal(csvCell(-3.5), '-3.5');
    assert.equal(csvCell('a;"b"'), '"a;""b"""');
    assert.equal(csvCell(null), '');
  });

  it('neutralises what comes from the user in the events export', async () => {
    const sources = made(30, { manyAlarms: 3 });
    sources.events()[0]!.comment = '=HYPERLINK("http://example.invalid")';
    sources.events()[0]!.context.description = '+cmd|calc';
    const { eventsCsv } = await report(sources, 30);
    assert.ok(eventsCsv.includes('\'=HYPERLINK'));
    assert.ok(!/(^|;)"?[=+@]/m.test(eventsCsv.replace(/^\uFEFF/, '')));
  });
});

describe('report service', () => {
  // messages are then their keys, whatever the locales hold
  const service = (sources: SyntheticSources) => createReportService(() => Object.assign(sources, { t: (key: string) => key }));
  const asked = () => request(plusDays(END, -6), END);

  it('gives the four files and the preview of a finished job', async () => {
    const reports = service(made(7));
    const { job } = reports.start(asked());
    assert.equal(await finish(reports, job), 'done');
    assert.equal(reports.status(job).progress, 1);
    const pdf = reports.file(job, 'pdf');
    assert.match(pdf.filename, /^CSNET_report\.doc\.file\.prefix_Yutaki-S-Combi-4-HP-R410A_2026-03-25_2026-03-31\.pdf$/);
    assert.equal(Buffer.from(pdf.base64, 'base64').subarray(0, 5).toString(), '%PDF-');
    assert.equal(reports.file(job, 'html').mime, 'text/html');
    assert.ok(reports.file(job, 'events_csv').filename.endsWith('_report.doc.file.events.csv'));
    assert.ok(Buffer.from(reports.file(job, 'data_csv').base64, 'base64').toString().split('\r\n').length >= 8);
    assert.ok(reports.preview(job).html.includes('</html>'));
    assert.ok(!reports.preview(job).html.includes(job), 'the job id is not in the report');
    assert.throws(() => reports.file(job, 'exe' as never));
  });

  it('builds one report at a time and can cancel it', async () => {
    const sources = made(30);
    const reports = service(sources);
    const { job } = reports.start(request(plusDays(END, -29), END));
    assert.throws(() => reports.start(asked()), /busy/);
    assert.throws(() => reports.file(job, 'pdf'), /not_ready/);
    reports.cancel(job);
    assert.equal(reports.status(job).state, 'cancelled');
    const next = reports.start(asked());
    assert.equal(await finish(reports, next.job), 'done');
    assert.equal(reports.status(job).state, 'cancelled');
    assert.ok(sources.reads.length < 40, 'the cancelled build stopped');
    reports.cancel(next.job);
    assert.throws(() => reports.status(next.job), /unknown_job/);
  });

  it('forgets results after ten minutes and keeps a few at most', async () => {
    const sources = made(3);
    let late = 0;
    const now = sources.now();
    sources.now = () => now + late;
    const reports = service(sources);
    const jobs: string[] = [];
    for (let i = 0; i < 3; i += 1) {
      jobs.push(reports.start(request(END, END)).job);
      late += 1000;
      assert.equal(await finish(reports, jobs[i]!), 'done');
    }
    assert.throws(() => reports.status(jobs[0]!), /unknown_job/);
    assert.equal(reports.status(jobs[2]!).state, 'done');
    late += RESULT_TTL_MS;
    assert.throws(() => reports.file(jobs[2]!, 'pdf'), /unknown_job/);
  });

  it('reports a failure without its details', async () => {
    const sources = made(3);
    sources.readDay = async () => {
      throw new Error('/userdata/secret path');
    };
    const reports = service(sources);
    const { job } = reports.start(request(END, END));
    assert.equal(await finish(reports, job), 'failed');
    assert.ok(!reports.status(job).error!.includes('secret'));
  });

  it('checks the request', () => {
    const reports = service(made(3));
    const bad: Partial<ReportRequest>[] = [
      { period: { from: '2026-03-31', to: '2026-03-01' } },
      { period: { from: '2020-01-01', to: END } },
      { period: { from: '2026-04-05', to: '2026-04-06' } },
      { period: { from: '2026-02-30', to: END } },
      { note: 'x'.repeat(2001) },
      { kind: 'other' as never },
      { sections: ['nope' as never] },
      { comparison: { mode: 'intervention', interventionId: 'unknown', days: 7 } },
      { comparison: { mode: 'pump_speed', first: 500, second: 1 } },
      { unit: 1.5 },
    ];
    for (const extra of bad) assert.throws(() => reports.start({ ...asked(), ...extra }), /report\.doc\.error/, JSON.stringify(extra));
  });

  it('tells what the period holds', async () => {
    const reports = service(made(30, { journalDays: 10 }));
    const availability = await reports.availability(UNIT, { from: plusDays(END, -59), to: END });
    assert.equal(availability.usableDays, 30);
    assert.equal(availability.resolution, 'mixed');
    assert.deepEqual(availability.available, { from: plusDays(END, -29), to: END });
    assert.ok(availability.coverage! > 0.3 && availability.coverage! < 0.6);
    assert.ok(availability.rows > 0 && availability.events > 0);
    assert.ok(availability.notes.length > 0);
    await assert.rejects(reports.availability(UNIT, { from: 'x', to: END }));
  });
});
