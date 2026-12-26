/*
 * The report model, from what was collected (collect.ts). Only what ReportSources gave is
 * used: no example value exists here. Every text is translated, every value converted to
 * the units shown, and nothing identifies the account or the installation: not even the
 * name the user gave the unit, which may hold a person's name or an address.
 */
import { DIGEST_VERSION, summarise, type PeriodSummary } from '../analytics/digest.js';
import { RUN_BINS, STOP_CAUSES, type StopEvent } from '../analytics/compressor.js';
import { runningOf } from '../analytics/phases.js';
import { histogramSummary, median, type Summary } from '../analytics/statistics.js';
import { displayCode } from '../alarm.js';
import type { QuarterBucket, Sample } from '../history/types.js';
import { profileById, profileName, PROFILES_VERSION } from '../manufacturer/profiles.js';
import { referenceById } from '../manufacturer/references.js';
import type { LimitKey } from '../manufacturer/types.js';
import { isOpen, sanitizeText, type MonitoringEvent } from '../monitoring/events.js';
import type { Intervention } from '../monitoring/interventions.js';
import { coverageRating } from '../monitoring/quality.js';
import type { Quantity } from '../units.js';
import {
  addDays, binFor, BUCKET_MS, bucketValue, dailyPoints, daysBetween, DAY, holesOf, HOUR, lineSeries, METRICS, MINUTE, MINUTE_GAP, QUANTITIES,
  sampleValue, SeriesCollector, type Metric, type Point,
} from './chartData.js';
import {
  bucketCovered, bucketInterval, coveredTime, DATA_COLUMNS, intervalOf, limitsOf, readWindow, typicalRun,
  type Collected, type DayStats, type Hooks, type Limits,
} from './collect.js';
import { niceStep } from './charts.js';
import {
  alarmComments, compressorComments, coverageComments, energyComments, flowComments, formatFor, pressureComments, type Format,
} from './comments.js';
import { comparisonBlocks, runComparison, type ComparisonPlan } from './compare.js';
import {
  csvDialect, csvRow, toCsv, type CsvValue,
} from './csv.js';
import { curveWords } from './curves.js';
import {
  alarmFacts, alarmMeaning, alarmNumber, catalogued, checkText, eventCause, eventChecks, eventContextText, eventDescription, eventMedianValue,
  eventReference, eventState, eventTitle, eventValue, linkedInterventions, resolutionText, unitAlarm,
} from './eventView.js';
import {
  reportLabels, type Block, type ChartSeries, type ChartSpec, type Item, type KpiCard, type Priority, type ReportModel, type ReportSection,
} from './model.js';
import {
  MAX_NOTE, REPORT_SECTIONS, type ReportRequest, type ReportSources,
} from './request.js';

export interface BuiltReport {
  model: ReportModel;
  /** Without extension. */
  basename: string;
  eventsCsv: string;
  dataCsv: string;
}

/** The version of the analysis behind the figures; it follows that of the daily summaries. */
export const ENGINE_VERSION = `2.${DIGEST_VERSION}`;
/** A coverage under this is worth saying. */
const GOOD_COVERAGE = 0.9;
const MARKERS = 6;
const SUMMARY_PRIORITIES = 4;
const MAX_PRIORITIES = 5;
const CHECKLIST_LINES = 5;
/** Checks drawn from the findings on the intervention sheet, beside the fixed lines. */
const FINDING_CHECKS = 4;
/** Plot heights (points): the two front pages may lower theirs to hold, the annexes are fixed. */
const FRONT_CHART = { height: 100, minHeight: 72 };
const ANNEX_CHART = 80;
const HALF_CHART = 70;
/** The compressor's window: short enough to see each cycle. */
const CYCLE_WINDOW = 6 * HOUR;
/** Beyond this, flow and speed are drawn one value a day, so that the speed steps read. */
const DAILY_STEPS_BEYOND = 10 * DAY + HOUR;
const SIGNIFICANT_EVENTS = 3;
const EVENT_ROWS = 60;
/** Dates listed for one code before "and N more". */
const EPISODE_DATES = 6;

/** The user's text as written, line by line, without markup or control characters. */
function userText(value: unknown, max: number): string {
  if (typeof value !== 'string') return '';
  return value.slice(0, max).split(/\r?\n/).flatMap((line) => sanitizeText(line, max) ?? []).join('\n');
}

interface Context {
  /** The words of events and checks are those for the technician. */
  technician: true;
  sources: ReportSources;
  request: ReportRequest;
  data: Collected;
  format: Format;
  limits: Limits;
  summary: PeriodSummary | null;
  events: MonitoringEvent[];
  interventions: Intervention[];
  /** Interventions inside the period. */
  within: Intervention[];
  coverage: number;
}

/* Charts. */

interface Line {
  metric: Metric;
  label: string;
  envelope?: boolean;
  axis?: 'right';
  step?: boolean;
}

interface Window {
  series: SeriesCollector;
  from: number;
  to: number;
  fromBuckets: boolean;
  /** How much of the window has the measure. */
  covered(metric: Metric): number;
}

/** 'High', 'Partial'… for a share of a period that has a measure. */
const rating = (context: Context, share: number): string => context.format.t(`monitoring.coverage.${coverageRating(share, 1)}`);

/** The share of the period that has a measure. */
const metricShare = (context: Context, metric: Metric): number => (
  context.data.spanMs > 0 ? Math.min(1, (context.data.metricMs[metric] ?? 0) / context.data.spanMs) : 0);

interface TimeChartOptions {
  title: string;
  unit: string;
  lines: readonly Line[];
  /** Readings of a window; the whole period when left out. */
  window?: Window;
  thresholds?: ChartSpec['thresholds'];
  bands?: ChartSpec['bands'];
  note?: string;
  y?: ChartSpec['y'];
  y2?: ChartSpec['y2'];
  /** One value a day instead of the series' own bins. */
  daily?: boolean;
  /** Each metric only from the readings it says something in; holes are still those of all readings. */
  relevant?: boolean;
  /** Instants marked beside the interventions. */
  marks?: NonNullable<ChartSpec['markers']>;
}

function sourceLabel(context: Context, basis: ReadonlySet<string>): string {
  const { tr } = context.format;
  const names: string[] = [];
  if (basis.has('minute')) names.push(tr('source.journal'));
  if (basis.has('quarter') || basis.has('digest')) names.push(tr('source.history'));
  return names.length > 0 ? names.join(' + ') : tr('source.none');
}

const basisOf = (context: Context) => new Set(context.data.days.map((day) => day.basis));

function resolutionLabel(context: Context, binMs: number, fromBuckets: boolean, fromReadings = true): string {
  const { tr } = context.format;
  if (binMs >= DAY) return tr('resolution.day');
  if (binMs >= HOUR) return tr('resolution.hours', { n: Math.round(binMs / HOUR) });
  if (binMs >= BUCKET_MS || !fromReadings) return tr('resolution.quarter');
  return fromBuckets ? tr('resolution.mixed') : tr('resolution.readings');
}

function exclusions(context: Context): string[] {
  const { data, format } = context;
  const list: string[] = [];
  if (data.staleReadings > 0) list.push(format.tn('exclusion.stale', data.staleReadings));
  const missing = daysBetween(data.period.from, data.period.to < data.today ? data.period.to : data.today).length - data.days.length;
  if (missing > 0) list.push(format.tn('exclusion.days', missing));
  return list;
}

const interventionsIn = (context: Context, from: number, to: number) => context.interventions
  .filter((item) => item.time >= from && item.time <= to);

/** The note of a chart, saying how many interventions are too many to be marked on it. */
function markedNote(context: Context, from: number, to: number, note: string | undefined): string | undefined {
  const omitted = interventionsIn(context, from, to).length - MARKERS;
  return omitted > 0 ? [note, context.format.tn('chart.markers_omitted', omitted)].filter(Boolean).join(' ') : note;
}

function markers(context: Context, from: number, to: number): NonNullable<ChartSpec['markers']> {
  const { format } = context;
  return interventionsIn(context, from, to)
    .slice(-MARKERS)
    .map((item) => ({
      at: item.time, label: `${format.date(item.time)} ${format.t(`interventions.type.${item.type}`)}`, short: format.date(item.time),
    }));
}

/** null without a single value to draw. */
function timeChart(context: Context, options: TimeChartOptions): ChartSpec | null {
  const { data, format } = context;
  const series = options.window?.series ?? (options.relevant ? data.relevant : data.series);
  const from = options.window?.from ?? data.start;
  const to = options.window?.to ?? data.end;
  const lists: Point[][] = [];
  const drawn: ChartSeries[] = [];
  let coverage = 0;
  let points = 0;
  for (const line of options.lines) {
    const own = series.points(line.metric);
    const list = options.daily ? dailyPoints(own, data.zone) : own;
    if (list.length === 0) continue;
    const quantity = QUANTITIES[line.metric];
    lists.push(list);
    points += list.length;
    coverage = Math.max(coverage, options.window
      ? Math.min(1, options.window.covered(line.metric) / Math.max(1, to - from))
      : metricShare(context, line.metric));
    drawn.push({
      ...lineSeries(line.label, list, {
        // a binned line is a median: its band keeps the peaks and the troughs, on a line alone
        // (bands on one another hide each other)
        envelope: line.envelope ?? (options.lines.length === 1 && !line.step && (options.daily || series.binMs > 0)),
        convert: quantity ? (value) => format.convert(value, quantity) : undefined,
      }),
      axis: line.axis,
      step: line.step,
    });
  }
  if (drawn.length === 0) return null;
  // flow and speed are only read while the pump runs: its pauses are no missing data
  if (!options.daily && options.lines.some((line) => line.metric === 'flow' || line.metric === 'pumpSpeed')) {
    lists.push(series.points('waterOut'), series.points('waterIn'));
  }
  // nor is a season without heating: a hole is where nothing at all was read
  let holes = lists;
  if (options.relevant && !options.window) {
    holes = (['pressure', 'waterOut', 'waterIn', 'outdoor'] as const).map((metric) => {
      const all = data.series.points(metric);
      return options.daily ? dailyPoints(all, data.zone) : all;
    });
  }
  const fromBuckets = options.window?.fromBuckets ?? data.days.some((day) => day.basis !== 'minute');
  const hasReadings = options.window ? !options.window.fromBuckets : data.days.some((day) => day.basis === 'minute');
  return {
    title: options.title,
    unit: options.unit,
    x: { kind: 'time', from, to },
    series: drawn,
    y: options.y,
    y2: options.y2,
    thresholds: options.thresholds,
    bands: options.bands,
    markers: [...markers(context, from, to), ...options.marks ?? []],
    gaps: holesOf(holes, from, to),
    meta: {
      source: options.window ? sourceLabel(context, new Set([options.window.fromBuckets ? 'quarter' : 'minute'])) : sourceLabel(context, basisOf(context)),
      period: from === data.start && to === data.end
        ? `${format.day(data.period.from)} – ${format.date(data.end - 1)}`
        : `${format.dateTime(from)} – ${format.dateTime(to)}`,
      resolution: options.daily && !drawn.some((item) => item.envelope) ? format.tr('resolution.day_median')
        : resolutionLabel(context, options.daily ? DAY : series.binMs, fromBuckets, hasReadings),
      points,
      coverage,
      rating: rating(context, coverage),
      exclusions: exclusions(context),
    },
    note: markedNote(context, from, to, options.note),
  };
}

interface DailyLine {
  label: string;
  value: (day: DayStats) => number | null;
  style: 'line' | 'bars';
}

/** One value a day on the time axis; a day without it has no point. */
function dailyChart(context: Context, title: string, unit: string, lines: readonly DailyLine[], note?: string): ChartSpec | null {
  const { data, format } = context;
  const drawn = lines.map((line): ChartSeries => {
    const points: [number, number | null][] = [];
    let previous: number | null = null;
    for (const day of data.days) {
      const value = line.value(day);
      if (value === null) continue;
      if (line.style === 'line' && previous !== null && day.noon - previous > 1.5 * DAY) points.push([(day.noon + previous) / 2, null]);
      points.push([day.noon, Math.round(value * 100) / 100]);
      previous = day.noon;
    }
    return {
      label: line.label, points, maxGap: line.style === 'line' ? 1.5 * DAY : null, style: line.style,
    };
  });
  const points = drawn.reduce((sum, series) => sum + series.points.filter((point) => point[1] !== null).length, 0);
  if (points === 0) return null;
  const total = daysBetween(data.period.from, data.period.to < data.today ? data.period.to : data.today).length;
  const have = data.days.filter((day) => lines.some((line) => line.value(day) !== null)).length;
  const from = data.zone.startOf(data.period.from);
  const to = data.zone.startOf(addDays(data.period.to < data.today ? data.period.to : data.today, 1));
  return {
    title,
    unit,
    x: { kind: 'time', from, to },
    series: drawn.filter((series) => series.points.length > 0),
    markers: markers(context, from, to),
    meta: {
      source: sourceLabel(context, basisOf(context)),
      period: `${format.day(data.period.from)} – ${format.date(data.end - 1)}`,
      resolution: format.tr('resolution.day_total'),
      points,
      coverage: total > 0 ? have / total : null,
      rating: total > 0 ? rating(context, have / total) : undefined,
      exclusions: exclusions(context),
    },
    note: markedNote(context, from, to, note),
  };
}

function scatterChart(
  context: Context,
  title: string,
  unit: string,
  x: { label: string; quantity?: Quantity },
  quantity: Quantity | undefined,
  lines: readonly { label: string; points: readonly (readonly [number, number])[] }[],
  count: number,
  coverage: number | null,
  note?: string,
): ChartSpec | null {
  const { data, format } = context;
  if (lines.every((line) => line.points.length === 0)) return null;
  const convert = (value: number, as?: Quantity) => (as ? format.convert(value, as) : value);
  return {
    title,
    unit,
    x: { kind: 'linear', label: x.label },
    series: lines.filter((line) => line.points.length > 0).map((line) => ({
      label: line.label,
      style: 'points' as const,
      maxGap: null,
      points: line.points.map(([a, b]) => [convert(a, x.quantity), convert(b, quantity)] as const),
    })),
    meta: {
      source: sourceLabel(context, basisOf(context)),
      period: `${format.day(data.period.from)} – ${format.date(data.end - 1)}`,
      resolution: resolutionLabel(context, 0, data.days.some((day) => day.basis !== 'minute'), data.days.some((day) => day.basis === 'minute')),
      points: count,
      coverage,
      rating: coverage === null ? undefined : rating(context, coverage),
      exclusions: exclusions(context),
    },
    note,
  };
}

function categoryChart(
  context: Context,
  title: string,
  unit: string,
  categories: readonly string[],
  label: string,
  values: readonly (number | null)[],
  count: number,
): ChartSpec | null {
  const { data, format } = context;
  if (values.every((value) => value === null || value === 0)) return null;
  return {
    title,
    unit,
    x: { kind: 'category', categories },
    series: [{
      label, style: 'bars', maxGap: null, points: values.map((value, i) => [i, value] as const),
    }],
    meta: {
      source: format.tr('source.statistics'),
      period: `${format.day(data.period.from)} – ${format.date(data.end - 1)}`,
      resolution: format.tr('resolution.period'),
      points: count,
      coverage: context.coverage,
      rating: rating(context, context.coverage),
      exclusions: exclusions(context),
    },
  };
}

/** `half`: beside the next half chart, when one follows. */
const chartBlocks = (chart: ChartSpec | null, missing?: string, half = false): Block[] => {
  if (chart) return [{ kind: 'chart', chart: { height: half ? HALF_CHART : ANNEX_CHART, ...chart }, half }];
  return missing ? [{ kind: 'paragraph', text: missing, small: true }] : [];
};

const noData = (context: Context, title: string) => context.format.tr('no_data_for', { title });

const flowThreshold = (context: Context, min: number): Pick<TimeChartOptions, 'thresholds'> => ({
  thresholds: [{
    value: context.format.convert(min, 'flow'),
    label: context.format.tr('threshold.flow_min', { value: context.format.value(min, 'flow')! }),
  }],
});

function pressureThresholds(context: Context): { thresholds?: ChartSpec['thresholds']; bands?: ChartSpec['bands'] } {
  const { limits, format } = context;
  if (!limits.pressureRange) return {};
  const threshold = (value: number | null, key: 'pressure_min' | 'pressure_max', limit: LimitKey) => {
    if (value === null) return [];
    const reference = referenceById(limits.profile.references[limit] ?? '');
    return [{
      value: format.convert(value, 'pressure'),
      label: format.tr(`threshold.${key}`, { value: format.value(value, 'pressure')!, page: reference?.page ?? '–' }),
    }];
  };
  const low = referenceById('iom.pressure_recommended_min')?.value;
  const high = referenceById('iom.pressure_recommended_max')?.value;
  return {
    thresholds: [
      ...threshold(limits.pressureRange.min, 'pressure_min', 'pressureMinBar'),
      ...threshold(limits.pressureRange.max, 'pressure_max', 'pressureMaxBar'),
    ],
    bands: typeof low === 'number' && typeof high === 'number'
      ? [{ from: format.convert(low, 'pressure'), to: format.convert(high, 'pressure'), label: format.tr('threshold.pressure_yearly') }]
      : undefined,
  };
}

/** Readings and 15 minute buckets as the series of a window. */
function seriesOf(context: Context, samples: readonly Sample[], buckets: readonly QuarterBucket[], from: number, to: number): Window {
  const { data } = context;
  const interval = samples.length > 1 ? intervalOf(samples.map((sample) => sample.time), data.intervalMs) : data.intervalMs;
  const series = new SeriesCollector(from, binFor(to - from), data.zone, interval);
  const all = [
    ...samples.map((sample) => ({ time: sample.time, sample, bucket: null })),
    ...buckets.map((bucket) => ({ time: bucket.time + BUCKET_MS / 2, sample: null, bucket })),
  ].sort((a, b) => a.time - b.time);
  for (const item of all) {
    if (item.sample) series.addSample(item.sample);
    else series.addBucket(item.bucket!);
  }
  const quarter = buckets.length > 0 ? bucketInterval(buckets) : 0;
  return {
    series,
    from,
    to,
    fromBuckets: samples.length === 0 && buckets.length > 0,
    covered: (metric) => coveredTime(samples.filter((sample) => sampleValue(sample, metric) !== null
      || ((metric === 'flow' || metric === 'pumpSpeed') && sample.pumpRunning === false)).map((sample) => sample.time), interval)
      + buckets.reduce((sum, bucket) => sum + (bucketValue(bucket, metric) ? bucketCovered(bucket, quarter) : 0), 0),
  };
}

/** The readings of a window as a series of their own. */
async function windowSeries(context: Context, from: number, to: number) {
  const { sources, data } = context;
  const { samples, buckets } = await readWindow(sources, data.zone, data.journal, from, to);
  return { window: seriesOf(context, samples, buckets, from, to), samples, buckets };
}

/* Events. */

interface EventGroup {
  latest: MonitoringEvent;
  level: number;
  first: number;
  last: number;
  observedMs: number;
  occurrences: number;
  /** Start of every episode kept. */
  starts: number[];
}

function eventGroups(events: readonly MonitoringEvent[]): EventGroup[] {
  const groups = new Map<string, EventGroup>();
  for (const event of [...events].sort((a, b) => a.firstSeen - b.firstSeen)) {
    const starts = event.episodes.length > 0 ? event.episodes.map((episode) => episode.start) : [event.firstSeen];
    const group = groups.get(event.code);
    if (!group) {
      groups.set(event.code, {
        latest: event,
        level: event.level,
        first: event.firstSeen,
        last: event.lastSeen,
        observedMs: event.observedMs,
        occurrences: event.occurrences,
        starts,
      });
      continue;
    }
    group.latest = event.lastSeen >= group.latest.lastSeen ? event : group.latest;
    group.level = Math.min(group.level, event.level);
    group.last = Math.max(group.last, event.lastSeen);
    group.observedMs += event.observedMs;
    group.occurrences += event.occurrences;
    group.starts.push(...starts);
  }
  return [...groups.values()].sort((a, b) => a.level - b.level || b.last - a.last);
}

/* Priorities. */

interface Finding {
  level: 1 | 2 | 3 | 4;
  score: number;
  time: number;
  title: string;
  fact: string;
  date?: string;
  duration?: string;
  value?: string;
  reference: string;
  state: string;
  hypothesis?: string;
  check: string;
  /** Short lines for the technician's list. */
  checks: string[];
  /** The metric the finding is about, to choose a chart. */
  metric?: Metric;
  window?: { from: number; to: number };
}

const PRIORITY_OF: Readonly<Record<1 | 2 | 3 | 4, Priority>> = {
  1: 'high', 2: 'medium', 3: 'low', 4: 'info',
};

const score = (level: number, open: boolean, occurrences: number, observedMs: number, confidence: string) => (
  (5 - level) * 100 + (open ? 30 : 0) + Math.min(occurrences, 10) * 3 + Math.min(observedMs / HOUR, 24)
  + ({ high: 10, medium: 5, low: 0 }[confidence] ?? 0));

const EVENT_METRICS: Readonly<Record<string, Metric>> = {
  pressure_low: 'pressure',
  pressure_drop: 'pressure',
  pressure_high: 'pressure',
  pressure_trend: 'pressure',
  'alarm:83': 'pressure',
  'alarm:84': 'pressure',
  circulation: 'flow',
  flow_trend: 'flow',
  'alarm:70': 'flow',
  short_cycling: 'compressorHz',
  no_heat: 'deltaT',
  slow_heating: 'waterOut',
  dhw_cold: 'dhw',
  discharge_high: 'discharge',
  defrost_long: 'outdoor',
  defrost_frequent: 'outdoor',
  backup_heater: 'outdoor',
};

const metricOf = (event: MonitoringEvent): Metric => {
  const alarm = alarmNumber(event);
  return EVENT_METRICS[alarm === null ? event.code : `alarm:${alarm}`] ?? 'waterOut';
};

function eventFinding(context: Context, event: MonitoringEvent): Finding {
  const { format } = context;
  const alarm = event.code.startsWith('alarm:');
  const value = eventValue(context, event);
  const checks = eventChecks(context, event);
  const fact = alarm
    ? `${eventDescription(context, event).replace(/\.$/, '')} (${format.tn('priority.seen_inline', event.occurrences)})`
    : format.tn('priority.seen', event.occurrences);
  return {
    level: event.level,
    score: score(event.level, isOpen(event), event.occurrences, event.observedMs, event.confidence),
    time: event.lastSeen,
    title: eventTitle(context, event),
    fact,
    date: event.firstSeen === event.lastSeen
      ? format.dateTime(event.firstSeen) : `${format.dateTime(event.firstSeen)} – ${format.dateTime(event.lastSeen)}`,
    // under a minute there is no duration to tell
    duration: event.observedMs >= MINUTE ? format.tr('priority.observed', { duration: format.duration(event.observedMs) }) : undefined,
    value: value ?? undefined,
    reference: eventReference(context, event),
    state: eventState(context, event),
    hypothesis: event.cause ? format.t(event.cause) : undefined,
    check: checks,
    checks: alarm ? [checks] : event.checks.map((key) => checkText(context, key)),
    metric: metricOf(event),
    window: { from: event.firstSeen, to: event.lastSeen },
  };
}

function derivedFindings(context: Context): Finding[] {
  const {
    format, summary, limits, events, data,
  } = context;
  const { tr, t } = format;
  const findings: Finding[] = [];
  const has = (...codes: string[]) => events.some((event) => codes.includes(event.code));
  const checksOf = (check: string, count: number) => Array.from({ length: count }, (_, i) => tr(`action.${check}.${i + 1}`));

  const intervals = new Map(data.days.map((day) => [day.day, day.intervalMs]));
  // one reading may be a glitch: a pressure out of range counts when two readings hold it
  const confirmed = (item: { start: number; minutes: number }) => (
    item.minutes * MINUTE > 1.5 * (intervals.get(data.zone.dayOf(item.start)) ?? data.intervalMs));
  const excursions = (
    list: PeriodSummary['hydraulic']['pressureRange']['episodes'],
    side: 'below' | 'above',
    key: 'pressure_below' | 'pressure_above' | 'flow_below',
    quantity: Quantity,
    limit: number,
    limitKey: LimitKey,
    check: [string, number],
    metric: Metric,
  ) => {
    const own = list.filter((item) => item.side === side);
    const total = own.reduce((sum, item) => sum + item.minutes, 0) * MINUTE;
    // flow dips at starts and defrosts: only a lasting one is worth the visit
    if (own.length === 0 || (key === 'flow_below' && total < 30 * MINUTE)) return;
    const extreme = side === 'below' ? Math.min(...own.map((item) => item.extreme)) : Math.max(...own.map((item) => item.extreme));
    const reference = referenceById(limits.profile.references[limitKey] ?? '');
    const latest = data.latest[metric]?.value;
    const still = latest !== undefined && (side === 'below' ? latest < limit : latest > limit);
    const checks = checksOf(...check);
    findings.push({
      level: 2,
      score: score(2, still, own.length, total, 'high'),
      time: own[own.length - 1]!.end,
      title: tr(`priority.${key}`),
      fact: format.tn('priority.excursions', own.length),
      date: `${format.dateTime(own[0]!.start)} – ${format.dateTime(own[own.length - 1]!.end)}`,
      duration: tr('priority.observed', { duration: format.duration(total) }),
      value: format.value(extreme, quantity)!,
      reference: tr('reference.document', {
        value: format.value(limit, quantity)!, document: reference?.document ?? '–', page: reference?.page ?? '–',
      }),
      state: tr(still ? 'priority.still' : 'priority.not_last'),
      check: checks.join('. '),
      checks,
      metric,
      window: { from: own[0]!.start, to: own[own.length - 1]!.end },
    });
  };
  const pressureOut = [...(summary?.hydraulic.pressureRange.episodes ?? []).filter(confirmed), ...data.pressureOutside]
    .sort((a, b) => a.start - b.start);
  if (limits.pressureRange?.min != null && !has('pressure_low')) {
    excursions(pressureOut, 'below', 'pressure_below', 'pressure', limits.pressureRange.min, 'pressureMinBar', ['pressure_low', 3], 'pressure');
  }
  if (limits.pressureRange?.max != null && !has('pressure_high')) {
    excursions(pressureOut, 'above', 'pressure_above', 'pressure', limits.pressureRange.max, 'pressureMaxBar', ['pressure_high', 2], 'pressure');
  }
  if (summary) {
    const { flowRange } = summary.hydraulic;
    // an alarm or a detection about the flow already tells it
    if (limits.flowRange?.min != null && !events.some((event) => metricOf(event) === 'flow')) {
      excursions(flowRange.episodes, 'below', 'flow_below', 'flow', limits.flowRange.min, 'flowMinLpm', ['circulation', 3], 'flow');
    }
    const cycling = summary.shortCycling;
    if (cycling.length > 0 && !has('short_cycling')) {
      const total = cycling.reduce((sum, item) => sum + item.end - item.start, 0);
      const checks = checksOf('short_cycling', 2);
      findings.push({
        level: 3,
        score: score(3, false, cycling.length, total, 'medium'),
        time: cycling[cycling.length - 1]!.end,
        title: t('health.short_cycling.title'),
        fact: format.tn('priority.short_cycling', cycling.length, { starts: cycling.reduce((sum, item) => sum + item.starts, 0) }),
        date: `${format.dateTime(cycling[0]!.start)} – ${format.dateTime(cycling[cycling.length - 1]!.end)}`,
        duration: tr('priority.hours_concerned', { duration: format.duration(total) }),
        value: tr('priority.median_run', { n: format.number(median(cycling.map((item) => item.medianRunMinutes))!) }),
        reference: tr('reference.application'),
        state: tr('priority.history'),
        hypothesis: t('monitoring.cause.short_cycling'),
        check: checks.join('. '),
        checks,
        metric: 'compressorHz',
        window: { from: cycling[0]!.start, to: cycling[cycling.length - 1]!.end },
      });
    }
    const long = summary.defrost.longObservations;
    if (long.length > 0 && !has('defrost_long')) {
      const checks = checksOf('defrost_long', 2);
      findings.push({
        level: 4,
        score: score(4, false, long.length, 0, 'low'),
        time: long[long.length - 1]!.end,
        title: t('health.defrost_long.title'),
        fact: format.tn('priority.long_defrosts', long.length),
        date: format.dateTime(long[long.length - 1]!.start),
        value: format.duration(Math.max(...long.map((item) => item.minutes)) * MINUTE),
        reference: tr('reference.application'),
        state: tr('priority.history'),
        check: checks.join('. '),
        checks,
      });
    }
  }
  // alarms seen in the readings that no record of the app holds
  for (const alarm of data.alarms) {
    if (has(`alarm:${alarm.code}`)) continue;
    const known = catalogued(context, alarm.code);
    const still = data.last?.alarmCode === alarm.code;
    const check = known?.text.checks ?? tr('event.check_manual');
    findings.push({
      level: 2,
      score: score(2, still, alarm.episodes, alarm.last - alarm.first, 'high'),
      time: alarm.last,
      title: tr('event.alarm', { code: displayCode(alarm.code) }),
      fact: alarmMeaning(context, known?.text.meaning, alarm.text),
      date: `${format.dateTime(alarm.first)} – ${format.dateTime(alarm.last)}`,
      duration: format.tn('priority.episodes', alarm.episodes),
      reference: known ? tr('reference.alarm', { document: known.entry.sources[0]!.document, page: known.entry.sources[0]!.page })
        : t('monitoring.origin.MANUFACTURER_ALARM'),
      state: tr(still ? 'priority.still' : 'priority.not_last'),
      check,
      checks: [check],
      metric: 'waterOut',
      window: { from: alarm.first, to: alarm.last },
    });
  }
  return findings;
}

function lastMaintenance(context: Context): string | null {
  const declared = context.sources.unitProfile.lastMaintenance;
  const written = context.interventions.filter((item) => item.type === 'annual_maintenance').pop();
  const fromList = written ? context.data.zone.dayOf(written.time) : null;
  return [declared, fromList].filter((day): day is string => Boolean(day)).sort().pop() ?? null;
}

/** What is always worth looking at, when the data show little. */
function standingFindings(context: Context, others: number): Finding[] {
  const { format, data } = context;
  const { tr } = format;
  const findings: Finding[] = [];
  const done = lastMaintenance(context);
  const interval = tr('reference.yearly');
  const overdue = done !== null && done < addDays(data.today, -365);
  if (done === null || overdue) {
    findings.push({
      level: overdue ? 3 : 4,
      score: score(overdue ? 3 : 4, false, 1, 0, 'high'),
      time: 0,
      title: tr('priority.maintenance'),
      fact: overdue ? tr('priority.maintenance_overdue', { date: format.day(done!) }) : tr('priority.maintenance_unknown'),
      reference: interval,
      state: tr(overdue ? 'priority.to_plan' : 'priority.to_check'),
      check: tr('priority.maintenance_check'),
      checks: [],
    });
  }
  if (others + findings.length < 3 && data.latest.pressure) {
    const { value, time } = data.latest.pressure;
    findings.push({
      level: 4,
      score: 3,
      time: 0,
      title: tr('priority.pressure_reading'),
      fact: tr('priority.last_reading', { value: format.value(value, 'pressure')! }),
      date: format.dateTime(time),
      reference: context.limits.pressureRange ? tr('reference.yearly_pressure') : tr('reference.application'),
      state: tr('priority.to_check'),
      check: tr('check.pressure_gauge'),
      checks: [],
      metric: 'pressure',
    });
  }
  if (others + findings.length < 3 && context.coverage < GOOD_COVERAGE) {
    findings.push({
      level: 4,
      score: 2,
      time: 0,
      title: tr('priority.coverage'),
      fact: tr('priority.coverage_fact', { coverage: format.percent(context.coverage) }),
      reference: tr('reference.application'),
      state: tr('priority.to_check'),
      check: tr('priority.coverage_check'),
      checks: [],
    });
  }
  return findings;
}

/** One event a code for the priorities, with all its occurrences. */
const merged = (events: readonly MonitoringEvent[]): MonitoringEvent[] => eventGroups(events).map((group) => ({
  ...group.latest,
  state: events.find((event) => event.code === group.latest.code && isOpen(event))?.state ?? group.latest.state,
  level: group.level as MonitoringEvent['level'],
  firstSeen: group.first,
  lastSeen: group.last,
  observedMs: group.observedMs,
  occurrences: group.occurrences,
}));

function findingsOf(context: Context): Finding[] {
  const seen = [...merged(context.events).map((event) => eventFinding(context, event)), ...derivedFindings(context)];
  return [...seen, ...standingFindings(context, seen.length)]
    .sort((a, b) => b.score - a.score || b.time - a.time || a.title.localeCompare(b.title));
}

function priorityItems(findings: readonly Finding[]): Block {
  return {
    kind: 'items',
    compact: true,
    items: findings.map((item): Item => ({
      title: item.title,
      priority: PRIORITY_OF[item.level],
      fact: item.fact,
      date: item.date,
      duration: item.duration,
      value: item.value,
      reference: item.reference,
      state: item.state,
      hypothesis: item.hypothesis,
      check: item.check,
    })),
  };
}

/* The first two pages. */

function modelFacts(context: Context): { name: string; short: string; facts: { key: string; value: string | null }[] } {
  const { sources, format } = context;
  const { tr, t } = format;
  const { unitProfile } = sources;
  const profile = profileById(unitProfile.profileId);
  const generic = !profile || profile.generic;
  const name = generic ? t('manufacturer.profile.generic') : profileName(profile, format.decimal === ',' ? ',' : '.');
  const confirmed = unitProfile.status === 'confirmed' && !generic;
  const reference = (typed: string | null, refs: readonly string[] | undefined) => {
    if (typed) return tr('fact.typed', { value: sanitizeText(typed, 40) ?? '' });
    return confirmed && refs?.length ? refs.join(' / ') : null;
  };
  let power: string | null = null;
  if (!generic && profile.nominalKw !== null) {
    power = `${format.number(profile.nominalKw)} kW · ${profile.refrigerant ?? '–'}`;
    if (!confirmed) power = tr('fact.to_confirm', { value: power });
  }
  return {
    name,
    short: generic ? tr('file.generic') : name,
    facts: [
      { key: tr('fact.model'), value: `${name} — ${tr(`status.${generic ? 'generic' : unitProfile.status}`)}` },
      { key: tr('fact.power'), value: power },
      { key: tr('fact.indoor'), value: reference(unitProfile.indoorRef, generic ? undefined : profile.indoorRefs) },
      { key: tr('fact.outdoor'), value: reference(unitProfile.outdoorRef, generic ? undefined : profile.outdoorRefs) },
    ],
  };
}

const activeAlarms = (context: Context): number => {
  const codes = new Set(context.events
    .filter((event) => isOpen(event) && event.origin === 'MANUFACTURER_ALARM')
    .map((event) => event.nativeCode));
  const last = context.data.last?.alarmCode;
  if (last !== undefined && last !== null && last > 0) codes.add(last);
  return codes.size;
};

function currentCards(context: Context): KpiCard[] {
  const { data, format, limits } = context;
  const { tr } = format;
  const hasData = data.days.length > 0;
  const alarms = activeAlarms(context);
  const reading = (metric: Metric) => {
    const latest = data.latest[metric];
    return latest ? { value: latest.value, note: tr('kpi.at', { date: format.dateTime(latest.time) }) } : null;
  };
  const pressure = reading('pressure');
  const dhw = reading('dhw');
  const range = limits.pressureRange;
  const out = pressure !== null && range !== null
    && ((range.min !== null && pressure.value < range.min) || (range.max !== null && pressure.value > range.max));
  return [
    {
      label: tr('kpi.alarms'),
      value: hasData || context.events.length > 0 ? format.number(alarms, 0) : null,
      note: alarms > 0 ? tr('kpi.alarms_seen') : tr('kpi.alarms_none'),
      state: alarms > 0 ? { level: 'act', label: tr('kpi.alarms_act') } : undefined,
    },
    {
      label: tr('kpi.pressure'),
      value: pressure ? format.plain(pressure.value, 'pressure') : null,
      unit: format.symbol('pressure'),
      note: pressure?.note,
      state: out ? { level: 'act', label: tr('kpi.out_of_range') } : undefined,
    },
    {
      label: tr('kpi.dhw'),
      value: dhw ? format.plain(dhw.value, 'temperature') : null,
      unit: format.symbol('temperature'),
      note: dhw?.note,
    },
  ];
}

async function pressureBlocks(context: Context, findings: readonly Finding[]): Promise<Block[]> {
  const { data, format } = context;
  const { tr } = format;
  const event = findings.find((item) => item.metric === 'pressure' && item.window);
  let window: TimeChartOptions['window'];
  // the whole period says so itself, in the chart's facts
  let note: string | undefined;
  if (event?.window) {
    const from = Math.max(data.start, event.window.from - DAY);
    const to = Math.min(data.end, event.window.to + DAY);
    // a short stretch of a long period is drawn from the readings themselves
    if (to > from && to - from <= 4 * DAY && to - from < data.end - data.start) {
      ({ window } = await windowSeries(context, from, to));
      note = tr('chart.pressure_event', { title: event.title });
    }
  }
  const title = tr('chart.pressure');
  let chart = timeChart(context, {
    title,
    unit: format.symbol('pressure'),
    lines: [{ metric: 'pressure', label: tr('series.pressure'), envelope: true }],
    window,
    note,
    ...pressureThresholds(context),
  });
  // an event older than the readings kept leaves its window empty
  if (!chart && window) {
    chart = timeChart(context, {
      title, unit: format.symbol('pressure'), lines: [{ metric: 'pressure', label: tr('series.pressure'), envelope: true }], ...pressureThresholds(context),
    });
  }
  return chartBlocks(chart && { ...chart, ...FRONT_CHART }, noData(context, title));
}

function variationBlocks(context: Context): Block[] {
  const {
    format, data, summary, limits, coverage,
  } = context;
  // short: what explains the pressure chart; flow, cycles and energy have the second page
  const alarms = activeAlarms(context);
  const sentences = [
    // no alarm is already said by its card
    ...alarms > 0 || data.days.length === 0 ? alarmComments(format, alarms, data.days.length > 0) : [],
    ...pressureComments(format, {
      days: data.days,
      coverage,
      correlation: data.withinDay,
      statisticsDays: data.days.filter((day) => day.basis !== 'quarter').length,
      summaryMinutes: data.pressureOutside.reduce((sum, item) => sum + item.minutes, 0),
      interventions: context.within.map((item) => ({ day: data.zone.dayOf(item.time), label: format.t(`interventions.type.${item.type}`) })),
      range: limits.pressureRange ? summary?.hydraulic.pressureRange ?? null : null,
      limits: limits.pressureRange,
    }).slice(0, 3),
    ...coverageComments(format, coverage, data.days.length).slice(0, 1),
  ];
  return [
    { kind: 'heading', text: format.tr('heading.variations') },
    { kind: 'paragraph', text: sentences.map((sentence) => `• ${sentence}`).join('\n'), compact: true },
  ];
}

function technicianChecks(context: Context, findings: readonly Finding[]): string[] {
  const { tr } = context.format;
  const own = findings.flatMap((item) => item.checks.slice(0, 2));
  return [...new Set([...own.slice(0, 3), tr('check.pressure_gauge'), tr('check.filter'), tr('check.safety_valve'), tr('check.leaks')])]
    .slice(0, CHECKLIST_LINES);
}

function noteBlocks(context: Context): Block[] {
  const { request, format } = context;
  const blocks: Block[] = [];
  for (const [key, text] of [['user_note', userText(request.note, MAX_NOTE)], ['technician_note', userText(request.technicianNote, MAX_NOTE)]] as const) {
    // the label opens the paragraph: short notes then hold on the second page
    if (text) blocks.push({ kind: 'paragraph', text: `${format.tr(`heading.${key}`)}${format.t('report.render.colon')}${text}`, compact: true });
  }
  return blocks;
}

interface Representative {
  day: string;
  reason: string;
}

/** `notable`: a day with short cycles comes first; else a usual day. */
function representativeDay(context: Context, notable = true): Representative | null {
  const { data, format } = context;
  const { tr } = format;
  const minute = data.days.filter((day) => day.basis === 'minute');
  if (minute.length === 0) {
    const latest = data.days.filter((day) => day.basis !== 'digest').pop();
    return latest ? { day: latest.day, reason: tr('window.buckets') } : null;
  }
  const whole = minute.filter((day) => day.readings >= 0.8 * (DAY / day.intervalMs));
  const candidates = whole.length > 0 ? whole : minute;
  const cycling = candidates.filter((day) => notable && day.shortCycling > 0)
    .sort((a, b) => b.shortCycling - a.shortCycling || (b.starts ?? 0) - (a.starts ?? 0) || b.day.localeCompare(a.day))[0];
  if (cycling) return { day: cycling.day, reason: tr('window.short_cycling') };
  const running = candidates.filter((day) => (day.runningHours ?? 0) > 0);
  if (running.length > 0) {
    const middle = median(running.map((day) => day.starts ?? 0))!;
    const day = [...running].sort((a, b) => Math.abs((a.starts ?? 0) - middle) - Math.abs((b.starts ?? 0) - middle) || b.day.localeCompare(a.day))[0]!;
    return { day: day.day, reason: tr('window.median_starts', { starts: day.starts ?? 0 }) };
  }
  // no space heating: the compressor may still have made hot water, or cooled
  const busy = candidates.filter((day) => (day.duty ?? 0) > 0).sort((a, b) => b.duty! - a.duty! || b.day.localeCompare(a.day))[0];
  if (busy) return { day: busy.day, reason: tr('window.hot_water') };
  const most = [...candidates].sort((a, b) => b.readings - a.readings || b.day.localeCompare(a.day))[0]!;
  return { day: most.day, reason: tr('window.most_readings') };
}

const TEMPERATURE_PAIRS = 4;

function temperatureRows(context: Context): (string | null)[][] {
  const { data, format } = context;
  const metrics: Metric[] = [
    'outdoor', 'room', 'roomTarget', 'waterTarget', 'waterOut', 'waterIn', 'exchangerOut', 'dhw', 'dhwTarget', 'discharge',
    'pressure', 'flow', 'pumpSpeed', 'compressorHz', 'compressorA',
  ];
  const units: Partial<Record<Metric, string>> = { compressorHz: 'Hz', compressorA: 'A' };
  const latestTime = data.last?.time ?? Math.max(0, ...Object.values(data.latest).map((item) => item.time));
  const cells = metrics.flatMap((metric) => {
    const latest = data.latest[metric];
    if (!latest) return [];
    const quantity = QUANTITIES[metric];
    let value: string;
    if (quantity) value = format.value(latest.value, quantity)!;
    else if (metric === 'pumpSpeed') value = format.percentOf(format.number(latest.value, 0));
    else value = `${format.number(latest.value, 0)}\u00a0${units[metric]!}`;
    // an older value is shown with its own time, never as the last reading's; a temperature
    // moves slowly, the rest within minutes
    const slow = quantity === 'temperature';
    const old = latestTime - latest.time > (slow ? HOUR : 5 * MINUTE) ? ` (${format.dateTime(latest.time)})` : '';
    return [[format.tr(`series.${metric}`), `${value}${old}`]];
  });
  const rows: (string | null)[][] = [];
  for (let i = 0; i < cells.length; i += TEMPERATURE_PAIRS) {
    rows.push(Array.from({ length: TEMPERATURE_PAIRS }, (_, j) => cells[i + j] ?? ['', '']).flat());
  }
  return rows;
}

function energyEntries(context: Context): { key: string; value: string | null }[] {
  const { format, summary, data } = context;
  const { tr, t } = format;
  const energy = summary?.energy.csnet;
  const usable = energy && energy.days > 0 ? energy : null;
  const excluded = energy ? Object.entries(energy.excludedDays).filter(([, n]) => n > 0)
    .map(([reason, n]) => `${t(`analytics.energy_excluded.${reason}`)} (${format.number(n, 0)})`).join('; ') : '';
  const backup = summary?.dhw.backupHeater;
  return [
    { key: tr('energy.electricity'), value: usable ? `${format.number(usable.electricityKwh)}\u00a0kWh` : null },
    { key: tr('energy.heat'), value: usable ? `${format.number(usable.heatKwh)}\u00a0kWh` : null },
    { key: tr('energy.cop'), value: usable && usable.cop !== null ? format.number(usable.cop, 2) : null },
    { key: tr('energy.backup'), value: backup ? format.duration(backup.minutes * MINUTE) : null },
    {
      key: tr('energy.reliability'),
      value: usable
        ? [format.tn('energy.days', usable.days, { total: data.days.length }), excluded, tr('energy.counters')].filter(Boolean).join('. ')
        : tr('energy.none'),
    },
  ];
}

function reservations(context: Context): string[] {
  const { format, data, sources } = context;
  const { tr } = format;
  const list = [format.tn('reservation.coverage', data.days.length, { coverage: format.percent(context.coverage) })];
  const old = data.days.filter((day) => day.basis === 'digest').length;
  const buckets = data.days.filter((day) => day.basis === 'quarter').length;
  if (old > 0) list.push(format.tn('reservation.digest_days', old));
  if (buckets > 0) list.push(format.tn('reservation.quarter_days', buckets));
  if (!sources.journalEnabled) list.push(tr('reservation.journal_off'));
  if (data.staleReadings > 0) list.push(format.tn('exclusion.stale', data.staleReadings));
  list.push(tr('reservation.values'));
  return list;
}

function references(context: Context): string {
  const { tr } = context.format;
  const list = [tr('reference.manual_iom'), tr('reference.manual_sm')];
  if (!context.limits.profile.generic) list.push(tr('reference.manual_tc'));
  else list.push(tr('reference.not_confirmed'));
  return list.join('  ·  ');
}

/** The stretch of a day with the most compressor starts, then the most running. */
function busiestWindow(samples: readonly Sample[], from: number, to: number, maxGapMs: number) {
  const starts: number[] = [];
  const running: number[] = [];
  samples.forEach((sample, i) => {
    const on = runningOf(sample);
    if (on) running.push(sample.time);
    const previous = samples[i - 1];
    if (on && previous && runningOf(previous) === false && sample.time - previous.time <= maxGapMs) starts.push(sample.time);
  });
  const inside = (list: readonly number[], at: number) => list.filter((time) => time >= at && time < at + CYCLE_WINDOW).length;
  const best = { from, starts: inside(starts, from), running: inside(running, from) };
  for (let at = from + 30 * MINUTE; at + CYCLE_WINDOW <= to; at += 30 * MINUTE) {
    const found = { from: at, starts: inside(starts, at), running: inside(running, at) };
    if (found.starts > best.starts || (found.starts === best.starts && found.running > best.running)) Object.assign(best, found);
  }
  return { from: best.from, to: Math.min(to, best.from + CYCLE_WINDOW), starts: best.starts };
}

/** Some hours of one day, so that each cycle shows, and why that stretch. */
async function frequencyChart(context: Context): Promise<ChartSpec | null> {
  const { data, format } = context;
  const { tr } = format;
  const chosen = representativeDay(context);
  if (!chosen) return null;
  const from = data.zone.startOf(chosen.day);
  const to = Math.min(data.zone.startOf(addDays(chosen.day, 1)), data.end);
  const day = await windowSeries(context, from, to);
  let { window } = day;
  let note = chosen.reason;
  // 15 minute means hide the cycles: without readings the day is shown whole
  if (day.samples.length > 0) {
    const recorded = data.days.find((item) => item.day === chosen.day)?.intervalMs ?? data.intervalMs;
    const busy = busiestWindow(day.samples, from, to, Math.max(MINUTE_GAP, recorded * 1.5 + 5_000));
    const within = day.samples.filter((sample) => sample.time >= busy.from && sample.time < busy.to);
    window = seriesOf(context, within, [], busy.from, busy.to);
    note = `${note} ${format.tn('kpi.starts_note', busy.starts, { hours: format.number((busy.to - busy.from) / HOUR) })}.`;
  }
  const chart = timeChart(context, {
    title: tr('chart.frequency'), unit: 'Hz', lines: [{ metric: 'compressorHz', label: tr('series.compressorHz') }], window, note,
  });
  return chart && { ...chart, ...FRONT_CHART };
}

const speedSteps = (context: Context) => context.summary?.hydraulic.flowByPumpSpeed.filter((item) => item.label !== 'unknown') ?? [];

/** Long enough for the annex charts to hold one value a day. */
const isLong = (data: Collected): boolean => data.end - data.start > DAILY_STEPS_BEYOND;

/** Flow and pump speed over time, each on its own axis, the speed as steps. */
function flowPumpChart(context: Context): ChartSpec | null {
  const { data, format, limits } = context;
  const { tr, t } = format;
  const flow = format.symbol('flow');
  const steps = speedSteps(context)
    .map((item) => `${format.classLabel(item.label, '%')}${t('report.render.colon')}${format.plain(item.flow.median, 'flow')}`);
  const min = limits.flowRange?.min ?? null;
  const top = format.convert(data.series.points('flow').reduce((high, point) => Math.max(high, point.high), min ?? 0), 'flow');
  const chart = timeChart(context, {
    title: `${tr('series.flow')} / ${tr('series.pumpSpeed')}`,
    unit: flow,
    lines: [
      { metric: 'flow', label: `${tr('series.flow')} (${flow})`, envelope: true },
      {
        metric: 'pumpSpeed', label: `${tr('series.pumpSpeed')} (%)`, axis: 'right', step: true,
      },
    ],
    // room above the flow, so that the two lines do not sit on each other
    y: { min: 0, max: top > 0 ? niceStep((top * 1.6) / 4) * 4 : undefined },
    y2: { unit: '%', min: 0, max: 100 },
    daily: isLong(data),
    thresholds: min === null ? undefined : [{ value: format.convert(min, 'flow'), label: tr('threshold.flow_min', { value: format.value(min, 'flow')! }) }],
    note: steps.length > 0 ? `${tr('steps.median', { unit: flow })} — ${steps.join('  ·  ')}` : undefined,
  });
  return chart && { ...chart, ...FRONT_CHART };
}

async function cycleSection(context: Context): Promise<ReportSection> {
  const { data, format, summary } = context;
  const { tr } = format;
  const run = summary?.compressor.heating;
  const observed = run && run.observableHours > 0 ? run : null;
  const blocks: Block[] = [{
    kind: 'kpis',
    cards: [
      {
        label: tr('kpi.starts_per_hour'),
        value: observed?.startsPerObservableHour != null ? format.number(observed.startsPerObservableHour, 2) : null,
        note: observed ? format.tn('kpi.starts_note', observed.starts, { hours: format.number(observed.observableHours) }) : undefined,
      },
      {
        label: tr('kpi.median_run'),
        value: observed?.runMinutes.median != null ? format.number(observed.runMinutes.median) : null,
        unit: 'min',
        note: observed ? format.tn('kpi.runs_note', observed.completeRuns) : undefined,
      },
      {
        label: tr('kpi.outdoor'),
        value: data.outdoor.n > 0 ? format.plain(data.outdoor.sum / data.outdoor.n, 'temperature') : null,
        unit: format.symbol('temperature'),
      },
    ],
  }];

  blocks.push(...chartBlocks(await frequencyChart(context), noData(context, tr('chart.frequency'))));
  blocks.push(...chartBlocks(flowPumpChart(context), noData(context, `${tr('series.flow')} / ${tr('series.pumpSpeed')}`)));

  blocks.push({ kind: 'heading', text: tr('heading.energy') }, { kind: 'keyValues', entries: energyEntries(context), columns: 2 });

  const rows = temperatureRows(context);
  if (rows.length > 0) {
    blocks.push(
      { kind: 'heading', text: data.last ? tr('heading.temperatures_at', { date: format.dateTime(data.last.time) }) : tr('heading.temperatures') },
      {
        kind: 'table',
        columns: Array.from({ length: TEMPERATURE_PAIRS }, () => [
          { label: tr('table.measure'), width: 17 }, { label: tr('table.value'), width: 8, align: 'right' as const },
        ]).flat(),
        rows,
      },
    );
  }
  blocks.push(
    { kind: 'heading', text: tr('heading.reservations') },
    { kind: 'paragraph', text: reservations(context).map((line) => `• ${line}`).join('   '), compact: true },
    { kind: 'heading', text: tr('heading.references') },
    { kind: 'paragraph', text: references(context), small: true },
  );
  return {
    title: tr('section.cycles'), newPage: true, onePage: true, blocks,
  };
}

/* The sections of the detailed report. */

function statisticsTable(context: Context): Block {
  const { format, summary, limits } = context;
  const { tr } = format;
  const exchanger = summary?.thermal.exchangerRise;
  // the lowest and highest of every day, those only known by 15 minute summaries included
  const levels = context.data.days.flatMap((day) => (day.pressure ? [day.pressure] : []));
  const ends = (stats: Summary | undefined) => ({
    min: levels.length > 0 ? Math.min(...levels.map((level) => level.min)) : stats?.min,
    max: levels.length > 0 ? Math.max(...levels.map((level) => level.max)) : stats?.max,
  });
  const row = (
    label: string,
    stats: Summary | undefined,
    quantity: Quantity,
    range: PeriodSummary['hydraulic']['pressureRange'] | null,
    metric: Metric,
    extremes: { min?: number | null; max?: number | null } = stats ?? {},
  ) => {
    const show = (value: number | null | undefined) => (value === null || value === undefined ? '–' : format.plain(value, quantity)!);
    return [
      `${label} (${format.symbol(quantity)})`,
      show(extremes.min), show(extremes.max), show(stats?.mean), show(stats?.median), show(stats?.p10), show(stats?.p90),
      range && range.observedMinutes > 0 ? format.duration((range.belowMinutes + range.aboveMinutes) * MINUTE) : tr('table.no_range'),
      range && range.observedMinutes > 0 ? format.number(range.episodes.length, 0) : '–',
      rating(context, metricShare(context, metric)),
    ];
  };
  return {
    kind: 'table',
    columns: [
      { label: tr('table.measure'), width: 17 },
      { label: tr('table.min'), width: 7, align: 'right' },
      { label: tr('table.max'), width: 7, align: 'right' },
      { label: tr('table.mean'), width: 10, align: 'right' },
      { label: tr('table.median'), width: 9, align: 'right' },
      { label: 'P10', width: 7, align: 'right' },
      { label: 'P90', width: 7, align: 'right' },
      { label: tr('table.out_of_range'), width: 14, align: 'right' },
      { label: tr('table.episodes'), width: 9, align: 'right' },
      { label: tr('table.quality'), width: 12 },
    ],
    rows: [
      row(
        tr('series.pressure'),
        summary?.hydraulic.pressure,
        'pressure',
        limits.pressureRange ? summary?.hydraulic.pressureRange ?? null : null,
        'pressure',
        ends(summary?.hydraulic.pressure),
      ),
      row(tr('series.flow'), summary?.hydraulic.flow, 'flow', limits.flowRange ? summary?.hydraulic.flowRange ?? null : null, 'flow'),
      row(tr('series.deltaT'), exchanger, 'temperature_delta', null, 'deltaT'),
    ],
  };
}

/** What the data show about one subject, in sentences. */
const commentBlocks = (sentences: readonly string[]): Block[] => (
  sentences.length > 0 ? [{ kind: 'paragraph', text: sentences.map((sentence) => `• ${sentence}`).join('\n'), compact: true }] : []);

function hydraulicSection(context: Context, wholeShown: boolean): ReportSection {
  const { data, format } = context;
  const { tr } = format;
  const statisticsDays = data.days.filter((day) => day.basis !== 'quarter').length;
  const hotWater = context.limits.flowRange && data.dhwFlow.n >= 10
    ? [tr('comment.flow_dhw', { flow: format.value(histogramSummary(data.dhwFlow).median, 'flow')! })] : [];
  const blocks: Block[] = [
    statisticsTable(context),
    { kind: 'paragraph', text: tr('hydraulic.note'), small: true },
    ...statisticsDays < data.days.length
      ? [{ kind: 'paragraph' as const, text: tr('hydraulic.partial', { judged: statisticsDays, days: data.days.length }), small: true }] : [],
    ...commentBlocks([...flowComments(format, context.summary, context.coverage), ...hotWater]),
  ];
  const long = isLong(data);
  const time = (key: string, metric: Metric, unit: string, half: boolean, extra: Partial<TimeChartOptions> = {}) => {
    const title = tr(`chart.${key}`);
    blocks.push(...chartBlocks(timeChart(context, {
      title, unit, lines: [{ metric, label: tr(`series.${metric}`), envelope: metric !== 'pumpSpeed' }], daily: long, ...extra,
    }), noData(context, title), half));
  };
  if (wholeShown) blocks.push({ kind: 'paragraph', text: tr('hydraulic.pressure_above'), small: true });
  else time('pressure_full', 'pressure', format.symbol('pressure'), false, pressureThresholds(context));
  const title = tr('chart.pressure_return');
  blocks.push(...chartBlocks(scatterChart(
    context,
    title,
    format.symbol('pressure'),
    { label: `${tr('series.waterIn')} (${format.symbol('temperature')})`, quantity: 'temperature' },
    'pressure',
    [{ label: tr('series.pressure'), points: data.pressureReturn.points() }],
    data.pressureReturn.n,
    metricShare(context, 'pressure'),
  ), noData(context, title), true));
  const flowTitle = tr('chart.flow_pump');
  blocks.push(...chartBlocks(scatterChart(
    context,
    flowTitle,
    format.symbol('flow'),
    { label: tr('axis.pump') },
    'flow',
    [{ label: tr('series.flow'), points: data.flowPump.points() }],
    data.flowPump.n,
    metricShare(context, 'flow'),
  ), noData(context, flowTitle), true));
  const steps = speedSteps(context);
  if (steps.length > 0) {
    blocks.push({
      kind: 'table',
      columns: [
        { label: tr('steps.speed'), width: 30 },
        { label: tr('steps.median', { unit: format.symbol('flow') }), width: 25, align: 'right' },
        { label: tr('steps.spread'), width: 25, align: 'right' },
        { label: tr('steps.readings'), width: 20, align: 'right' },
      ],
      rows: steps.map((item) => [
        format.classLabel(item.label, '%'),
        format.plain(item.flow.median, 'flow'),
        `${format.plain(item.flow.p10, 'flow')} – ${format.plain(item.flow.p90, 'flow')}`,
        format.number(item.flow.n, 0),
      ]),
    });
  }
  const hotWaterOut = { relevant: true, note: tr('chart.note_not_dhw') };
  time('flow', 'flow', format.symbol('flow'), true, {
    ...hotWaterOut,
    ...context.limits.flowRange?.min != null ? flowThreshold(context, context.limits.flowRange.min) : {},
  });
  time('pump', 'pumpSpeed', '%', true, hotWaterOut);
  // across the exchanger, only established space heating compares
  time('delta', 'deltaT', format.symbol('temperature_delta'), false, { relevant: true, note: tr('chart.note_established') });
  return { title: tr('section.hydraulic'), blocks };
}

async function exampleCycle(context: Context): Promise<Block[]> {
  const { data, format } = context;
  const { tr } = format;
  const chosen = representativeDay(context, false);
  if (!chosen || !data.journal.has(chosen.day)) return [{ kind: 'paragraph', text: tr('cycle.none'), small: true }];
  const from = data.zone.startOf(chosen.day);
  const { samples } = await windowSeries(context, from, data.zone.startOf(addDays(chosen.day, 1)));
  const recorded = data.days.find((day) => day.day === chosen.day)?.intervalMs ?? data.intervalMs;
  const run = typicalRun(samples, Math.max(MINUTE_GAP, recorded * 1.5 + 5_000));
  if (!run) return [{ kind: 'paragraph', text: tr('cycle.none'), small: true }];
  // two hours at least, for the time axis to carry hours
  const margin = Math.max(10 * MINUTE, (2 * HOUR - (run.stop - run.start)) / 2);
  const { window } = await windowSeries(context, run.start - margin, run.stop + margin);
  const chart = (key: string, unit: string, metrics: Metric[], half = false) => chartBlocks(timeChart(context, {
    title: tr(`chart.${key}`), unit, lines: metrics.map((metric) => ({ metric, label: tr(`series.${metric}`) })), window,
  }), undefined, half);
  return [
    { kind: 'heading', text: tr('cycle.title', { date: format.dateTime(run.start), duration: format.duration(run.stop - run.start) }) },
    ...chart('cycle_water', format.symbol('temperature'), ['waterOut', 'waterIn', 'waterTarget', 'exchangerOut']),
    ...chart('cycle_flow', format.symbol('flow'), ['flow'], true),
    ...chart('cycle_frequency', 'Hz', ['compressorHz'], true),
  ];
}

/** Runs, stops and frequency in figures, each with what it was counted on. */
function runStatistics(context: Context): Block[] {
  const { format, summary } = context;
  const { tr, t } = format;
  const run = summary?.compressor.heating;
  if (!run || run.observableHours <= 0) return [];
  const show = (value: number | null) => (value === null ? '–' : format.number(value, 1));
  const spread = (label: string, stats: Summary) => [
    label, show(stats.min), show(stats.p10), show(stats.p25), show(stats.median), show(stats.mean), show(stats.p75), show(stats.p90),
    show(stats.p95), show(stats.max), format.number(stats.n, 0),
  ];
  // counted, not worked back from a rounded share; a few among hundreds is not "0 %"
  const short = (count: number) => (run.completeRuns === 0 ? null : format.tn('stats.share', run.completeRuns, {
    share: count > 0 && count < run.completeRuns * 0.005 ? `< ${format.percent(0.01)}` : format.percent(count / run.completeRuns), count,
  }));
  const rate = (value: number | null, hours: number) => (value === null ? null
    : format.tn('stats.rate', run.starts, { rate: format.number(value, 2), hours: format.number(hours) }));
  const hours = (value: number) => format.duration(value * HOUR);
  const blocks: Block[] = [
    { kind: 'heading', text: tr('stats.title') },
    {
      kind: 'table',
      columns: [
        { label: tr('table.measure'), width: 22 },
        ...[tr('table.min'), 'P10', 'P25', tr('table.median'), tr('table.mean'), 'P75', 'P90', 'P95', tr('table.max'), 'n']
          .map((label) => ({ label, width: 8, align: 'right' as const })),
      ],
      rows: [spread(tr('stats.run'), run.runMinutes), spread(tr('stats.stop'), run.stopMinutes), spread(tr('series.compressorHz'), run.hz)],
    },
    {
      kind: 'keyValues',
      columns: 2,
      entries: [
        { key: tr('stats.complete'), value: format.tn('stats.complete_value', run.completeRuns, { cut: run.interruptedRuns }) },
        { key: tr('stats.observed'), value: hours(run.observableHours) },
        { key: tr('stats.running'), value: hours(run.runningHours) },
        { key: tr('stats.stopped'), value: hours(Math.max(0, run.observableHours - run.runningHours)) },
        { key: tr('stats.per_hour'), value: rate(run.startsPerObservableHour, run.observableHours) },
        { key: tr('stats.per_running_hour'), value: rate(run.startsPerRunningHour, run.runningHours) },
        { key: tr('stats.duty'), value: run.duty === null ? null : format.percent(run.duty) },
        { key: tr('stats.very_short'), value: run.completeRuns === 0 ? null : format.number(run.shortCount.under5, 0) },
        { key: tr('stats.under5'), value: short(run.shortCount.under5) },
        { key: tr('stats.under10'), value: short(run.shortCount.under10) },
        { key: tr('stats.under15'), value: short(run.shortCount.under15) },
      ],
    },
  ];
  const units = { outdoor: 'temperature', waterTarget: 'temperature', pumpSpeed: '%' } as const;
  for (const kind of ['outdoor', 'waterTarget', 'pumpSpeed'] as const) {
    const rows = run.byClass[kind];
    if (rows.length === 0) continue;
    blocks.push({ kind: 'heading', text: tr(`stats.by_${kind}`) }, {
      kind: 'table',
      columns: [
        { label: tr('stats.class'), width: 22 },
        { label: tr('stats.observed'), width: 16, align: 'right' },
        { label: tr('defrost.hours'), width: 16, align: 'right' },
        { label: tr('stats.starts'), width: 12, align: 'right' },
        { label: tr('unit.per_hour'), width: 12, align: 'right' },
        { label: tr('stats.complete'), width: 12, align: 'right' },
        { label: tr('series.median_run'), width: 14, align: 'right' },
      ],
      rows: rows.map((row) => [
        row.label === 'unknown' ? t('report.render.unknown') : format.classLabel(row.label, units[kind]),
        format.number(row.observableHours), format.number(row.runningHours), format.number(row.starts, 0), show(row.startsPerObservableHour),
        format.number(row.completeRuns, 0), show(row.medianRunMinutes),
      ]),
    });
  }
  return blocks;
}

/** The cycles week by week, or month by month beyond six weeks: a change over time shows. */
function cyclePeriods(context: Context): Block[] {
  const { format, data } = context;
  const { tr } = format;
  if (data.end - data.start <= DAILY_STEPS_BEYOND) return [];
  const monthly = data.end - data.start > 45 * DAY;
  const monday = (day: string) => addDays(day, -((new Date(`${day}T00:00:00Z`).getUTCDay() + 6) % 7));
  const periods = new Map<string, { starts: number; hours: number; runs: number[]; stops: number[] }>();
  for (const day of data.days) {
    if (day.starts === null || !day.observableHours) continue;
    const key = monthly ? day.day.slice(0, 7) : monday(day.day);
    const own = periods.get(key) ?? {
      starts: 0, hours: 0, runs: [], stops: [],
    };
    periods.set(key, own);
    own.starts += day.starts;
    own.hours += day.observableHours;
    own.runs.push(...day.runMinutes);
    own.stops.push(...day.stopMinutes);
  }
  if (periods.size < 2) return [];
  const middle = (values: number[]) => (values.length > 0 ? format.number(median(values)!, 1) : '–');
  const rows = [...periods].sort((a, b) => a[0].localeCompare(b[0])).slice(-14);
  return [{ kind: 'heading', text: tr(monthly ? 'stats.by_month' : 'stats.by_week') }, {
    kind: 'table',
    columns: [
      { label: tr(monthly ? 'energy.month' : 'stats.week'), width: 20 },
      { label: tr('stats.observed'), width: 16, align: 'right' },
      { label: tr('stats.starts'), width: 12, align: 'right' },
      { label: tr('unit.per_hour'), width: 12, align: 'right' },
      { label: tr('stats.run'), width: 14, align: 'right' },
      { label: tr('stats.stop'), width: 14, align: 'right' },
      { label: tr('stats.under10'), width: 12, align: 'right' },
    ],
    rows: rows.map(([key, item]) => [
      monthly ? format.month(key) : format.day(key),
      format.number(item.hours),
      format.number(item.starts, 0),
      format.number(item.starts / item.hours, 2),
      middle(item.runs),
      middle(item.stops),
      item.runs.length > 0 ? format.percent(item.runs.filter((minutes) => minutes < 10).length / item.runs.length) : '–',
    ]),
  }];
}

/** For each stop reason shown: what was observed at its latest example, and what is missing to say more. */
function stopEvidence(context: Context, summary: PeriodSummary): Block[] {
  const { format } = context;
  const { tr, t } = format;
  // readings of the facts that have a unit of the reader's
  const quantities: Readonly<Record<string, Quantity>> = {
    water_over_target: 'temperature_delta', flow_fell: 'flow',
  };
  const words = (fact: StopEvent['facts'][number]) => t(fact.key, Object.fromEntries(Object.entries(fact.values).map(([name, value]) => {
    if (name === 'code') return [name, displayCode(Number(value))];
    if (name === 'circuit') return [name, String(value).replace('c', '')];
    const quantity = quantities[fact.key.replace('analytics.fact.', '')];
    if (typeof value !== 'number') return [name, value];
    return [name, quantity ? format.value(value, quantity)! : format.number(value, 1)];
  })));
  const lines = STOP_CAUSES.flatMap((cause) => {
    if (!summary.stops.counts[cause]) return [];
    const example = summary.stops.examples.filter((item) => item.cause === cause).sort((a, b) => b.time - a.time)[0];
    if (!example) return [];
    return [[
      `• ${t(`analytics.stop_cause.${cause}.label`)} — ${tr('stops.facts')} (${format.dateTime(example.time)})${t('report.render.colon')}`,
      example.facts.length > 0 ? example.facts.map(words).join(' ') : tr('stops.no_fact'),
      ` ${tr('stops.missing')}${t('report.render.colon')}${example.missing.map((key) => t(key)).join(' ')}`,
    ].join('')];
  });
  return lines.length > 0 ? [{ kind: 'paragraph', text: lines.join('\n'), small: true }] : [];
}

async function compressorSection(context: Context): Promise<ReportSection> {
  const { format, summary, data } = context;
  const { tr, t } = format;
  const run = summary?.compressor.heating;
  const blocks: Block[] = [
    { kind: 'paragraph', text: tr('compressor.note'), small: true },
    ...commentBlocks(compressorComments(format, summary, context.coverage)),
  ];
  const uncounted = data.days.filter((day) => day.basis === 'quarter').length;
  if (uncounted > 0) blocks.push({ kind: 'paragraph', text: format.tn('reservation.quarter_days', uncounted), small: true });
  const daily = (key: string, unit: string, value: DailyLine['value']) => {
    const title = tr(`chart.${key}`);
    blocks.push(...chartBlocks(dailyChart(context, title, unit, [{ label: title, value, style: 'bars' }]), noData(context, title), true));
  };
  daily('starts_day', tr('unit.count'), (day) => day.starts);
  daily('starts_hour', tr('unit.per_hour'), (day) => (day.starts === null || !day.observableHours ? null : day.starts / day.observableHours));
  blocks.push(...runStatistics(context), ...cyclePeriods(context));

  if (summary && run && run.completeRuns > 0) {
    const bounds = [5, 10, 15, 30, 60];
    const labels = RUN_BINS.map((_, i) => {
      if (i === 0) return tr('bins.under', { n: bounds[0]! });
      return i === bounds.length ? tr('bins.over', { n: bounds[i - 1]! }) : tr('bins.range', { from: bounds[i - 1]!, to: bounds[i]! });
    });
    const half = (chart: ChartSpec | null) => blocks.push(...chartBlocks(chart, undefined, true));
    half(categoryChart(context, tr('chart.run_histogram'), tr('unit.count'), labels, tr('series.runs'), RUN_BINS.map((bin) => run.runHistogram[bin]), run.completeRuns));
    const stops = data.digest?.compressor.heating.stops ?? [];
    const counts = RUN_BINS.map((_, i) => stops.filter((value) => (i === 0 || value >= bounds[i - 1]!) && (i === bounds.length || value < bounds[i]!)).length);
    half(categoryChart(context, tr('chart.stop_histogram'), tr('unit.count'), labels, tr('series.stops'), counts, stops.length));
    const rows = run.byClass.outdoor.filter((row) => row.medianRunMinutes !== null && row.label !== 'unknown');
    half(categoryChart(
      context,
      tr('chart.run_outdoor'),
      'min',
      rows.map((row) => format.classLabel(row.label, 'temperature')),
      tr('series.median_run'),
      rows.map((row) => row.medianRunMinutes),
      rows.reduce((sum, row) => sum + row.completeRuns, 0),
    ));
  } else blocks.push({ kind: 'paragraph', text: tr('compressor.no_runs') });
  daily('duty', '%', (day) => (day.duty === null ? null : day.duty * 100));

  if (summary && Object.keys(summary.stops.counts).length > 0) {
    blocks.push({ kind: 'heading', text: tr('heading.stops') }, {
      kind: 'table',
      columns: [
        { label: tr('stops.cause'), width: 34 },
        { label: tr('stops.count'), width: 10, align: 'right' },
        { label: tr('stops.confidence'), width: 18 },
        { label: tr('stops.meaning'), width: 38 },
      ],
      rows: STOP_CAUSES.flatMap((cause) => {
        const levels = summary.stops.counts[cause];
        if (!levels) return [];
        return [[
          t(`analytics.stop_cause.${cause}.label`),
          format.number(Object.values(levels).reduce((a, b) => a + b, 0), 0),
          (['high', 'medium', 'low'] as const).filter((level) => levels[level])
            .map((level) => `${t(`analytics.confidence.${level}`)} ${format.number(levels[level]!, 0)}`).join(', '),
          t(`analytics.stop_cause.${cause}.hypothesis`),
        ]];
      }),
    }, ...stopEvidence(context, summary), { kind: 'paragraph', text: `${tr('stops.endings')} ${tr('stops.caution')}`, small: true });
  }
  blocks.push(...await exampleCycle(context));
  return { title: tr('section.compressor'), blocks };
}

/** Mean delta T of established heating by outdoor and water target classes. */
function deltaByClass(context: Context): Block[] {
  const { format, data } = context;
  const { tr } = format;
  const classes = new Map<string, { ms: number; sum: number; n: number }>();
  for (const day of data.days) {
    for (const [key, cell] of Object.entries(data.cells.get(day.day) ?? {})) {
      const [outdoor, target] = key.split('|');
      const rise = cell.metrics.exchangerRise;
      if (!rise || target === undefined || outdoor === 'unknown' || target === 'unknown') continue;
      const own = classes.get(`${outdoor}|${target}`) ?? { ms: 0, sum: 0, n: 0 };
      classes.set(`${outdoor}|${target}`, { ms: own.ms + cell.ms, sum: own.sum + rise[0], n: own.n + rise[1] });
    }
  }
  const rows = [...classes].filter(([, item]) => item.ms >= HOUR).sort((a, b) => b[1].ms - a[1].ms).slice(0, 10);
  if (rows.length === 0) return [];
  return [{ kind: 'heading', text: tr('thermal.delta_by') }, {
    kind: 'table',
    columns: [
      { label: tr('series.outdoor'), width: 30 },
      { label: tr('series.waterTarget'), width: 30 },
      { label: `${tr('series.deltaT')} (${format.symbol('temperature_delta')})`, width: 20, align: 'right' },
      { label: tr('thermal.hours'), width: 20, align: 'right' },
    ],
    rows: rows.map(([key, item]) => {
      const [outdoor, target] = key.split('|');
      return [
        format.classLabel(outdoor!, 'temperature'), format.classLabel(target!, 'temperature'),
        format.plain(item.sum / item.n, 'temperature_delta'), format.number(item.ms / HOUR),
      ];
    }),
  }];
}

function thermalSection(context: Context): ReportSection {
  const { format, summary, data } = context;
  const { tr, t } = format;
  const blocks: Block[] = [];
  const degrees = format.symbol('temperature');
  const long = isLong(data);
  const time = (key: string, unit: string, metrics: Metric[], half = false, extra: Partial<TimeChartOptions> = {}) => {
    const title = tr(`chart.${key}`);
    blocks.push(...chartBlocks(timeChart(context, {
      title, unit, lines: metrics.map((metric) => ({ metric, label: tr(`series.${metric}`) })), daily: long, ...extra,
    }), noData(context, title), half));
  };
  time('air', degrees, ['outdoor', 'room', 'roomTarget']);
  time('water', degrees, ['waterOut', 'waterIn', 'waterTarget', 'exchangerOut'], false, long ? { relevant: true, note: tr('chart.note_water') } : {});
  time('heat', 'kW', ['heatKw'], true, { relevant: true, note: tr('chart.note_established') });
  const law = summary?.thermal.waterLaw.heating ?? [];
  const title = tr('chart.water_law');
  blocks.push(...chartBlocks(scatterChart(
    context,
    title,
    degrees,
    { label: `${tr('series.outdoor')} (${degrees})`, quantity: 'temperature' },
    'temperature',
    [{ label: tr('series.waterTarget'), points: law.map((point) => [point.outdoor, point.target] as const) }],
    law.reduce((sum, point) => sum + point.n, 0),
    context.coverage,
    tr('thermal.law_note'),
  ), noData(context, title), true));

  blocks.push(...deltaByClass(context));
  blocks.push({ kind: 'heading', text: tr('heading.settings') });
  const repeated = new Map<string, { time: number; last: number; text: string; count: number }>();
  // past the minute journal, the curve changes the app noted itself (speeds there may be hot water's)
  const journalFrom = data.days.find((day) => day.basis === 'minute');
  const readFrom = journalFrom ? data.zone.startOf(journalFrom.day) : data.end;
  const noted = (context.sources.observedChanges?.() ?? [])
    .filter((change) => change.kind === 'heating_curve' && change.time >= data.start && change.time < readFrom);
  for (const change of [...noted, ...data.changes]) {
    let text: string;
    if (change.kind === 'pump_speed') {
      const speed = (value: string | number) => format.percentOf(format.number(Number(value), 0));
      text = `${t('monitoring.observed.pump_speed')}${t('report.render.colon')}${tr('change', { from: speed(change.from), to: speed(change.to) })}`;
    } else {
      const curve = (value: string | number) => curveWords(format, String(value), change.key);
      text = tr('thermal.curve_changed', { from: curve(change.from), to: curve(change.to) });
    }
    const seen = repeated.get(text);
    if (seen) {
      seen.count += 1;
      seen.last = change.time;
    } else {
      repeated.set(text, {
        time: change.time, last: change.time, text, count: 1,
      });
    }
  }
  const observed = [...repeated.values()].map((item) => ({
    time: item.time,
    text: item.count > 1 ? `${item.text} (${tr('thermal.repeated', { count: item.count, date: format.dateTime(item.last) })})` : item.text,
    origin: tr('thermal.observed'),
  }));
  const declared = context.within
    .filter((item) => item.type === 'pump_speed_change' || item.type === 'water_law_change' || item.type === 'balancing')
    .map((item) => ({
      time: item.time,
      text: [
        t(`interventions.type.${item.type}`),
        item.oldValue && item.newValue ? tr('change', { from: item.oldValue, to: item.newValue }) : item.newValue,
        item.description,
      ].filter(Boolean).join(' — '),
      origin: tr('thermal.declared'),
    }));
  const rows = [...observed, ...declared].sort((a, b) => a.time - b.time).slice(-30);
  if (rows.length > 0) {
    blocks.push({
      kind: 'table',
      columns: [{ label: tr('table.date'), width: 20 }, { label: tr('table.change'), width: 60 }, { label: tr('table.origin'), width: 20 }],
      rows: rows.map((row) => [format.dateTime(row.time), row.text, row.origin]),
    });
  } else blocks.push({ kind: 'paragraph', text: tr('thermal.no_changes') });
  blocks.push({ kind: 'paragraph', text: tr('thermal.eco_unknown'), small: true });
  return { title: tr('section.thermal'), blocks };
}

/** Electricity, heat and COP by month, and over the last twelve months the period holds. */
function monthlyEnergy(context: Context): Block[] {
  const { format, data } = context;
  const { tr } = format;
  const months = new Map<string, { electricity: number; heat: number; days: number }>();
  for (const day of data.days) {
    if (day.electricityKwh === null || day.heatKwh === null) continue;
    const month = day.day.slice(0, 7);
    const own = months.get(month) ?? { electricity: 0, heat: 0, days: 0 };
    months.set(month, { electricity: own.electricity + day.electricityKwh, heat: own.heat + day.heatKwh, days: own.days + 1 });
  }
  if (months.size === 0) return [];
  const cop = (heat: number, electricity: number) => (electricity >= 1 ? format.number(heat / electricity, 2) : '–');
  const label = (month: string) => format.month(month);
  const last = [...months].sort((a, b) => a[0].localeCompare(b[0])).slice(-12);
  const total = last.reduce((sum, [, item]) => ({
    electricity: sum.electricity + item.electricity, heat: sum.heat + item.heat, days: sum.days + item.days,
  }), { electricity: 0, heat: 0, days: 0 });
  return [{ kind: 'heading', text: tr('energy.monthly') }, {
    kind: 'table',
    columns: [
      { label: tr('energy.month'), width: 20 },
      { label: `${tr('energy.electricity')} (kWh)`, width: 25, align: 'right' },
      { label: `${tr('energy.heat')} (kWh)`, width: 25, align: 'right' },
      { label: 'COP', width: 15, align: 'right' },
      { label: tr('energy.counted'), width: 15, align: 'right' },
    ],
    rows: last.map(([month, item]) => [
      label(month), format.number(item.electricity), format.number(item.heat), cop(item.heat, item.electricity), format.number(item.days, 0),
    ]),
  }, {
    kind: 'keyValues',
    entries: [{
      key: tr('energy.rolling'),
      value: format.tn('energy.rolling_value', total.days, {
        cop: cop(total.heat, total.electricity), from: label(last[0]![0]), to: label(last[last.length - 1]![0]),
      }),
    }],
  }];
}

function energySection(context: Context): ReportSection {
  const { format, data } = context;
  const { tr } = format;
  // the period's totals are on the second page
  const blocks: Block[] = [
    ...commentBlocks(energyComments(format, context.summary, context.coverage)),
    { kind: 'paragraph', text: tr('energy.no_scop'), small: true },
  ];
  blocks.push(...monthlyEnergy(context));
  const title = tr('chart.energy_daily');
  // bars for a few weeks; beyond, lines stay readable and far lighter
  const style = data.days.length <= 31 ? 'bars' : 'line';
  blocks.push(...chartBlocks(dailyChart(context, title, 'kWh', [
    { label: tr('energy.electricity'), value: (day) => day.electricityKwh, style },
    { label: tr('energy.heat'), value: (day) => day.heatKwh, style },
  ]), noData(context, title), true));
  const cop = (day: DayStats) => (day.electricityKwh !== null && day.electricityKwh >= 1 && day.heatKwh !== null ? day.heatKwh / day.electricityKwh : null);
  const byDay = new Map(data.days.map((day) => [day.day, day]));
  // heat summed over electricity summed, over the day and the six before
  const rolling = (day: DayStats) => {
    if (cop(day) === null) return null;
    let heat = 0;
    let electricity = 0;
    let count = 0;
    for (let i = 0; i < 7; i += 1) {
      const other = byDay.get(addDays(day.day, -i));
      if (!other || other.electricityKwh === null || other.heatKwh === null) continue;
      heat += other.heatKwh;
      electricity += other.electricityKwh;
      count += 1;
    }
    return count >= 4 && electricity >= 1 ? heat / electricity : null;
  };
  const copTitle = tr('chart.cop_daily');
  blocks.push(...chartBlocks(dailyChart(context, copTitle, 'COP', [
    { label: tr('series.cop_day'), value: cop, style: 'line' },
    { label: tr('series.cop_week'), value: rolling, style: 'line' },
  ], tr('energy.cop_note')), noData(context, copTitle), true));
  const points = data.days.flatMap((day) => {
    const value = cop(day);
    return value === null || day.outdoor === null ? [] : [[day.outdoor, value] as const];
  });
  const scatterTitle = tr('chart.cop_outdoor');
  blocks.push(...chartBlocks(scatterChart(
    context,
    scatterTitle,
    'COP',
    { label: `${tr('series.outdoor')} (${format.symbol('temperature')})`, quantity: 'temperature' },
    undefined,
    [{ label: tr('series.cop_day'), points }],
    points.length,
    data.days.length > 0 ? points.length / data.days.length : null,
  ), noData(context, scatterTitle), true));
  const backup = tr('chart.backup');
  if (data.days.some((day) => (day.backupMinutes ?? 0) > 0)) {
    blocks.push(...chartBlocks(dailyChart(context, backup, 'min', [{ label: backup, value: (day) => day.backupMinutes, style: 'bars' }]), undefined, true));
  } else blocks.push({ kind: 'paragraph', text: tr('energy.no_backup'), small: true });
  return { title: tr('section.energy'), blocks };
}

function dhwSection(context: Context): ReportSection {
  const { format, summary, data } = context;
  const { tr } = format;
  const blocks: Block[] = [];
  const title = tr('chart.dhw');
  blocks.push(...chartBlocks(timeChart(context, {
    title,
    unit: format.symbol('temperature'),
    lines: (['dhw', 'dhwTop', 'dhwBottom', 'dhwTarget'] as const).map((metric) => ({
      metric,
      label: tr(`series.${metric}`),
      envelope: metric === 'dhw' && (isLong(data) || data.series.binMs > 0),
      step: metric === 'dhwTarget',
    })),
    daily: isLong(data),
  }), noData(context, title)));
  const style = data.days.length <= 31 ? 'bars' : 'line';
  const made = tr('chart.dhw_daily');
  if (data.days.some((day) => (day.dhwTankMinutes ?? 0) + (day.boostMinutes ?? 0) + (day.legionellaMinutes ?? 0) > 0)) {
    blocks.push(...chartBlocks(dailyChart(context, made, 'min', [
      { label: tr('dhw.time'), value: (day) => day.dhwTankMinutes, style },
      { label: tr('dhw.boost'), value: (day) => day.boostMinutes, style },
      { label: tr('dhw.legionella'), value: (day) => day.legionellaMinutes, style },
      { label: tr('dhw.heater'), value: (day) => day.dhwHeaterMinutes, style },
    ]), noData(context, made), true));
  }
  const dhw = summary?.dhw;
  if (dhw && (dhw.tank.n > 0 || dhw.dhwMinutes > 0)) {
    blocks.push({
      kind: 'keyValues',
      columns: 2,
      entries: [
        { key: tr('dhw.cycles'), value: format.number(dhw.cycles, 0) },
        { key: tr('dhw.time'), value: format.duration(dhw.dhwMinutes * MINUTE) },
        { key: tr('dhw.boost'), value: format.duration(dhw.boostMinutes * MINUTE) },
        { key: tr('dhw.reheat'), value: dhw.reheatMinutes.median === null ? null : format.duration(dhw.reheatMinutes.median * MINUTE) },
        { key: tr('dhw.legionella'), value: format.duration(dhw.legionellaMinutes * MINUTE) },
        { key: tr('dhw.heater'), value: format.duration(dhw.dhwHeater.minutes * MINUTE) },
        {
          key: tr('dhw.shortfall'),
          value: dhw.shortfall.median === null ? null
            : format.tn('dhw.shortfall_value', dhw.shortfall.n, { median: format.value(dhw.shortfall.median, 'temperature_delta')! }),
        },
        { key: tr('dhw.heater_starts'), value: format.number(dhw.dhwHeater.starts, 0) },
        { key: tr('dhw.backup_starts'), value: format.number(dhw.backupHeater.starts, 0) },
      ],
    });
  }
  blocks.push({ kind: 'heading', text: tr('heading.defrost') });
  const defrost = summary?.defrost;
  const daily = (key: string, unit: string, value: DailyLine['value']) => {
    const name = tr(`chart.${key}`);
    blocks.push(...chartBlocks(dailyChart(context, name, unit, [{ label: name, value, style: 'bars' }]), noData(context, name), true));
  };
  if (defrost && defrost.episodes > 0) {
    daily('defrost_count', tr('unit.count'), (day) => day.defrosts);
    daily('defrost_minutes', 'min', (day) => day.defrostMinutes);
    blocks.push({
      kind: 'paragraph',
      text: format.tn('defrost.summary', defrost.episodes, {
        rate: defrost.perRunningHour === null ? '–' : format.number(defrost.perRunningHour, 2),
        median: defrost.minutes.median === null ? '–' : format.number(defrost.minutes.median),
      }),
    }, {
      kind: 'keyValues',
      columns: 2,
      entries: [
        { key: tr('defrost.mean'), value: defrost.minutes.mean === null ? null : `${format.number(defrost.minutes.mean)}\u00a0min` },
        { key: tr('defrost.longest'), value: defrost.minutes.max === null ? null : `${format.number(defrost.minutes.max)}\u00a0min` },
        { key: tr('defrost.total'), value: format.duration(data.days.reduce((sum, day) => sum + (day.defrostMinutes ?? 0), 0) * MINUTE) },
        {
          key: tr('defrost.recovery'),
          value: defrost.recoveryMinutes.median === null ? null
            : format.tn('defrost.recovery_value', defrost.recoveryMinutes.n, { median: format.number(defrost.recoveryMinutes.median) }),
        },
      ],
    }, {
      kind: 'table',
      columns: [
        { label: tr('series.outdoor'), width: 30 },
        { label: tr('defrost.count'), width: 20, align: 'right' },
        { label: tr('defrost.hours_all'), width: 25, align: 'right' },
        { label: tr('defrost.median'), width: 25, align: 'right' },
      ],
      rows: defrost.byOutdoor.map((row) => [
        row.label === 'unknown' ? format.t('report.render.unknown') : format.classLabel(row.label, 'temperature'),
        format.number(row.episodes, 0),
        format.number(row.runningHours),
        row.medianMinutes === null ? '–' : format.number(row.medianMinutes),
      ]),
    }, { kind: 'paragraph', text: tr('defrost.note'), small: true });
  } else blocks.push({ kind: 'paragraph', text: summary ? tr('defrost.none') : tr('defrost.unknown') });
  return { title: tr('section.dhw_defrost'), blocks };
}

function refrigerantSection(context: Context): ReportSection {
  const { format, data } = context;
  const { tr } = format;
  const blocks: Block[] = [];
  // over weeks, the stops would fill the chart: only the running compressor is read then
  const long = isLong(data);
  const running = long ? { daily: true, relevant: true, note: tr('chart.note_running') } : {};
  // binned lines on one plot hide each other: one chart each, so that each keeps its band
  const group = (key: string, unit: string, metrics: readonly Metric[]): boolean => {
    const title = tr(`chart.${key}`);
    const lines = metrics.filter((metric) => data.series.has(metric)).map((metric) => ({ metric, label: tr(`series.${metric}`) }));
    const split = data.series.binMs > 0;
    const charts = (split ? lines.map((line) => [line]) : [lines]).flatMap((own) => {
      const chart = own.length > 0 ? timeChart(context, {
        title: split ? `${title} — ${own[0]!.label}` : title, unit, lines: own, ...running,
      }) : null;
      return chart ? chartBlocks(chart, undefined, split) : [];
    });
    blocks.push(...charts);
    return charts.length > 0;
  };
  const temperatures = group('refrigerant', format.symbol('temperature'), ['discharge', 'evaporator', 'gas', 'liquid']);
  const pressures = group('refrigerant_pressure', format.symbol('pressure'), ['dischargePressure', 'suctionPressure']);
  for (const [key, metric, unit] of [['compressor_current', 'compressorA', 'A'], ['refrigerant_frequency', 'compressorHz', 'Hz']] as const) {
    blocks.push(...chartBlocks(timeChart(context, {
      title: tr(`chart.${key}`), unit, lines: [{ metric, label: tr(`series.${metric}`) }], ...running,
    }), noData(context, tr(`chart.${key}`)), true));
  }
  blocks.push({ kind: 'paragraph', text: temperatures || pressures ? tr('refrigerant.note') : tr('refrigerant.none') });
  return { title: tr('section.refrigerant'), blocks };
}

/** On the excerpt of an event: where it began and ended, and the settings seen to change. */
function eventMarks(context: Context, event: MonitoringEvent, from: number, to: number): NonNullable<ChartSpec['markers']> {
  const { format, data } = context;
  const instants: [number, string][] = [
    ...event.episodes.flatMap(({ start, end }): [number, string][] => [
      [start, 'start'], ...(end === null ? [] : [[end, 'end'] as [number, string]]),
    ]),
    ...data.changes.filter((change) => change.kind !== 'app_threshold').map((change): [number, string] => [change.time, 'setting']),
  ];
  return instants.filter(([at]) => at >= from && at <= to).sort((a, b) => a[0] - b[0]).slice(-MARKERS)
    .map(([at, key]) => ({ at, label: `${format.dateTime(at)} ${format.tr(`chart.mark_${key}`)}`, short: format.date(at) }));
}

/** For each documented alarm of the list: which unit, how far it stops it, when it is raised. */
function alarmDocuments(context: Context, events: readonly MonitoringEvent[]): Block[] {
  const { format } = context;
  const { tr } = format;
  const colon = format.t('report.render.colon');
  const lines = events.flatMap((event) => {
    const facts = alarmFacts(context, event);
    if (!facts) return [];
    const said = (key: string, value: string | null) => `${tr(`detail.${key}`)}${colon}${value ?? tr('event.undocumented')}`;
    return [[
      [`• ${displayCode(event.nativeCode)} — ${eventDescription(context, event)}`, said('unit', facts.unit), said('severity', facts.severity)].join(' · '),
      [said('trigger', facts.trigger), said('consequence', facts.consequence), facts.reported].filter(Boolean).join(' · '),
    ].join('\n')];
  });
  return lines.length > 0 ? [{ kind: 'heading', text: tr('events.documents') }, { kind: 'paragraph', text: lines.join('\n'), small: true }] : [];
}

async function eventsSection(context: Context): Promise<ReportSection> {
  const { format, data } = context;
  const { tr, t } = format;
  const groups = eventGroups(context.events);
  const blocks: Block[] = [];
  if (groups.length === 0) {
    blocks.push({ kind: 'paragraph', text: tr('events.none') });
    return { title: tr('section.events'), blocks };
  }
  blocks.push({
    kind: 'table',
    columns: [
      { label: tr('events.when'), width: 18 },
      { label: tr('events.code'), width: 15 },
      { label: tr('events.description'), width: 19 },
      { label: tr('events.value'), width: 15 },
      { label: tr('events.state'), width: 13 },
      { label: tr('events.check'), width: 20 },
    ],
    rows: groups.slice(0, EVENT_ROWS).map((group) => {
      const event = group.latest;
      const dates = [...group.starts].sort((a, b) => a - b);
      const shown = dates.slice(-EPISODE_DATES).map((start) => format.date(start));
      const more = group.occurrences - shown.length;
      const value = eventValue(context, event);
      const middle = eventMedianValue(context, event);
      const comment = sanitizeText(event.comment);
      const linked = linkedInterventions(context, event, context.interventions);
      return [
        [
          group.first === group.last ? format.dateTime(group.first) : `${format.dateTime(group.first)} – ${format.dateTime(group.last)}`,
          group.observedMs >= MINUTE ? tr('priority.observed', { duration: format.duration(group.observedMs) }) : null,
          group.occurrences > 1 ? `${shown.join(', ')}${more > 0 ? ` ${format.tn('events.more', more)}` : ''}` : null,
        ].filter(Boolean).join('\n'),
        [
          unitAlarm(event) ? displayCode(event.nativeCode) : eventTitle(context, event),
          t(`monitoring.origin.${event.origin}`),
          t(`monitoring.level.${group.level}`),
          `${tr('detail.confidence')}${t('report.render.colon')}${t(`monitoring.confidence.${event.confidence}`)}`,
        ].join('\n'),
        [
          eventDescription(context, event),
          linked.length > 0 ? `${tr('detail.interventions')}${t('report.render.colon')}${linked.join('; ')}` : null,
          comment ? `${tr('events.comment')}${t('report.render.colon')}${comment}` : null,
        ].filter(Boolean).join('\n'),
        [value ?? '–', middle ? `${tr('detail.median')}${t('report.render.colon')}${middle}` : null, eventReference(context, event)]
          .filter(Boolean).join('\n'),
        [
          format.tn('events.times', group.occurrences),
          eventState(context, event),
          event.resolvedAt !== null ? format.dateTime(event.resolvedAt) : null,
        ].filter(Boolean).join('\n'),
        eventChecks(context, event),
      ];
    }),
  });
  if (groups.length > EVENT_ROWS) blocks.push({ kind: 'paragraph', text: format.tn('events.truncated', groups.length - EVENT_ROWS), small: true });
  blocks.push(...alarmDocuments(context, groups.slice(0, EVENT_ROWS).map((group) => group.latest)));

  const significant = groups.filter((group) => group.level <= 2).slice(0, SIGNIFICANT_EVENTS);
  for (const group of significant) {
    const event = group.latest;
    const from = Math.max(data.start, event.firstSeen - 6 * HOUR);
    const to = Math.min(data.end, Math.min(event.lastSeen, event.firstSeen + 36 * HOUR) + 6 * HOUR);
    if (to <= from) continue;
    const metric = metricOf(event);
    const { window } = await windowSeries(context, from, to);
    const quantity = QUANTITIES[metric];
    let unit = quantity ? format.symbol(quantity) : '';
    if (metric === 'compressorHz') unit = 'Hz';
    blocks.push(...chartBlocks(timeChart(context, {
      title: tr('chart.event', { title: eventTitle(context, event), date: format.date(event.firstSeen) }),
      unit,
      lines: [{ metric, label: tr(`series.${metric}`) }],
      window,
      marks: eventMarks(context, event, from, to),
      ...(metric === 'pressure' ? pressureThresholds(context) : {}),
      ...(metric === 'flow' && context.limits.flowRange?.min != null ? flowThreshold(context, context.limits.flowRange.min) : {}),
    }), undefined, true));
  }
  return { title: tr('section.events'), blocks };
}

function comparisonSection(context: Context, plan: ComparisonPlan | null): ReportSection {
  const { format, data } = context;
  const blocks: Block[] = plan
    ? comparisonBlocks(format, plan, runComparison(plan, data.cells, data.days.map((day) => day.day)))
    : [{ kind: 'paragraph', text: format.tr('comparison.none') }];
  return { title: format.tr('section.comparison'), blocks };
}

/** The sheet the technician fills in: nothing is ticked beforehand. */
function interventionSheet(context: Context, findings: readonly Finding[]): ReportSection {
  const { format, limits } = context;
  const { tr } = format;
  const range = limits.pressureRange ? tr('sheet.pressure_range') : tr('sheet.pressure_model');
  const documented = [
    tr('sheet.indoor_cabinet'),
    tr('sheet.indoor_water'),
    tr('sheet.indoor_flow', { range }),
    tr('sheet.indoor_earth'),
    tr('sheet.indoor_dhw_valve'),
    tr('sheet.indoor_tank'),
    tr('sheet.indoor_filter'),
    tr('sheet.indoor_safety_valve'),
    tr('sheet.indoor_air'),
    tr('sheet.indoor_pump'),
    tr('sheet.indoor_refrigerant'),
    tr('sheet.indoor_electric'),
    tr('sheet.indoor_settings'),
    tr('sheet.outdoor_fan'),
    tr('sheet.outdoor_coil'),
    tr('sheet.outdoor_refrigerant'),
    tr('sheet.outdoor_electric'),
    tr('sheet.outdoor_compressor'),
    tr('sheet.outdoor_drain'),
  ];
  // the findings' own checks are capped, never the lines every visit needs
  const suggested = [...new Set([
    ...[...new Set(findings.flatMap((item) => item.checks))].slice(0, FINDING_CHECKS),
    ...(['readings', 'events', 'expansion', 'law'] as const).map((key) => tr(`sheet.app_${key}`)),
  ])];
  return {
    title: tr('section.checklist'),
    newPage: true,
    onePage: true,
    blocks: [
      { kind: 'heading', text: tr('sheet.documented') },
      { kind: 'paragraph', text: tr('sheet.documented_source'), small: true },
      { kind: 'checklist', lines: documented },
      { kind: 'heading', text: tr('sheet.suggested') },
      { kind: 'paragraph', text: tr('sheet.suggested_source'), small: true },
      { kind: 'checklist', lines: suggested },
      {
        kind: 'notes', title: tr('sheet.observations'), lines: 3, half: true,
      },
      {
        kind: 'notes', title: tr('sheet.work'), lines: 3, half: true,
      },
      {
        kind: 'notes', title: tr('sheet.settings'), lines: 2, half: true,
      },
      {
        kind: 'notes', title: tr('sheet.recommendations'), lines: 2, half: true,
      },
      { kind: 'signature', fields: [tr('sheet.date'), tr('sheet.next'), tr('sheet.signature')] },
    ],
  };
}

/* Exports. */

function alarmColumns(context: Context, event: MonitoringEvent): CsvValue[] {
  const facts = alarmFacts(context, event);
  return [facts?.unit ?? null, facts?.severity ?? null, facts?.trigger ?? null, facts?.consequence ?? null, facts?.reported ?? null];
}

function eventsCsv(context: Context): string {
  const { format } = context;
  const { tr, t } = format;
  const columns = ['first', 'last', 'code', 'title', 'origin', 'level', 'state', 'description', 'value', 'reference', 'occurrences', 'minutes', 'comment'];
  const header = [
    ...columns.map((column) => tr(`csv.${column}`)),
    tr('detail.median'), tr('csv.calendar_minutes'), tr('detail.confidence'), tr('detail.cause'), tr('detail.check'), tr('detail.context'),
    tr('csv.resolved'), tr('detail.resolution'), tr('detail.interventions'),
    ...(['unit', 'severity', 'trigger', 'consequence', 'reported'] as const).map((key) => tr(`detail.${key}`)),
  ];
  const rows = [...context.events].sort((a, b) => a.firstSeen - b.firstSeen).map((event): CsvValue[] => [
    format.dateTime(event.firstSeen),
    format.dateTime(event.lastSeen),
    unitAlarm(event) ? displayCode(event.nativeCode) : null,
    eventTitle(context, event),
    t(`monitoring.origin.${event.origin}`),
    t(`monitoring.level.${event.level}`),
    eventState(context, event),
    eventDescription(context, event),
    eventValue(context, event),
    eventReference(context, event),
    event.occurrences,
    Math.round(event.observedMs / MINUTE),
    sanitizeText(event.comment),
    eventMedianValue(context, event),
    Math.round(((event.resolvedAt ?? event.lastSeen) - event.firstSeen) / MINUTE),
    t(`monitoring.confidence.${event.confidence}`),
    eventCause(context, event),
    eventChecks(context, event),
    eventContextText(context, event),
    event.resolvedAt === null ? null : format.dateTime(event.resolvedAt),
    resolutionText(context, event),
    linkedInterventions(context, event, context.interventions).join('; '),
    ...alarmColumns(context, event),
  ]);
  return toCsv(header, rows, csvDialect(format.language));
}

/**
 * The data behind the report: every reading of a short period, 15 minute or hourly means
 * of a longer one; each day's totals stand on its first row.
 */
function dataCsv(context: Context): string {
  const { format, data } = context;
  const { tr, symbol } = format;
  const UNITS: Partial<Record<Metric, string>> = {
    compressorHz: 'Hz', compressorA: 'A', pumpSpeed: '%', heatKw: 'kW', electricKw: 'kW',
  };
  const named = (metric: Metric, label: string) => {
    const quantity = QUANTITIES[metric];
    const unit = quantity ? symbol(quantity) : UNITS[metric];
    return unit ? `${label} (${unit})` : label;
  };
  const quantities = DATA_COLUMNS.map((column) => {
    if (column === 'pressureMin' || column === 'pressureMax') return 'pressure' as const;
    return (METRICS as readonly string[]).includes(column) ? QUANTITIES[column as Metric] : undefined;
  });
  const header = [
    tr('csv.time'), tr('csv.basis'),
    ...DATA_COLUMNS.map((column) => {
      if (column === 'pressureMin') return `${tr('csv.pressure_min')} (${symbol('pressure')})`;
      if (column === 'pressureMax') return `${tr('csv.pressure_max')} (${symbol('pressure')})`;
      if ((METRICS as readonly string[]).includes(column)) return named(column as Metric, tr(`series.${column}`));
      return tr(`csv.${column}`);
    }),
    tr('csv.starts'), tr('csv.observable_hours'), tr('csv.running_hours'), tr('csv.median_run'),
    `${tr('energy.electricity')} (kWh)`, `${tr('energy.heat')} (kWh)`, tr('csv.defrosts'), tr('csv.dhw_minutes'), tr('csv.backup_minutes'),
  ];
  const days = new Map(data.days.map((day) => [day.day, day]));
  const dialect = csvDialect(format.language);
  const rounded = (value: number | null) => (value === null ? null : Math.round(value * 100) / 100);
  const lines = data.data.flatMap((block) => {
    const day = days.get(block.day);
    const totals: CsvValue[] = day ? [
      day.starts, day.observableHours, day.runningHours, day.medianRun, day.electricityKwh, day.heatKwh, day.defrosts,
      rounded(day.dhwMinutes), rounded(day.backupMinutes),
    ] : [];
    const kind = tr(`data_basis.${block.basis}`);
    return block.times.map((time, i) => {
      const values = DATA_COLUMNS.map((_, j) => {
        const value = block.values[i * DATA_COLUMNS.length + j]!;
        if (Number.isNaN(value)) return null;
        const quantity = quantities[j];
        return rounded(quantity ? format.convert(value, quantity) : value);
      });
      return csvRow([new Date(time).toISOString(), kind, ...values, ...i === 0 ? totals : []], dialect);
    });
  });
  return toCsv(header, [], dialect) + lines.join('');
}

/** The file name of a report, without its extension. */
export function reportBasename(model: string, from: string, to: string, prefix = 'Maintenance'): string {
  // a decimal comma stays one, accents do not
  const clean = (text: string) => text.normalize('NFKD').replace(/\p{M}/gu, '').replace(/[^A-Za-z0-9.,]+/g, '-').replace(/^[-.,]+|[-.,]+$/g, '')
    .slice(0, 60);
  return `CSNET_${clean(prefix) || 'Maintenance'}_${clean(model) || 'Model'}_${from}_${to}`;
}

export async function buildReport(
  sources: ReportSources,
  request: ReportRequest,
  data: Collected,
  plan: ComparisonPlan | null,
  hooks: Hooks = {},
): Promise<BuiltReport> {
  const format = formatFor(sources.language, sources.timeZone, sources.units, (key, values) => sources.t(key, values));
  const { tr } = format;
  const overlaps = (event: MonitoringEvent) => event.unit === sources.unit && event.state !== 'CANDIDATE'
    && event.firstSeen < data.end && (isOpen(event) ? event.lastSeen : event.resolvedAt ?? event.lastSeen) >= data.start;
  const interventions = sources.interventions().filter((item) => item.unit === sources.unit).sort((a, b) => a.time - b.time);
  const context: Context = {
    technician: true,
    sources,
    request,
    data,
    format,
    limits: limitsOf(sources),
    summary: data.digest ? summarise(data.digest) : null,
    events: sources.events().filter(overlaps),
    interventions,
    within: interventions.filter((item) => item.time >= data.start && item.time < data.end),
    coverage: data.spanMs > 0 ? Math.min(1, data.coveredMs / data.spanMs) : 0,
  };
  const step = () => new Promise<void>((resolve) => {
    setImmediate(resolve);
  });
  const detailed = request.kind === 'detailed';
  const selected = new Set<string>(request.sections.length > 0 ? request.sections : REPORT_SECTIONS);
  // a comparison that was chosen is wanted, whatever sections are ticked
  const wants = (section: typeof REPORT_SECTIONS[number]) => detailed && (selected.has(section) || (section === 'comparison' && plan !== null));

  const findings = findingsOf(context);
  const model = modelFacts(context);
  const maintenance = lastMaintenance(context);
  const total = daysBetween(data.period.from, data.period.to).length;

  // the two first pages are the same in both reports
  const front: Block[] = [{ kind: 'kpis', cards: currentCards(context) }];
  if (!detailed || selected.has('priorities')) {
    front.push({ kind: 'heading', text: tr('heading.priorities') }, priorityItems(findings.slice(0, SUMMARY_PRIORITIES)));
    if (findings.length === 0) front.push({ kind: 'paragraph', text: tr('priority.none') });
    front.push({ kind: 'paragraph', text: tr('priority.caution'), small: true });
  }
  const pressure = await pressureBlocks(context, findings);
  const wholePressure = pressure.some((block) => block.kind === 'chart' && block.chart.x.kind === 'time'
    && block.chart.x.from === data.start && block.chart.x.to === data.end);
  front.push(...pressure, ...variationBlocks(context));
  await step();
  front.push({
    kind: 'checklist',
    compact: true,
    title: tr('heading.technician'),
    lines: technicianChecks(context, findings.slice(0, SUMMARY_PRIORITIES)),
    notes: { title: tr('heading.observations'), lines: 4 },
  });

  // the band's subtitle names the first page: it takes no heading of its own
  const sections: ReportSection[] = [{ title: '', onePage: true, blocks: front }, await cycleSection(context)];
  // after the second page: on it when there is room, on a third when the notes are long
  const notes = noteBlocks(context);
  if (notes.length > 0) sections.push({ title: '', tail: true, blocks: notes });
  const annexes = sections.length;
  await step();
  const builders: [typeof REPORT_SECTIONS[number], () => ReportSection | Promise<ReportSection>][] = [
    ['hydraulic', () => hydraulicSection(context, wholePressure)],
    ['compressor', () => compressorSection(context)],
    ['thermal', () => thermalSection(context)],
    ['energy', () => energySection(context)],
    ['dhw_defrost', () => dhwSection(context)],
    ['refrigerant', () => refrigerantSection(context)],
    ['events', () => eventsSection(context)],
    ['comparison', () => comparisonSection(context, plan)],
    ['checklist', () => interventionSheet(context, findings.slice(0, MAX_PRIORITIES))],
  ];
  for (const [section, builder] of builders) {
    if (!wants(section)) continue;
    if (hooks.cancelled?.()) break;
    sections.push(await builder());
    await step();
  }
  if (sections[annexes]) sections[annexes] = { ...sections[annexes], newPage: true };

  const period = `${format.day(data.period.from)} – ${format.day(data.period.to)}`;
  const report: ReportModel = {
    language: format.language,
    format: { decimal: format.decimal, language: format.language, timeZone: format.timeZone },
    labels: reportLabels((key) => sources.t(key)),
    title: {
      title: tr('title'),
      subtitle: tr(detailed ? 'subtitle_detailed' : 'subtitle_summary'),
      facts: [
        { key: tr('fact.date'), value: format.dateTime(sources.now()) },
        { key: tr('fact.period'), value: period },
        { key: tr('fact.maintenance'), value: maintenance ? format.day(maintenance) : null },
        {
          key: tr('fact.coverage'),
          value: format.tn('fact.coverage_value', total, { coverage: format.percent(context.coverage), days: data.days.length }),
        },
        // last: the PDF sets the second half in its wider column, the longer values
        ...model.facts,
      ],
      notice: tr('notice'),
    },
    header: { left: 'HOMEY / CSNET', right: `${tr('title')} · ${format.date(sources.now())}` },
    footer: {
      text: tr('footer', { version: sanitizeText(sources.appVersion, 20) ?? '', engine: ENGINE_VERSION, profiles: PROFILES_VERSION }),
    },
    sections,
    createdAt: sources.now(),
  };
  return {
    model: report,
    basename: reportBasename(model.short, data.period.from, data.period.to, tr('file.prefix')),
    eventsCsv: eventsCsv(context),
    dataCsv: dataCsv(context),
  };
}
