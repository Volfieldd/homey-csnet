/*
 * The report model, from what was collected (collect.ts). Only what ReportSources gave is
 * used: no example value exists here. Every text is translated, every value converted to
 * the units shown, and nothing identifies the account or the installation beyond the name
 * the user gave the unit.
 */
import { summarise, type PeriodSummary } from '../analytics/digest.js';
import { RUN_BINS, STOP_CAUSES } from '../analytics/compressor.js';
import { median } from '../analytics/statistics.js';
import { decodeCode, displayCode } from '../alarm.js';
import { HEALTH_CHECKS, HEALTH_VALUE_QUANTITIES, type HealthCheck } from '../health.js';
import { alarmEntry, alarmText } from '../manufacturer/alarmCatalog.js';
import { profileById } from '../manufacturer/profiles.js';
import { referenceById } from '../manufacturer/references.js';
import type { LimitKey } from '../manufacturer/types.js';
import { isOpen, sanitizeText, type MonitoringEvent } from '../monitoring/events.js';
import type { Intervention } from '../monitoring/interventions.js';
import type { Quantity } from '../units.js';
import {
  addDays, binFor, BUCKET_MS, daysBetween, DAY, holesOf, HOUR, lineSeries, MINUTE, QUANTITIES, SeriesCollector,
  type Metric, type Point,
} from './chartData.js';
import {
  limitsOf, readWindow, typicalRun, type Collected, type DayStats, type Hooks, type Limits,
} from './collect.js';
import {
  alarmComments, classText, compressorComments, coverageComments, energyComments, flowComments, formatFor, pressureComments, type Format,
} from './comments.js';
import { comparisonBlocks, runComparison, type ComparisonPlan } from './compare.js';
import { toCsv, type CsvValue } from './csv.js';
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

/** A coverage under this is worth saying. */
const GOOD_COVERAGE = 0.9;
const MARKERS = 6;
const SUMMARY_PRIORITIES = 4;
const MAX_PRIORITIES = 5;
const SIGNIFICANT_EVENTS = 3;
const EVENT_ROWS = 60;
/** Dates listed for one code before "and N more". */
const EPISODE_DATES = 6;

/** The user's text as written, line by line, without markup or control characters. */
function userText(value: unknown, max: number): string {
  if (typeof value !== 'string') return '';
  return value.slice(0, max).split(/\r?\n/).flatMap((line) => sanitizeText(line, max) ?? []).join('\n');
}

/** A device name without what could identify the account or the hardware. */
function deviceName(value: unknown): string | null {
  const name = sanitizeText(value, 60);
  if (name === null) return null;
  return name.replace(/\S+@\S+/g, '…').replace(/(\d{1,3}\.){3}\d{1,3}/g, '…').replace(/[A-Za-z0-9_-]*\d{6,}[A-Za-z0-9_-]*/g, '…');
}

interface Context {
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
}

interface TimeChartOptions {
  title: string;
  unit: string;
  lines: readonly Line[];
  /** Readings of a window; the whole period when left out. */
  window?: { series: SeriesCollector; from: number; to: number; fromBuckets: boolean };
  thresholds?: ChartSpec['thresholds'];
  bands?: ChartSpec['bands'];
  note?: string;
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
  if (data.staleReadings > 0) list.push(format.tr('exclusion.stale', { count: data.staleReadings }));
  const missing = daysBetween(data.period.from, data.period.to < data.today ? data.period.to : data.today).length - data.days.length;
  if (missing > 0) list.push(format.tr('exclusion.days', { count: missing }));
  return list;
}

function markers(context: Context, from: number, to: number): NonNullable<ChartSpec['markers']> {
  const { format } = context;
  return context.interventions
    .filter((item) => item.time >= from && item.time <= to)
    .slice(-MARKERS)
    .map((item) => ({ at: item.time, label: `${format.date(item.time)} ${format.t(`interventions.type.${item.type}`)}` }));
}

/** null without a single value to draw. */
function timeChart(context: Context, options: TimeChartOptions): ChartSpec | null {
  const { data, format } = context;
  const series = options.window?.series ?? data.series;
  const from = options.window?.from ?? data.start;
  const to = options.window?.to ?? data.end;
  const lists: Point[][] = [];
  const drawn: ChartSeries[] = [];
  let coverage = 0;
  let points = 0;
  for (const line of options.lines) {
    const list = series.points(line.metric);
    if (list.length === 0) continue;
    const quantity = QUANTITIES[line.metric];
    lists.push(list);
    points += list.length;
    coverage = Math.max(coverage, options.window
      ? Math.min(1, list.length / Math.max(1, (to - from) / (options.window.fromBuckets ? BUCKET_MS : data.intervalMs)))
      : Math.min(1, (data.metricCounts[line.metric] ?? 0) / data.expected));
    drawn.push(lineSeries(line.label, list, {
      envelope: line.envelope,
      convert: quantity ? (value) => format.convert(value, quantity) : undefined,
    }));
  }
  if (drawn.length === 0) return null;
  const fromBuckets = options.window?.fromBuckets ?? data.days.some((day) => day.basis !== 'minute');
  const hasReadings = options.window ? !options.window.fromBuckets : data.days.some((day) => day.basis === 'minute');
  return {
    title: options.title,
    unit: options.unit,
    x: { kind: 'time', from, to },
    series: drawn,
    thresholds: options.thresholds,
    bands: options.bands,
    markers: markers(context, from, to),
    gaps: holesOf(lists, from, to),
    meta: {
      source: options.window ? sourceLabel(context, new Set([options.window.fromBuckets ? 'quarter' : 'minute'])) : sourceLabel(context, basisOf(context)),
      period: from === data.start && to === data.end
        ? `${format.day(data.period.from)} – ${format.date(data.end - 1)}`
        : `${format.dateTime(from)} – ${format.dateTime(to)}`,
      resolution: resolutionLabel(context, series.binMs, fromBuckets, hasReadings),
      points,
      coverage,
      exclusions: exclusions(context),
    },
    note: options.note,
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
      resolution: format.tr('resolution.day'),
      points,
      coverage: total > 0 ? have / total : null,
      exclusions: exclusions(context),
    },
    note,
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
      exclusions: exclusions(context),
    },
    note,
  };
}

function categoryChart(context: Context, title: string, unit: string, categories: readonly string[], label: string, values: readonly (number | null)[]): ChartSpec | null {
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
      points: values.filter((value) => value !== null).length,
      coverage: context.coverage,
      exclusions: exclusions(context),
    },
  };
}

const chartBlocks = (chart: ChartSpec | null, missing?: string): Block[] => {
  if (chart) return [{ kind: 'chart', chart }];
  return missing ? [{ kind: 'paragraph', text: missing, small: true }] : [];
};

const noData = (context: Context, title: string) => context.format.tr('no_data_for', { title });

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

/** The readings of a window as a series of their own. */
async function windowSeries(context: Context, from: number, to: number) {
  const { sources, data } = context;
  const { samples, buckets } = await readWindow(sources, data.zone, data.journal, from, to);
  const span = to - from;
  const series = new SeriesCollector(from, binFor(span), data.zone, data.intervalMs);
  const all = [
    ...samples.map((sample) => ({ time: sample.time, sample, bucket: null })),
    ...buckets.map((bucket) => ({ time: bucket.time + BUCKET_MS / 2, sample: null, bucket })),
  ].sort((a, b) => a.time - b.time);
  for (const item of all) {
    if (item.sample) series.addSample(item.sample);
    else series.addBucket(item.bucket!);
  }
  return {
    window: {
      series, from, to, fromBuckets: samples.length === 0 && buckets.length > 0,
    },
    samples,
  };
}

/* Events. */

function eventTitle(context: Context, event: MonitoringEvent): string {
  const { format } = context;
  if (event.code.startsWith('alarm:')) {
    if (event.origin === 'DATA_QUALITY') return format.tr('event.cloud_lost');
    return format.tr('event.alarm', { code: displayCode(event.nativeCode) });
  }
  return (HEALTH_CHECKS as readonly string[]).includes(event.code) ? format.t(`health.${event.code}.title`) : format.tr('event.other');
}

function catalogued(context: Context, code: number | null) {
  const entry = code === null ? null : alarmEntry(code);
  return entry ? { entry, text: alarmText(entry, context.format.language) } : null;
}

function eventDescription(context: Context, event: MonitoringEvent): string {
  const { format } = context;
  if (event.code.startsWith('alarm:')) {
    const reported = sanitizeText(event.context.description, 200);
    const known = catalogued(context, event.nativeCode);
    const parts = [reported, known && known.text.meaning !== reported ? known.text.meaning : null].filter(Boolean);
    return parts.length > 0 ? parts.join(' — ') : format.tr('event.undocumented');
  }
  return eventTitle(context, event);
}

/** The quantity of the value a health check measures. */
function measureQuantity(check: HealthCheck, variant: string | null): Quantity | 'starts' | 'minutes' | 'count' | null {
  if (check === 'short_cycling') return 'starts';
  if (check === 'defrost_long' || check === 'unit_silent') return 'minutes';
  if (check === 'defrost_frequent') return 'count';
  const quantities = HEALTH_VALUE_QUANTITIES[check];
  const key = {
    pressure_low: 'pressure',
    pressure_drop: 'pressure',
    pressure_high: 'pressure',
    pressure_trend: 'pressure',
    circulation: 'flow',
    flow_trend: 'flow',
    no_heat: 'delta',
    slow_heating: 'temperature',
    dhw_cold: 'temperature',
    discharge_high: 'temperature',
    refrigerant: 'dischargeGap',
    backup_heater: 'outdoor',
  }[check as string];
  return (key ? quantities?.[key] : undefined) ?? (variant === 'flow_high' ? 'flow' : null);
}

function eventValue(context: Context, event: MonitoringEvent): string | null {
  const { format } = context;
  if (event.extreme === null || event.code.startsWith('alarm:')) return null;
  const quantity = measureQuantity(event.code as HealthCheck, event.variant);
  if (quantity === null) return format.number(event.extreme, 2);
  if (quantity === 'starts') return format.tr('event.starts_per_hour', { n: format.number(event.extreme) });
  if (quantity === 'minutes') return format.duration(event.extreme * MINUTE);
  if (quantity === 'count') return format.number(event.extreme, 0);
  return format.value(event.extreme, quantity);
}

/** The reference of an event: a document for the manufacturer's, else whose rule it is. */
function eventReference(context: Context, event: MonitoringEvent): string {
  const { format, limits } = context;
  if (event.code.startsWith('alarm:')) {
    const known = catalogued(context, event.nativeCode);
    const source = known?.entry.sources[0];
    return source
      ? format.tr('reference.alarm', { document: source.document, page: source.page })
      : format.t(`monitoring.origin.${event.origin}`);
  }
  const reference = event.reference === null ? null : referenceById(event.reference);
  // a model's own figure is only given once the model is confirmed
  if (reference?.document && reference.value !== null && (reference.models.length === 0 || !limits.profile.generic)) {
    return format.tr('reference.document', {
      value: `${format.number(reference.value, 2)} ${reference.unit ?? ''}`.trim(), document: reference.document, page: reference.page ?? '–',
    });
  }
  return format.t(`monitoring.origin.${event.origin}`);
}

function eventChecks(context: Context, event: MonitoringEvent): string {
  if (event.code.startsWith('alarm:')) {
    return catalogued(context, event.nativeCode)?.text.checks ?? context.format.tr('event.check_manual');
  }
  return event.checks.map((key) => context.format.t(key)).join('. ');
}

function eventState(context: Context, event: MonitoringEvent): string {
  const { format } = context;
  const state = format.t(`monitoring.state.${event.state}`);
  return event.resolution ? `${state} (${format.t(`monitoring.resolution.${event.resolution}`)})` : state;
}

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

const metricOf = (event: MonitoringEvent): Metric => (
  EVENT_METRICS[event.code.startsWith('alarm:') && event.nativeCode !== null
    ? `alarm:${decodeCode(event.nativeCode).value}` : event.code] ?? 'waterOut');

function eventFinding(context: Context, event: MonitoringEvent): Finding {
  const { format } = context;
  const alarm = event.code.startsWith('alarm:');
  const value = eventValue(context, event);
  const checks = eventChecks(context, event);
  const fact = alarm ? eventDescription(context, event) : format.tr('priority.seen', { count: event.occurrences });
  return {
    level: event.level,
    score: score(event.level, isOpen(event), event.occurrences, event.observedMs, event.confidence),
    time: event.lastSeen,
    title: eventTitle(context, event),
    fact: alarm ? `${fact} (${format.tr('priority.seen', { count: event.occurrences })})` : fact,
    date: event.firstSeen === event.lastSeen
      ? format.dateTime(event.firstSeen) : `${format.dateTime(event.firstSeen)} → ${format.dateTime(event.lastSeen)}`,
    duration: format.tr('priority.observed', { duration: format.duration(event.observedMs) }),
    value: value ?? undefined,
    reference: eventReference(context, event),
    state: eventState(context, event),
    hypothesis: event.cause ? format.t(event.cause) : undefined,
    check: checks,
    checks: alarm ? [checks] : event.checks.map((key) => format.t(key)),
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
  const checksOf = (check: string, count: number) => Array.from({ length: count }, (_, i) => t(`monitoring.check.${check}.${i + 1}`));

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
      fact: tr('priority.excursions', { count: own.length }),
      date: `${format.dateTime(own[0]!.start)} → ${format.dateTime(own[own.length - 1]!.end)}`,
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
  if (summary) {
    const { pressureRange, flowRange } = summary.hydraulic;
    if (limits.pressureRange?.min != null && !has('pressure_low')) {
      excursions(pressureRange.episodes, 'below', 'pressure_below', 'pressure', limits.pressureRange.min, 'pressureMinBar', ['pressure_low', 3], 'pressure');
    }
    if (limits.pressureRange?.max != null && !has('pressure_high')) {
      excursions(pressureRange.episodes, 'above', 'pressure_above', 'pressure', limits.pressureRange.max, 'pressureMaxBar', ['pressure_high', 2], 'pressure');
    }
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
        fact: tr('priority.short_cycling', {
          count: cycling.length, starts: cycling.reduce((sum, item) => sum + item.starts, 0),
        }),
        date: `${format.dateTime(cycling[0]!.start)} → ${format.dateTime(cycling[cycling.length - 1]!.end)}`,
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
        fact: tr('priority.long_defrosts', { count: long.length }),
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
      fact: [sanitizeText(alarm.text, 200), known?.text.meaning].filter(Boolean).join(' — ') || tr('event.undocumented'),
      date: `${format.dateTime(alarm.first)} → ${format.dateTime(alarm.last)}`,
      duration: tr('priority.episodes', { count: alarm.episodes }),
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

/** The priorities as a compact table, for the two page summary. */
function priorityTable(context: Context, findings: readonly Finding[]): Block {
  const { format } = context;
  const { t, tr } = format;
  const colon = t('report.render.colon');
  const line = (label: string, value: string | undefined) => (value ? `${t(`report.render.${label}`)}${colon}${value}` : null);
  const priority = {
    high: 'priorityHigh', medium: 'priorityMedium', low: 'priorityLow', info: 'priorityInfo',
  } as const;
  return {
    kind: 'table',
    columns: [
      { label: tr('priority.column_item'), width: 26 },
      { label: tr('priority.column_facts'), width: 39 },
      { label: tr('priority.column_check'), width: 35 },
    ],
    rows: findings.map((item, i) => [
      `${i + 1}. ${item.title}\n${t(`report.render.${priority[PRIORITY_OF[item.level]]}`)}\n${item.fact}`,
      [line('date', item.date), line('duration', item.duration), line('value', item.value), line('reference', item.reference), line('state', item.state)]
        .filter(Boolean).join('\n'),
      [line('hypothesis', item.hypothesis), line('check', item.check)].filter(Boolean).join('\n'),
    ]),
  };
}

function priorityItems(findings: readonly Finding[]): Block {
  return {
    kind: 'items',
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
  const name = generic ? t('manufacturer.profile.generic') : profile.name;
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
    short: generic ? 'Generic' : profile.name,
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
      value: hasData || context.events.length > 0 ? String(alarms) : null,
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
  let note = tr('chart.pressure_period');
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
  return chartBlocks(chart, noData(context, title));
}

function variationBlocks(context: Context): Block[] {
  const {
    format, data, summary, limits, coverage,
  } = context;
  const sentences = [
    ...alarmComments(format, activeAlarms(context), data.days.length > 0),
    ...pressureComments(format, {
      days: data.days,
      coverage,
      correlation: data.pressureReturn.correlation(),
      interventions: context.within.map((item) => ({ day: data.zone.dayOf(item.time), label: format.t(`interventions.type.${item.type}`) })),
      range: limits.pressureRange ? summary?.hydraulic.pressureRange ?? null : null,
      limits: limits.pressureRange,
    }),
    ...flowComments(format, summary, coverage),
    ...compressorComments(format, summary, coverage),
    ...energyComments(format, summary),
    ...coverageComments(format, coverage, data.days.length),
  ];
  return [
    { kind: 'heading', text: format.tr('heading.variations') },
    { kind: 'paragraph', text: sentences.map((sentence) => `• ${sentence}`).join('\n') },
  ];
}

function technicianChecks(context: Context, findings: readonly Finding[]): string[] {
  const { tr } = context.format;
  const own = findings.flatMap((item) => item.checks.slice(0, 2));
  return [...new Set([...own.slice(0, 4), tr('check.pressure_gauge'), tr('check.filter'), tr('check.safety_valve'), tr('check.leaks')])].slice(0, 7);
}

function noteBlocks(context: Context): Block[] {
  const { request, format } = context;
  const blocks: Block[] = [];
  for (const [key, text] of [['user_note', userText(request.note, MAX_NOTE)], ['technician_note', userText(request.technicianNote, MAX_NOTE)]] as const) {
    if (text) blocks.push({ kind: 'heading', text: format.tr(`heading.${key}`) }, { kind: 'paragraph', text });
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
  const perDay = DAY / data.intervalMs;
  const minute = data.days.filter((day) => day.basis === 'minute');
  if (minute.length === 0) {
    const latest = data.days.filter((day) => day.basis !== 'digest').pop();
    return latest ? { day: latest.day, reason: tr('window.buckets') } : null;
  }
  const whole = minute.filter((day) => day.readings >= 0.8 * perDay);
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
  const most = [...candidates].sort((a, b) => b.readings - a.readings || b.day.localeCompare(a.day))[0]!;
  return { day: most.day, reason: tr('window.most_readings') };
}

function temperatureRows(context: Context): (string | null)[][] {
  const { data, format } = context;
  const metrics: Metric[] = ['outdoor', 'room', 'roomTarget', 'waterTarget', 'waterOut', 'waterIn', 'exchangerOut', 'dhw', 'dhwTarget', 'discharge'];
  const latestTime = data.last?.time ?? Math.max(0, ...Object.values(data.latest).map((item) => item.time));
  const cells = metrics.flatMap((metric) => {
    const latest = data.latest[metric];
    if (!latest) return [];
    // an older value is shown with its own time, never as the last reading's
    const old = latestTime - latest.time > HOUR ? ` (${format.dateTime(latest.time)})` : '';
    return [[format.tr(`series.${metric}`), `${format.value(latest.value, 'temperature')!}${old}`]];
  });
  const rows: (string | null)[][] = [];
  for (let i = 0; i < cells.length; i += 2) rows.push([...cells[i]!, ...(cells[i + 1] ?? ['', ''])]);
  return rows;
}

function energyEntries(context: Context): { key: string; value: string | null }[] {
  const { format, summary, data } = context;
  const { tr, t } = format;
  const energy = summary?.energy.csnet;
  const usable = energy && energy.days > 0 ? energy : null;
  const excluded = energy ? Object.entries(energy.excludedDays).filter(([, n]) => n > 0)
    .map(([reason, n]) => `${t(`analytics.energy_excluded.${reason}`)} (${n})`).join('; ') : '';
  const backup = summary?.dhw.backupHeater;
  return [
    { key: tr('energy.electricity'), value: usable ? `${format.number(usable.electricityKwh)} kWh` : null },
    { key: tr('energy.heat'), value: usable ? `${format.number(usable.heatKwh)} kWh` : null },
    { key: tr('energy.cop'), value: usable && usable.cop !== null ? format.number(usable.cop, 2) : null },
    { key: tr('energy.backup'), value: backup ? format.duration(backup.minutes * MINUTE) : null },
    {
      key: tr('energy.reliability'),
      value: usable
        ? [tr('energy.days', { used: usable.days, total: data.days.length }), excluded, tr('energy.counters')].filter(Boolean).join('. ')
        : tr('energy.none'),
    },
  ];
}

function reservations(context: Context): string[] {
  const { format, data, sources } = context;
  const { tr } = format;
  const list = [tr('reservation.coverage', { coverage: format.percent(context.coverage), days: data.days.length })];
  const old = data.days.filter((day) => day.basis === 'digest').length;
  const buckets = data.days.filter((day) => day.basis === 'quarter').length;
  if (old > 0) list.push(tr('reservation.digest_days', { count: old }));
  if (buckets > 0) list.push(tr('reservation.quarter_days', { count: buckets }));
  if (!sources.journalEnabled) list.push(tr('reservation.journal_off'));
  if (data.staleReadings > 0) list.push(tr('exclusion.stale', { count: data.staleReadings }));
  list.push(tr('reservation.values'));
  return list;
}

function references(context: Context): string {
  const { tr } = context.format;
  const list = [tr('reference.manual_iom'), tr('reference.manual_sm')];
  if (!context.limits.profile.generic) list.push(tr('reference.manual_tc'));
  else list.push(tr('reference.not_confirmed'));
  return list.join('\n');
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
        note: observed ? tr('kpi.starts_note', { starts: observed.starts, hours: format.number(observed.observableHours) }) : undefined,
      },
      {
        label: tr('kpi.median_run'),
        value: observed?.runMinutes.median != null ? format.number(observed.runMinutes.median) : null,
        unit: 'min',
        note: observed ? tr('kpi.runs_note', { count: observed.completeRuns }) : undefined,
      },
      {
        label: tr('kpi.outdoor'),
        value: data.outdoor.n > 0 ? format.plain(data.outdoor.sum / data.outdoor.n, 'temperature') : null,
        unit: format.symbol('temperature'),
      },
    ],
  }];

  const chosen = representativeDay(context);
  const title = tr('chart.frequency');
  let chart: ChartSpec | null = null;
  if (chosen) {
    const from = data.zone.startOf(chosen.day);
    const to = Math.min(data.zone.startOf(addDays(chosen.day, 1)), data.end);
    const { window } = await windowSeries(context, from, to);
    chart = timeChart(context, {
      title, unit: 'Hz', lines: [{ metric: 'compressorHz', label: tr('series.compressorHz') }], window, note: chosen.reason,
    });
  }
  blocks.push(...chartBlocks(chart, noData(context, title)));

  const flowTitle = tr('chart.flow_pump');
  blocks.push(...chartBlocks(scatterChart(
    context,
    flowTitle,
    format.symbol('flow'),
    { label: tr('axis.pump') },
    'flow',
    [{ label: tr('series.flow'), points: data.flowPump.points() }],
    data.flowPump.n,
    Math.min(1, (data.metricCounts.flow ?? 0) / data.expected),
  ), noData(context, flowTitle)));
  const steps = summary?.hydraulic.flowByPumpSpeed.filter((item) => item.label !== 'unknown') ?? [];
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
        `${classText(item.label)} %`,
        format.plain(item.flow.median, 'flow'),
        `${format.plain(item.flow.p10, 'flow')} – ${format.plain(item.flow.p90, 'flow')}`,
        String(item.flow.n),
      ]),
    });
  }

  blocks.push({ kind: 'heading', text: tr('heading.energy') }, { kind: 'keyValues', entries: energyEntries(context) });

  const rows = temperatureRows(context);
  if (rows.length > 0) {
    blocks.push(
      { kind: 'heading', text: data.last ? tr('heading.temperatures_at', { date: format.dateTime(data.last.time) }) : tr('heading.temperatures') },
      {
        kind: 'table',
        columns: [
          { label: tr('table.measure'), width: 30 }, { label: tr('table.value'), width: 20, align: 'right' },
          { label: tr('table.measure'), width: 30 }, { label: tr('table.value'), width: 20, align: 'right' },
        ],
        rows,
      },
    );
  }
  blocks.push(
    { kind: 'heading', text: tr('heading.reservations') },
    { kind: 'paragraph', text: reservations(context).map((line) => `• ${line}`).join('\n') },
    { kind: 'heading', text: tr('heading.references') },
    { kind: 'paragraph', text: references(context), small: true },
  );
  return { title: tr('section.cycles'), blocks };
}

/* The sections of the detailed report. */

function statisticsTable(context: Context): Block {
  const { format, summary, limits } = context;
  const { tr } = format;
  const exchanger = summary?.thermal.exchangerRise;
  const row = (
    label: string,
    stats: PeriodSummary['hydraulic']['pressure'] | undefined,
    quantity: Quantity,
    range: PeriodSummary['hydraulic']['pressureRange'] | null,
  ) => {
    const show = (value: number | null | undefined) => (value === null || value === undefined ? '–' : format.plain(value, quantity)!);
    return [
      `${label} (${format.symbol(quantity)})`,
      show(stats?.min), show(stats?.max), show(stats?.mean), show(stats?.median), show(stats?.p10), show(stats?.p90),
      range && range.observedMinutes > 0 ? format.duration((range.belowMinutes + range.aboveMinutes) * MINUTE) : tr('table.no_range'),
      range && range.observedMinutes > 0 ? String(range.episodes.length) : '–',
    ];
  };
  return {
    kind: 'table',
    columns: [
      { label: tr('table.measure'), width: 22 },
      { label: tr('table.min'), width: 8, align: 'right' },
      { label: tr('table.max'), width: 8, align: 'right' },
      { label: tr('table.mean'), width: 9, align: 'right' },
      { label: tr('table.median'), width: 9, align: 'right' },
      { label: 'P10', width: 8, align: 'right' },
      { label: 'P90', width: 8, align: 'right' },
      { label: tr('table.out_of_range'), width: 16, align: 'right' },
      { label: tr('table.episodes'), width: 12, align: 'right' },
    ],
    rows: [
      row(tr('series.pressure'), summary?.hydraulic.pressure, 'pressure', limits.pressureRange ? summary?.hydraulic.pressureRange ?? null : null),
      row(tr('series.flow'), summary?.hydraulic.flow, 'flow', limits.flowRange ? summary?.hydraulic.flowRange ?? null : null),
      row(tr('series.deltaT'), exchanger, 'temperature_delta', null),
    ],
  };
}

function hydraulicSection(context: Context, wholeShown: boolean): ReportSection {
  const { data, format } = context;
  const { tr } = format;
  const blocks: Block[] = [statisticsTable(context), { kind: 'paragraph', text: tr('hydraulic.note'), small: true }];
  const time = (key: string, metric: Metric, unit: string, extra: Partial<TimeChartOptions> = {}) => {
    const title = tr(`chart.${key}`);
    blocks.push(...chartBlocks(timeChart(context, {
      title, unit, lines: [{ metric, label: tr(`series.${metric}`), envelope: true }], ...extra,
    }), noData(context, title)));
  };
  if (wholeShown) blocks.push({ kind: 'paragraph', text: tr('hydraulic.pressure_above'), small: true });
  else time('pressure_full', 'pressure', format.symbol('pressure'), pressureThresholds(context));
  const title = tr('chart.pressure_return');
  blocks.push(...chartBlocks(scatterChart(
    context,
    title,
    format.symbol('pressure'),
    { label: `${tr('series.waterIn')} (${format.symbol('temperature')})`, quantity: 'temperature' },
    'pressure',
    [{ label: tr('series.pressure'), points: data.pressureReturn.points() }],
    data.pressureReturn.n,
    Math.min(1, (data.metricCounts.pressure ?? 0) / data.expected),
  ), noData(context, title)));
  time('flow', 'flow', format.symbol('flow'), context.limits.flowRange?.min != null ? {
    thresholds: [{
      value: format.convert(context.limits.flowRange.min, 'flow'),
      label: tr('threshold.flow_min', { value: format.value(context.limits.flowRange.min, 'flow')! }),
    }],
  } : {});
  time('pump', 'pumpSpeed', '%');
  time('delta', 'deltaT', format.symbol('temperature_delta'));
  return { title: tr('section.hydraulic'), blocks };
}

async function exampleCycle(context: Context): Promise<Block[]> {
  const { data, format } = context;
  const { tr } = format;
  const chosen = representativeDay(context, false);
  if (!chosen || !data.journal.has(chosen.day)) return [{ kind: 'paragraph', text: tr('cycle.none'), small: true }];
  const from = data.zone.startOf(chosen.day);
  const { samples } = await windowSeries(context, from, data.zone.startOf(addDays(chosen.day, 1)));
  const run = typicalRun(samples, Math.max(95_000, data.intervalMs * 1.5 + 5_000));
  if (!run) return [{ kind: 'paragraph', text: tr('cycle.none'), small: true }];
  // two hours at least, for the time axis to carry hours
  const margin = Math.max(10 * MINUTE, (2 * HOUR - (run.stop - run.start)) / 2);
  const { window } = await windowSeries(context, run.start - margin, run.stop + margin);
  const chart = (key: string, unit: string, metrics: Metric[]) => chartBlocks(timeChart(context, {
    title: tr(`chart.${key}`), unit, lines: metrics.map((metric) => ({ metric, label: tr(`series.${metric}`) })), window,
  }));
  return [
    { kind: 'heading', text: tr('cycle.title', { date: format.dateTime(run.start), duration: format.duration(run.stop - run.start) }) },
    ...chart('cycle_water', format.symbol('temperature'), ['waterOut', 'waterIn', 'waterTarget', 'exchangerOut']),
    ...chart('cycle_flow', format.symbol('flow'), ['flow']),
    ...chart('cycle_frequency', 'Hz', ['compressorHz']),
  ];
}

async function compressorSection(context: Context): Promise<ReportSection> {
  const { format, summary, data } = context;
  const { tr, t } = format;
  const run = summary?.compressor.heating;
  const blocks: Block[] = [{ kind: 'paragraph', text: tr('compressor.note'), small: true }];
  const daily = (key: string, unit: string, value: DailyLine['value']) => {
    const title = tr(`chart.${key}`);
    const uncounted = data.days.filter((day) => day.basis === 'quarter').length;
    const note = uncounted > 0 ? tr('reservation.quarter_days', { count: uncounted }) : undefined;
    blocks.push(...chartBlocks(dailyChart(context, title, unit, [{ label: title, value, style: 'bars' }], note), noData(context, title)));
  };
  daily('starts_day', tr('unit.count'), (day) => day.starts);
  daily('starts_hour', tr('unit.per_hour'), (day) => (day.starts === null || !day.observableHours ? null : day.starts / day.observableHours));

  if (summary && run && run.completeRuns > 0) {
    const labels = RUN_BINS.map((bin) => `${bin} min`);
    blocks.push(...chartBlocks(categoryChart(context, tr('chart.run_histogram'), tr('unit.count'), labels, tr('series.runs'), RUN_BINS.map((bin) => run.runHistogram[bin]))));
    const stops = data.digest?.compressor.heating.stops ?? [];
    const bounds = [5, 10, 15, 30, 60];
    const counts = RUN_BINS.map((_, i) => stops.filter((value) => (i === 0 || value >= bounds[i - 1]!) && (i === bounds.length || value < bounds[i]!)).length);
    blocks.push(...chartBlocks(categoryChart(context, tr('chart.stop_histogram'), tr('unit.count'), labels, tr('series.stops'), counts)));
    const rows = run.byClass.outdoor.filter((row) => row.medianRunMinutes !== null && row.label !== 'unknown');
    blocks.push(...chartBlocks(categoryChart(
      context,
      tr('chart.run_outdoor'),
      'min',
      rows.map((row) => `${classText(row.label)} °C`),
      tr('series.median_run'),
      rows.map((row) => row.medianRunMinutes),
    )));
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
          String(Object.values(levels).reduce((a, b) => a + b, 0)),
          (['high', 'medium', 'low'] as const).filter((level) => levels[level]).map((level) => `${t(`analytics.confidence.${level}`)} ${levels[level]}`).join(', '),
          t(`analytics.stop_cause.${cause}.hypothesis`),
        ]];
      }),
    }, { kind: 'paragraph', text: tr('stops.caution'), small: true });
  }
  blocks.push(...await exampleCycle(context));
  return { title: tr('section.compressor'), blocks };
}

function thermalSection(context: Context): ReportSection {
  const { format, summary, data } = context;
  const { tr, t } = format;
  const blocks: Block[] = [];
  const degrees = format.symbol('temperature');
  const time = (key: string, unit: string, metrics: Metric[]) => {
    const title = tr(`chart.${key}`);
    blocks.push(...chartBlocks(timeChart(context, {
      title, unit, lines: metrics.map((metric, i) => ({ metric, label: tr(`series.${metric}`), envelope: i === 0 })),
    }), noData(context, title)));
  };
  time('air', degrees, ['outdoor', 'room', 'roomTarget']);
  time('water', degrees, ['waterOut', 'waterIn', 'waterTarget', 'exchangerOut']);
  time('heat', 'kW', ['heatKw']);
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
  ), noData(context, title)));

  blocks.push({ kind: 'heading', text: tr('heading.settings') });
  const repeated = new Map<string, { time: number; last: number; text: string; count: number }>();
  for (const change of data.changes) {
    let text: string;
    if (change.kind === 'pump_speed') text = `${t('monitoring.observed.pump_speed')}${t('report.render.colon')}${change.from} % → ${change.to} %`;
    else text = tr('thermal.curve_changed', { from: sanitizeText(change.from, 80) ?? '', to: sanitizeText(change.to, 80) ?? '' });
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
      text: [t(`interventions.type.${item.type}`), item.oldValue && item.newValue ? `${item.oldValue} → ${item.newValue}` : item.newValue, item.description]
        .filter(Boolean).join(' — '),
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

function energySection(context: Context): ReportSection {
  const { format, data } = context;
  const { tr } = format;
  const blocks: Block[] = [{ kind: 'keyValues', entries: energyEntries(context) }, { kind: 'paragraph', text: tr('energy.no_scop'), small: true }];
  const title = tr('chart.energy_daily');
  // bars for a few weeks; beyond, lines stay readable and far lighter
  const style = data.days.length <= 31 ? 'bars' : 'line';
  blocks.push(...chartBlocks(dailyChart(context, title, 'kWh', [
    { label: tr('energy.electricity'), value: (day) => day.electricityKwh, style },
    { label: tr('energy.heat'), value: (day) => day.heatKwh, style },
  ]), noData(context, title)));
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
  ], tr('energy.cop_note')), noData(context, copTitle)));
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
  ), noData(context, scatterTitle)));
  const backup = tr('chart.backup');
  if (data.days.some((day) => (day.backupMinutes ?? 0) > 0)) {
    blocks.push(...chartBlocks(dailyChart(context, backup, 'min', [{ label: backup, value: (day) => day.backupMinutes, style: 'bars' }])));
  } else blocks.push({ kind: 'paragraph', text: tr('energy.no_backup'), small: true });
  return { title: tr('section.energy'), blocks };
}

function dhwSection(context: Context): ReportSection {
  const { format, summary } = context;
  const { tr } = format;
  const blocks: Block[] = [];
  const title = tr('chart.dhw');
  blocks.push(...chartBlocks(timeChart(context, {
    title,
    unit: format.symbol('temperature'),
    lines: [{ metric: 'dhw', label: tr('series.dhw'), envelope: true }, { metric: 'dhwTarget', label: tr('series.dhwTarget') }],
  }), noData(context, title)));
  const dhw = summary?.dhw;
  if (dhw && (dhw.tank.n > 0 || dhw.dhwMinutes > 0)) {
    blocks.push({
      kind: 'keyValues',
      entries: [
        { key: tr('dhw.cycles'), value: String(dhw.cycles) },
        { key: tr('dhw.time'), value: format.duration(dhw.dhwMinutes * MINUTE) },
        { key: tr('dhw.boost'), value: format.duration(dhw.boostMinutes * MINUTE) },
        { key: tr('dhw.reheat'), value: dhw.reheatMinutes.median === null ? null : format.duration(dhw.reheatMinutes.median * MINUTE) },
        { key: tr('dhw.legionella'), value: format.duration(dhw.legionellaMinutes * MINUTE) },
        { key: tr('dhw.heater'), value: format.duration(dhw.dhwHeater.minutes * MINUTE) },
      ],
    });
  }
  blocks.push({ kind: 'heading', text: tr('heading.defrost') });
  const defrost = summary?.defrost;
  if (defrost && defrost.episodes > 0) {
    blocks.push({
      kind: 'paragraph',
      text: tr('defrost.summary', {
        count: defrost.episodes,
        rate: defrost.perRunningHour === null ? '–' : format.number(defrost.perRunningHour, 2),
        median: defrost.minutes.median === null ? '–' : format.number(defrost.minutes.median),
      }),
    }, {
      kind: 'table',
      columns: [
        { label: tr('series.outdoor'), width: 30 },
        { label: tr('defrost.count'), width: 20, align: 'right' },
        { label: tr('defrost.hours'), width: 25, align: 'right' },
        { label: tr('defrost.median'), width: 25, align: 'right' },
      ],
      rows: defrost.byOutdoor.map((row) => [
        row.label === 'unknown' ? format.t('report.render.unknown') : `${classText(row.label)} °C`,
        String(row.episodes),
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
  const temperatures = timeChart(context, {
    title: tr('chart.refrigerant'),
    unit: format.symbol('temperature'),
    lines: (['discharge', 'evaporator', 'gas', 'liquid'] as const).map((metric) => ({ metric, label: tr(`series.${metric}`) })),
  });
  const pressures = data.series.has('dischargePressure') || data.series.has('suctionPressure') ? timeChart(context, {
    title: tr('chart.refrigerant_pressure'),
    unit: format.symbol('pressure'),
    lines: (['dischargePressure', 'suctionPressure'] as const).map((metric) => ({ metric, label: tr(`series.${metric}`) })),
  }) : null;
  blocks.push(...chartBlocks(temperatures), ...chartBlocks(pressures));
  blocks.push({ kind: 'paragraph', text: temperatures || pressures ? tr('refrigerant.note') : tr('refrigerant.none') });
  return { title: tr('section.refrigerant'), blocks };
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
      { label: tr('events.when'), width: 17 },
      { label: tr('events.code'), width: 14 },
      { label: tr('events.description'), width: 24 },
      { label: tr('events.value'), width: 15 },
      { label: tr('events.state'), width: 13 },
      { label: tr('events.check'), width: 17 },
    ],
    rows: groups.slice(0, EVENT_ROWS).map((group) => {
      const event = group.latest;
      const dates = [...group.starts].sort((a, b) => a - b);
      const shown = dates.slice(-EPISODE_DATES).map((start) => format.date(start));
      const more = group.occurrences - shown.length;
      const value = eventValue(context, event);
      const comment = sanitizeText(event.comment);
      return [
        [
          `${format.dateTime(group.first)} → ${format.dateTime(group.last)}`,
          tr('priority.observed', { duration: format.duration(group.observedMs) }),
          group.occurrences > 1 ? `${shown.join(', ')}${more > 0 ? ` ${tr('events.more', { count: more })}` : ''}` : null,
        ].filter(Boolean).join('\n'),
        [
          event.code.startsWith('alarm:') ? displayCode(event.nativeCode) : eventTitle(context, event),
          t(`monitoring.origin.${event.origin}`),
          t(`monitoring.level.${group.level}`),
        ].join('\n'),
        [eventDescription(context, event), comment ? `${tr('events.comment')}${t('report.render.colon')}${comment}` : null].filter(Boolean).join('\n'),
        [value ?? '–', eventReference(context, event)].join('\n'),
        `${tr('events.times', { count: group.occurrences })}\n${eventState(context, event)}`,
        eventChecks(context, event),
      ];
    }),
  });
  if (groups.length > EVENT_ROWS) blocks.push({ kind: 'paragraph', text: tr('events.truncated', { count: groups.length - EVENT_ROWS }), small: true });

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
      ...(metric === 'pressure' ? pressureThresholds(context) : {}),
    })));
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
  const suggested = [...new Set([
    ...findings.flatMap((item) => item.checks),
    tr('sheet.app_readings'),
    tr('sheet.app_events'),
    tr('sheet.app_expansion'),
  ])].slice(0, 10);
  return {
    title: tr('section.checklist'),
    newPage: true,
    blocks: [
      { kind: 'heading', text: tr('sheet.documented') },
      { kind: 'paragraph', text: tr('sheet.documented_source'), small: true },
      { kind: 'checklist', lines: documented },
      { kind: 'heading', text: tr('sheet.suggested') },
      { kind: 'paragraph', text: tr('sheet.suggested_source'), small: true },
      { kind: 'checklist', lines: suggested },
      { kind: 'notes', title: tr('sheet.observations'), lines: 5 },
      { kind: 'notes', title: tr('sheet.work'), lines: 5 },
      { kind: 'notes', title: tr('sheet.settings'), lines: 3 },
      { kind: 'notes', title: tr('sheet.recommendations'), lines: 4 },
      { kind: 'signature', fields: [tr('sheet.date'), tr('sheet.next'), tr('sheet.signature')] },
    ],
  };
}

/* Exports. */

function eventsCsv(context: Context): string {
  const { format } = context;
  const { tr, t } = format;
  const columns = ['first', 'last', 'code', 'title', 'origin', 'level', 'state', 'description', 'value', 'reference', 'occurrences', 'minutes', 'comment'];
  const rows = [...context.events].sort((a, b) => a.firstSeen - b.firstSeen).map((event): CsvValue[] => [
    new Date(event.firstSeen).toISOString(),
    new Date(event.lastSeen).toISOString(),
    event.code.startsWith('alarm:') ? displayCode(event.nativeCode) : event.code,
    eventTitle(context, event),
    t(`monitoring.origin.${event.origin}`),
    event.level,
    eventState(context, event),
    eventDescription(context, event),
    eventValue(context, event),
    eventReference(context, event),
    event.occurrences,
    Math.round(event.observedMs / MINUTE),
    sanitizeText(event.comment),
  ]);
  return toCsv(columns.map((column) => tr(`csv.${column}`)), rows);
}

function dataCsv(context: Context): string {
  const { format, data } = context;
  const { tr, symbol } = format;
  const pressure = (value: number | undefined) => (value === undefined ? null : format.convert(value, 'pressure'));
  const rounded = (value: number | null) => (value === null ? null : Math.round(value * 100) / 100);
  const header = [
    tr('csv.day'), tr('csv.basis'), tr('csv.readings'),
    `${tr('csv.pressure_min')} (${symbol('pressure')})`, `${tr('csv.pressure_median')} (${symbol('pressure')})`, `${tr('csv.pressure_max')} (${symbol('pressure')})`,
    `${tr('series.flow')} (${symbol('flow')})`, `${tr('series.outdoor')} (${symbol('temperature')})`,
    tr('csv.starts'), tr('csv.observable_hours'), tr('csv.running_hours'), tr('csv.median_run'),
    `${tr('energy.electricity')} (kWh)`, `${tr('energy.heat')} (kWh)`, tr('csv.defrosts'), tr('csv.dhw_minutes'), tr('csv.backup_minutes'),
  ];
  return toCsv(header, data.days.map((day): CsvValue[] => [
    day.day,
    tr(`basis.${day.basis}`),
    day.readings,
    pressure(day.pressure?.min),
    pressure(day.pressure?.median),
    pressure(day.pressure?.max),
    day.flow === null ? null : format.convert(day.flow, 'flow'),
    day.outdoor === null ? null : format.convert(day.outdoor, 'temperature'),
    day.starts,
    day.observableHours,
    day.runningHours,
    day.medianRun,
    day.electricityKwh,
    day.heatKwh,
    day.defrosts,
    rounded(day.dhwMinutes),
    rounded(day.backupMinutes),
  ]));
}

/** The file name of a report, without its extension. */
export function reportBasename(model: string, from: string, to: string): string {
  const clean = model.normalize('NFKD').replace(/\p{M}/gu, '').replace(/[^A-Za-z0-9.]+/g, '-').replace(/^[-.]+|[-.]+$/g, '')
    .slice(0, 60);
  return `CSNET_Maintenance_${clean || 'Model'}_${from}_${to}`;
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
    sources,
    request,
    data,
    format,
    limits: limitsOf(sources),
    summary: data.digest ? summarise(data.digest) : null,
    events: sources.events().filter(overlaps),
    interventions,
    within: interventions.filter((item) => item.time >= data.start && item.time < data.end),
    coverage: Math.min(1, data.received / data.expected),
  };
  const step = () => new Promise<void>((resolve) => {
    setImmediate(resolve);
  });
  const detailed = request.kind === 'detailed';
  const selected = new Set<string>(request.sections.length > 0 ? request.sections : REPORT_SECTIONS);
  const wants = (section: typeof REPORT_SECTIONS[number]) => detailed && selected.has(section);

  const findings = findingsOf(context);
  const model = modelFacts(context);
  const maintenance = lastMaintenance(context);
  const total = daysBetween(data.period.from, data.period.to).length;
  const name = deviceName(sources.unitName);

  const front: Block[] = [{ kind: 'kpis', cards: currentCards(context) }];
  if (!detailed || selected.has('priorities')) {
    front.push({ kind: 'heading', text: tr('heading.priorities') });
    if (detailed) front.push(priorityItems(findings.slice(0, MAX_PRIORITIES)));
    else front.push(priorityTable(context, findings.slice(0, SUMMARY_PRIORITIES)));
    if (findings.length === 0) front.push({ kind: 'paragraph', text: tr('priority.none') });
    front.push({ kind: 'paragraph', text: tr('priority.caution'), small: true });
  }
  const pressure = await pressureBlocks(context, findings);
  const wholePressure = pressure.some((block) => block.kind === 'chart' && block.chart.x.kind === 'time'
    && block.chart.x.from === data.start && block.chart.x.to === data.end);
  front.push(...pressure, ...variationBlocks(context));
  await step();
  if (!detailed) {
    front.push(
      { kind: 'heading', text: tr('heading.technician') },
      { kind: 'checklist', lines: technicianChecks(context, findings.slice(0, SUMMARY_PRIORITIES)) },
      { kind: 'notes', title: tr('heading.observations'), lines: 3 },
    );
  }
  front.push(...noteBlocks(context));

  const sections: ReportSection[] = [{ title: tr('section.visit'), blocks: front }];
  sections.push({ ...await cycleSection(context), newPage: detailed });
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

  const period = `${format.day(data.period.from)} – ${format.day(data.period.to)}`;
  const installation = name ? [{ key: tr('fact.installation'), value: name }] : [];
  const report: ReportModel = {
    language: sources.language,
    format: { decimal: format.decimal, timeZone: format.timeZone },
    labels: reportLabels((key) => sources.t(key)),
    title: {
      title: tr('title'),
      subtitle: tr(detailed ? 'subtitle_detailed' : 'subtitle_summary'),
      facts: [
        { key: tr('fact.date'), value: format.dateTime(sources.now()) },
        { key: tr('fact.period'), value: period },
        ...installation,
        ...model.facts,
        { key: tr('fact.maintenance'), value: maintenance ? format.day(maintenance) : null },
        {
          key: tr('fact.coverage'),
          value: tr('fact.coverage_value', { coverage: format.percent(context.coverage), days: data.days.length, total }),
        },
      ],
      notice: tr('notice'),
    },
    header: { left: 'HOMEY / CSNET', right: `${tr('title')} · ${format.date(sources.now())}` },
    footer: { text: tr('footer', { version: sanitizeText(sources.appVersion, 20) ?? '' }) },
    sections,
    createdAt: sources.now(),
  };
  return {
    model: report,
    basename: reportBasename(model.short, data.period.from, data.period.to),
    eventsCsv: eventsCsv(context),
    dataCsv: dataCsv(context),
  };
}
