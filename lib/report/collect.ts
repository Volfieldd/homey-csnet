/*
 * Everything a report needs, gathered one local day at a time: a day is taken once, from
 * the minute journal (statistics worked out on every reading, the digest stored for later),
 * else from its stored digest, and its chart points from the 15 minute buckets. Nothing
 * but small summaries stays in memory, and the event loop runs between two days.
 */
import {
  digestDay, mergeDigests, summarise, DIGEST_VERSION, type Digest, type DigestOptions,
} from '../analytics/digest.js';
import type { Cells } from '../analytics/comparison.js';
import { SHORT_CYCLING } from '../analytics/compressor.js';
import { rangeTimes, type Excursion, type RangeAggregate } from '../analytics/hydraulic.js';
import {
  buildSeries, HOT_WATER_PHASES, runningOf, type Series,
} from '../analytics/phases.js';
import {
  addValue, emptyHistogram, median, quantile, type Histogram,
} from '../analytics/statistics.js';
import { establishedHeating } from '../analytics/thermal.js';
import { buildQuarters } from '../history/quarters.js';
import type { QuarterBucket, Sample } from '../history/types.js';
import { applicableProfile } from '../manufacturer/profiles.js';
import type { ModelProfile } from '../manufacturer/types.js';
import { detectChanges, emptyObservedState, type ObservedChange } from '../monitoring/interventions.js';
import { isStaleSample } from '../monitoring/quality.js';
import {
  addDays, binFor, BUCKET_MS, bucketState, bucketValue, daysBetween, DAY, HOUR, METRICS, MINUTE, sampleValue, scatterOf, SeriesCollector, zoneOf, type ReadingState, type Scatter,
  type Metric, type Zone,
} from './chartData.js';
import type { Period, ReportSources } from './request.js';

export class CancelledError extends Error {

  constructor() {
    super('cancelled');
    this.name = 'CancelledError';
  }

}

export interface Hooks {
  /** 0..1 */
  progress?(value: number): void;
  cancelled?(): boolean;
}

const yieldToLoop = () => new Promise<void>((resolve) => {
  setImmediate(resolve);
});

/** The flow range is documented for space heating: judged once it has run this long. */
export const FLOW_ESTABLISHED_MS = 5 * MINUTE;

const bounded = (interval: number) => Math.min(10 * MINUTE, Math.max(10_000, interval));

/** The usual time between readings, as they were recorded (not as polling is set today). */
export function intervalOf(times: readonly number[], fallback: number): number {
  const steps: number[] = [];
  for (let i = 1; i < times.length; i += 1) if (times[i]! > times[i - 1]!) steps.push(times[i]! - times[i - 1]!);
  return bounded(median(steps) ?? fallback);
}

/** The time readings stand for: up to the next one, or one interval before a hole. */
export function coveredTime(times: readonly number[], interval: number): number {
  let sum = 0;
  for (let i = 0; i < times.length; i += 1) {
    const step = i + 1 < times.length ? times[i + 1]! - times[i]! : interval;
    sum += step <= 1.5 * interval ? step : interval;
  }
  return sum;
}

/** The interval the readings of some 15 minute buckets were taken at: that of the fullest. */
export function bucketInterval(buckets: readonly QuarterBucket[]): number {
  const full = quantile(buckets.map((bucket) => bucket.n), 0.9);
  return bounded(full ? BUCKET_MS / full : MINUTE);
}

export const bucketCovered = (bucket: QuarterBucket, interval: number) => Math.min(BUCKET_MS, bucket.n * interval);

const coveredByBuckets = (buckets: QuarterBucket[], interval: number) => (
  buckets.reduce((sum, bucket) => sum + bucketCovered(bucket, interval), 0));

/** Measures only read while the pump runs: its pauses are no missing data. */
const PUMPED: readonly Metric[] = ['flow', 'pumpSpeed', 'deltaT'];

/** Where the statistics of a day come from. */
export type DayBasis = 'minute' | 'digest' | 'quarter';

export interface Level {
  min: number;
  median: number;
  max: number;
}

/** A day of the period, summed up; null: not known. */
export interface DayStats {
  day: string;
  noon: number;
  basis: DayBasis;
  /** Readings counted. */
  readings: number;
  pressure: Level | null;
  flow: number | null;
  outdoor: number | null;
  starts: number | null;
  observableHours: number | null;
  runningHours: number | null;
  duty: number | null;
  medianRun: number | null;
  /** Minutes of each complete run and of each stop, for the weeks and months. */
  runMinutes: number[];
  stopMinutes: number[];
  shortCycling: number;
  electricityKwh: number | null;
  heatKwh: number | null;
  defrosts: number | null;
  defrostMinutes: number | null;
  dhwMinutes: number | null;
  backupMinutes: number | null;
  /** The interval the day's readings were recorded at. */
  intervalMs: number;
  dhwTankMinutes: number | null;
  boostMinutes: number | null;
  legionellaMinutes: number | null;
  dhwHeaterMinutes: number | null;
}

/** What a row of the data export stands for. */
export type DataBasis = 'reading' | 'quarter' | 'hour' | 'day';

export const DATA_COLUMNS = [...METRICS, 'pressureMin', 'pressureMax', 'compressorOn', 'defrost', 'dhwOn', 'alarmCode'] as const;

/** The data of one day behind the report: a value for each column of each row, NaN when not known. */
export interface DataDay {
  day: string;
  basis: DataBasis;
  times: number[];
  values: Float32Array;
}

export interface AlarmSeen {
  code: number;
  text: string | null;
  first: number;
  last: number;
  episodes: number;
}

export interface Limits {
  profile: ModelProfile;
  pressureRange: { min: number | null; max: number | null } | null;
  flowRange: { min: number | null; max: number | null } | null;
  flowMinLpm: number | null;
}

/** The limits of the model, which only a confirmed profile has. */
export function limitsOf(sources: ReportSources): Limits {
  const profile = applicableProfile(sources.unitProfile);
  const {
    pressureMinBar, pressureMaxBar, flowMinLpm, flowMaxLpm,
  } = profile.limits;
  return {
    profile,
    pressureRange: pressureMinBar === null && pressureMaxBar === null ? null : { min: pressureMinBar, max: pressureMaxBar },
    flowRange: flowMinLpm === null && flowMaxLpm === null ? null : { min: flowMinLpm, max: flowMaxLpm },
    flowMinLpm,
  };
}

export interface Collected {
  zone: Zone;
  period: Period;
  today: string;
  /** The instants the period covers, up to now. */
  start: number;
  end: number;
  intervalMs: number;
  journal: Set<string>;
  days: DayStats[];
  /** The days of the period with statistics, added up. */
  digest: Digest | null;
  /** Established heating by class, for every day read (comparison days included). */
  cells: Map<string, Cells>;
  series: SeriesCollector;
  /** The same, each metric only from the readings it says something in. */
  relevant: SeriesCollector;
  pressureReturn: Scatter;
  flowPump: Scatter;
  /** The latest fresh reading of the period. */
  last: Sample | null;
  /** The latest value of each metric, with its time. */
  latest: Partial<Record<Metric, { time: number; value: number }>>;
  outdoor: { sum: number; n: number };
  /** The time of the period up to now, and how much of it has readings. */
  spanMs: number;
  coveredMs: number;
  /** How much of it has each measure. */
  metricMs: Partial<Record<Metric, number>>;
  /** Flow during hot water production, which the heating range does not judge. */
  dhwFlow: Histogram;
  /** Pearson's r of pressure and return water temperature around each day's means, or null. */
  withinDay: number | null;
  /** Pressure outside the range on days known only by 15 minute summaries. */
  pressureOutside: Excursion[];
  data: DataDay[];
  staleReadings: number;
  alarms: AlarmSeen[];
  changes: ObservedChange[];
}

/** The buckets grouped by local day, oldest first, none taken twice. */
async function* localBuckets(sources: ReportSources, from: string, to: string, zone: Zone): AsyncGenerator<{ day: string; buckets: QuarterBucket[] }> {
  let day = '';
  let buckets: QuarterBucket[] = [];
  let last = Number.NEGATIVE_INFINITY;
  for await (const chunk of sources.quarterDays(addDays(from, -1), addDays(to, 1))) {
    for (const bucket of [...chunk.buckets].sort((a, b) => a.time - b.time)) {
      if (bucket.time <= last) continue;
      last = bucket.time;
      const own = zone.dayOf(bucket.time);
      if (own !== day) {
        if (buckets.length > 0) yield { day, buckets };
        day = own;
        buckets = [];
      }
      buckets.push(bucket);
    }
  }
  if (buckets.length > 0) yield { day, buckets };
}

async function readDay(sources: ReportSources, day: string): Promise<Sample[]> {
  const samples = await sources.readDay(day);
  return samples.filter((sample) => sample.unit === sources.unit).sort((a, b) => a.time - b.time);
}

const limitsKey = (limits: Limits) => JSON.stringify([limits.pressureRange, limits.flowRange]);

/** A reading the series does not hold: nothing is known of its state. */
const UNSETTLED: ReadingState = {
  running: false, hotWater: false, defrost: false, established: false,
};

/** Marks a stored digest whose flow range was judged on established space heating only. */
const FLOW_RULE = 'heating';

type StoredDigest = Digest & { limits?: string; flowRule?: string };

function establishedFlow(series: Series, range: Limits['flowRange']): RangeAggregate {
  const settled = establishedHeating(series, FLOW_ESTABLISHED_MS);
  const judged = new Set(series.readings.filter((_, i) => settled[i]));
  return rangeTimes(series, (reading) => (judged.has(reading) && reading.sample.pumpRunning !== false ? reading.sample.flow : null), range);
}

/** The analysis' short cycle rule with the user's limits. */
export const shortCyclingConfig = (chosen: ReportSources['shortCycling']) => ({
  ...SHORT_CYCLING,
  ...chosen,
  // as the monitoring: the complete runs needed follow the starts limit, 6 at 4 an hour
  ...(chosen ? { runs: Math.round((chosen.startsPerHour * SHORT_CYCLING.runs) / SHORT_CYCLING.startsPerHour) } : {}),
});

/** The digest of a day as reports judge it. */
export function reportDigest(samples: readonly Sample[], options: DigestOptions, limits: Limits, series = buildSeries(samples, options)): Digest {
  const digest = digestDay(samples, options);
  digest.hydraulic.flowRange = establishedFlow(series, limits.flowRange);
  return digest;
}

/** A digest as it is stored, for reports to read back. */
export const storedForm = (digest: Digest, limits: Limits) => ({ ...digest, limits: limitsKey(limits), flowRule: FLOW_RULE });

/** A stored digest of this unit and day, or null; time out of range of other rules is dropped. */
export function parseDigest(json: string | null, unit: number, day: string, limits: Limits): Digest | null {
  if (!json) return null;
  try {
    const digest = JSON.parse(json) as StoredDigest;
    if (digest.version !== DIGEST_VERSION || digest.unit !== unit || digest.days.length !== 1 || digest.days[0] !== day) return null;
    const none = () => ({
      observedMs: 0, belowMs: 0, aboveMs: 0, episodes: [],
    });
    const other = digest.limits !== limitsKey(limits);
    if (other) digest.hydraulic.pressureRange = none();
    if (other || digest.flowRule !== FLOW_RULE) digest.hydraulic.flowRange = none();
    delete digest.limits;
    delete digest.flowRule;
    // a damaged digest throws here rather than in the middle of the report
    summarise(digest);
    return digest;
  } catch {
    return null;
  }
}

async function storedDigest(sources: ReportSources, day: string, limits: Limits): Promise<Digest | null> {
  try {
    return parseDigest(await sources.readDigest(day), sources.unit, day, limits);
  } catch {
    return null;
  }
}

async function keepDigest(sources: ReportSources, day: string, digest: Digest, limits: Limits, withContext: boolean): Promise<void> {
  try {
    const before = await sources.readDigest(day);
    const stored = parseDigest(before, sources.unit, day, limits);
    // never replace a day by less of it
    const current = before !== null && before.includes(`"flowRule":"${FLOW_RULE}"`);
    if (stored && (stored.samples > digest.samples || (stored.samples === digest.samples && !withContext && current))) return;
    const json = JSON.stringify(storedForm(digest, limits));
    if (json !== before) await sources.writeDigest(day, json);
  } catch {
    // the report does not depend on it
  }
}

function levelOfBuckets(buckets: readonly QuarterBucket[], metric: Metric): Level | null {
  const spreads = buckets.flatMap((bucket) => {
    const spread = bucketValue(bucket, metric);
    return spread ? [spread] : [];
  });
  if (spreads.length === 0) return null;
  return {
    min: Math.min(...spreads.map((s) => s[0])),
    median: median(spreads.map((s) => s[1]))!,
    max: Math.max(...spreads.map((s) => s[2])),
  };
}

const average = (values: number[]) => (values.length === 0 ? null : values.reduce((a, b) => a + b, 0) / values.length);

/** 15 minute buckets outside the pressure range for their whole quarter, joined when they follow. */
function bucketExcursions(buckets: readonly QuarterBucket[], range: Limits['pressureRange']): Excursion[] {
  const list: Excursion[] = [];
  if (!range) return list;
  for (const bucket of buckets) {
    const spread = bucket.metrics.pressure;
    if (!spread) continue;
    let side: Excursion['side'] | null = null;
    if (range.min !== null && spread[2] < range.min) side = 'below';
    else if (range.max !== null && spread[0] > range.max) side = 'above';
    if (!side) continue;
    const extreme = side === 'below' ? spread[0] : spread[2];
    const last = list[list.length - 1];
    if (last && last.side === side && bucket.time <= last.end) {
      last.end = bucket.time + BUCKET_MS;
      last.minutes += BUCKET_MS / MINUTE;
      last.extreme = side === 'below' ? Math.min(last.extreme, extreme) : Math.max(last.extreme, extreme);
    } else {
      list.push({
        start: bucket.time, end: bucket.time + BUCKET_MS, minutes: BUCKET_MS / MINUTE, side, extreme,
      });
    }
  }
  return list;
}

const bit = (value: boolean | null) => (value === null ? null : Number(value));

/** The readings themselves as rows of the data export. */
function readingRows(day: string, samples: readonly Sample[]): DataDay {
  const values = new Float32Array(samples.length * DATA_COLUMNS.length);
  samples.forEach((sample, i) => {
    const own: (number | null)[] = [
      ...METRICS.map((metric) => sampleValue(sample, metric)),
      null,
      null,
      bit(sample.compressorRunning),
      bit(sample.defrost),
      sample.dhw?.status ? bit(sample.dhw.status === 'dhw_on' || sample.dhwHeater === true) : null,
      sample.alarmCode,
    ];
    values.set(own.map((value) => value ?? Number.NaN), i * DATA_COLUMNS.length);
  });
  return {
    day, basis: 'reading', times: samples.map((sample) => sample.time), values,
  };
}

/** 15 minute buckets as rows, one a quarter or one an hour. */
function bucketRows(day: string, buckets: readonly QuarterBucket[], basis: 'quarter' | 'hour'): DataDay {
  const step = basis === 'hour' ? 4 * BUCKET_MS : BUCKET_MS;
  const groups = new Map<number, QuarterBucket[]>();
  for (const bucket of buckets) {
    const time = Math.floor(bucket.time / step) * step;
    const list = groups.get(time);
    if (list) list.push(bucket);
    else groups.set(time, [bucket]);
  }
  const values = new Float32Array(groups.size * DATA_COLUMNS.length);
  [...groups.values()].forEach((group, i) => {
    const mean = (of: (bucket: QuarterBucket) => number | null | undefined) => {
      let sum = 0;
      let weight = 0;
      for (const bucket of group) {
        const value = of(bucket);
        if (value === null || value === undefined) continue;
        sum += value * bucket.n;
        weight += bucket.n;
      }
      return weight > 0 ? sum / weight : null;
    };
    const pressures = group.flatMap((bucket) => (bucket.metrics.pressure ? [bucket.metrics.pressure] : []));
    const own: (number | null)[] = [
      ...METRICS.map((metric) => mean((bucket) => bucketValue(bucket, metric)?.[1])),
      pressures.length > 0 ? Math.min(...pressures.map((spread) => spread[0])) : null,
      pressures.length > 0 ? Math.max(...pressures.map((spread) => spread[2])) : null,
      mean((bucket) => bucket.compressorOn),
      mean((bucket) => bucket.defrost),
      mean((bucket) => bucket.dhw),
      null,
    ];
    values.set(own.map((value) => value ?? Number.NaN), i * DATA_COLUMNS.length);
  });
  return {
    day, basis, times: [...groups.keys()], values,
  };
}

function dayStats(
  day: string,
  zone: Zone,
  basis: DayBasis,
  digest: Digest | null,
  samples: readonly Sample[],
  buckets: readonly QuarterBucket[],
  intervalMs: number,
): DayStats {
  const fresh = samples.filter((sample) => !isStaleSample(sample));
  const values = (metric: Metric) => fresh.flatMap((sample) => sampleValue(sample, metric) ?? []);
  let pressure: Level | null = null;
  let flow: number | null = null;
  let outdoor: number | null = null;
  if (fresh.length > 0) {
    const bars = values('pressure');
    if (bars.length > 0) {
      pressure = {
        min: quantile(bars, 0)!, median: median(bars)!, max: quantile(bars, 1)!,
      };
    }
    flow = median(values('flow').filter((value) => value > 0));
    outdoor = average(values('outdoor'));
  } else if (buckets.length > 0) {
    pressure = levelOfBuckets(buckets, 'pressure');
    flow = levelOfBuckets(buckets, 'flow')?.median ?? null;
    outdoor = average(buckets.flatMap((bucket) => bucket.metrics.outdoor?.[1] ?? []));
  }
  const summary = digest ? summarise(digest) : null;
  if (summary && fresh.length === 0) {
    const { hydraulic } = summary;
    if (hydraulic.pressure.n > 0) {
      pressure = { min: hydraulic.pressure.min!, median: hydraulic.pressure.median!, max: hydraulic.pressure.max! };
    }
    flow ??= hydraulic.flow.median;
  }
  const run = summary?.compressor.heating;
  const energy = summary && digest ? digest.energy[0]?.csnet ?? null : null;
  const observed = run && run.observableHours > 0;
  const on = buckets.flatMap((bucket) => (bucket.compressorOn === null ? [] : [bucket.compressorOn]));
  return {
    day,
    noon: zone.startOf(day) + DAY / 2,
    basis,
    readings: samples.length > 0 ? fresh.length : digest?.samples ?? buckets.reduce((sum, bucket) => sum + bucket.n, 0),
    pressure,
    flow,
    outdoor,
    starts: observed ? run.starts : null,
    observableHours: observed ? run.observableHours : null,
    runningHours: observed ? run.runningHours : null,
    duty: summary ? summary.compressor.all.duty : average(on),
    medianRun: run?.runMinutes.median ?? null,
    runMinutes: observed && digest ? digest.compressor.heating.runs.map((item) => item.minutes) : [],
    stopMinutes: observed && digest ? [...digest.compressor.heating.stops] : [],
    shortCycling: summary?.shortCycling.length ?? 0,
    electricityKwh: energy?.electricityKwh ?? null,
    heatKwh: energy?.heatKwh ?? null,
    defrosts: summary ? summary.defrost.episodes : null,
    defrostMinutes: digest ? Math.round(digest.defrost.episodes.reduce((sum, e) => sum + e.minutes, 0) * 10) / 10 : null,
    dhwMinutes: summary ? summary.dhw.dhwMinutes + summary.dhw.boostMinutes + summary.dhw.legionellaMinutes : null,
    backupMinutes: summary ? summary.dhw.backupHeater.minutes : null,
    intervalMs,
    dhwTankMinutes: summary ? summary.dhw.dhwMinutes : null,
    boostMinutes: summary ? summary.dhw.boostMinutes : null,
    legionellaMinutes: summary ? summary.dhw.legionellaMinutes : null,
    dhwHeaterMinutes: summary ? summary.dhw.dhwHeater.minutes : null,
  };
}

/** Days merged into one at a time. */
const MERGE_EVERY = 30;

export async function collect(sources: ReportSources, period: Period, extraDays: readonly string[] = [], hooks: Hooks = {}): Promise<Collected> {
  const zone = zoneOf(sources.timeZone);
  const now = sources.now();
  const today = zone.dayOf(now);
  const check = () => {
    if (hooks.cancelled?.()) throw new CancelledError();
  };
  const inPeriod = daysBetween(period.from, period.to < today ? period.to : today);
  const wanted = [...new Set([...inPeriod, ...extraDays.filter((day) => day <= today)])].sort();
  const start = zone.startOf(period.from);
  const end = Math.max(start + HOUR, Math.min(zone.startOf(addDays(period.to, 1)), now));
  const intervalMs = Math.max(10_000, sources.pollIntervalMs || MINUTE);
  const limits = limitsOf(sources);
  const journal = new Set(await sources.journalDays());
  const digests = new Set(await sources.digestDays());
  check();

  const result: Collected = {
    zone,
    period,
    today,
    start,
    end,
    intervalMs,
    journal,
    days: [],
    digest: null,
    cells: new Map(),
    series: new SeriesCollector(start, binFor(end - start), zone, intervalMs),
    relevant: new SeriesCollector(start, binFor(end - start), zone, intervalMs),
    pressureReturn: scatterOf(1, 0.04),
    flowPump: scatterOf(1, 0.2),
    last: null,
    latest: {},
    outdoor: { sum: 0, n: 0 },
    spanMs: end - start,
    coveredMs: 0,
    metricMs: {},
    dhwFlow: emptyHistogram(0.1),
    withinDay: null,
    pressureOutside: [],
    data: [],
    staleReadings: 0,
    alarms: [],
    changes: [],
  };
  const longer: DataBasis = end - start <= 92 * DAY + HOUR ? 'quarter' : 'hour';
  const resolution: DataBasis = end - start <= 8 * DAY + HOUR ? 'reading' : longer;
  const shift = {
    n: 0, sxx: 0, syy: 0, sxy: 0,
  };
  const alarms = new Map<number, AlarmSeen>();
  let alarm = 0;
  let observed = emptyObservedState();
  const unmerged: Digest[] = [];
  let previous: { day: string; samples: Sample[] } | null = null;

  const covers = (metric: Metric, ms: number) => {
    result.metricMs[metric] = (result.metricMs[metric] ?? 0) + ms;
  };
  const latest = (metric: Metric, time: number, value: number) => {
    result.latest[metric] = { time, value };
  };

  /** `spaceHeating`: the pump speed then is a setting, not that of hot water or a defrost. */
  const takeSample = (sample: Sample, spaceHeating: boolean, state: ReadingState) => {
    result.series.addSample(sample);
    result.relevant.addSample(sample, state);
    for (const metric of METRICS) {
      const value = sampleValue(sample, metric);
      if (value !== null) latest(metric, sample.time, value);
    }
    result.pressureReturn.add(sample.waterIn, sample.pressure);
    if (sample.pumpRunning !== false && sample.flow !== null && sample.flow > 0) result.flowPump.add(sample.pumpSpeed, sample.flow);
    if (sample.outdoor !== null) {
      result.outdoor.sum += sample.outdoor;
      result.outdoor.n += 1;
    }
    if (sample.alarmCode !== null) {
      const code = sample.alarmCode;
      if (code > 0) {
        const seen = alarms.get(code) ?? {
          code, text: sample.alarmText, first: sample.time, last: sample.time, episodes: 0,
        };
        if (code !== alarm) seen.episodes += 1;
        seen.last = sample.time;
        seen.text ??= sample.alarmText;
        alarms.set(code, seen);
      }
      alarm = code;
    }
    const next = detectChanges(observed, {
      time: sample.time, pumpSpeed: spaceHeating ? sample.pumpSpeed : null, pumpRunning: sample.pumpRunning, curves: { curve: sample.heatingCurve },
    });
    observed = next.state;
    result.changes.push(...next.changes);
    if (result.changes.length > 60) result.changes.splice(0, result.changes.length - 60);
    result.last = sample;
  };

  const takeBucket = (bucket: QuarterBucket) => {
    result.series.addBucket(bucket);
    result.relevant.addBucket(bucket, bucketState(bucket));
    for (const metric of METRICS) {
      const spread = bucketValue(bucket, metric);
      if (spread) latest(metric, bucket.time, spread[1]);
    }
    const {
      pressure, waterIn, flow, pumpSpeed, outdoor,
    } = bucket.metrics;
    result.pressureReturn.add(waterIn?.[1] ?? null, pressure?.[1] ?? null);
    if (flow && flow[0] > 0) result.flowPump.add(pumpSpeed?.[1] ?? null, flow[1]);
    if (outdoor) {
      result.outdoor.sum += outdoor[1] * bucket.n;
      result.outdoor.n += bucket.n;
    }
  };

  const iterator = wanted.length > 0 ? localBuckets(sources, wanted[0]!, wanted[wanted.length - 1]!, zone) : null;
  let pending = iterator ? await iterator.next() : null;
  const inside = new Set(inPeriod);

  try {
    for (const [index, day] of wanted.entries()) {
      check();
      let buckets: QuarterBucket[] = [];
      while (pending && !pending.done && pending.value.day < day) pending = await iterator!.next();
      if (pending && !pending.done && pending.value.day === day) {
        buckets = pending.value.buckets;
        pending = await iterator!.next();
      }
      const samples = journal.has(day) ? await readDay(sources, day) : [];
      const fresh = samples.filter((sample) => !isStaleSample(sample));
      let digest: Digest | null = null;
      let basis: DayBasis = 'quarter';
      let series: Series | null = null;
      if (samples.length > 0) {
        const before = addDays(day, -1);
        let context: Sample[] = [];
        if (previous && previous.day === before) context = previous.samples;
        else if (journal.has(before)) context = (await readDay(sources, before)).slice(-200);
        const options: DigestOptions = {
          day,
          dayEnd: zone.startOf(addDays(day, 1)),
          context,
          pressureRange: limits.pressureRange,
          flowRange: limits.flowRange,
          flowMinLpm: limits.flowMinLpm,
          shortCycling: shortCyclingConfig(sources.shortCycling),
        };
        series = buildSeries(samples, options);
        digest = reportDigest(samples, options, limits, series);
        basis = 'minute';
        previous = { day, samples: samples.slice(-200) };
        if (day < today) await keepDigest(sources, day, digest, limits, context.length > 0);
      } else if (digests.has(day)) {
        digest = await storedDigest(sources, day, limits);
        if (digest) basis = 'digest';
      }
      if (digest) result.cells.set(day, digest.cells);

      if (inside.has(day) && (digest || buckets.length > 0 || samples.length > 0)) {
        const daySpan = Math.max(0, Math.min(zone.startOf(addDays(day, 1)), end) - zone.startOf(day));
        const covered = new Map<Metric, number>();
        let interval = intervalMs;
        let total = 0;
        if (samples.length > 0) {
          result.staleReadings += samples.length - fresh.length;
          interval = intervalOf(fresh.map((sample) => sample.time), intervalMs);
          result.series.expect(interval);
          result.relevant.expect(interval);
          const heating = new Set(series!.readings
            .filter(({ sample, phase }) => (phase === 'heating' || phase === 'standby') && sample.cooling !== true)
            .map(({ time }) => time));
          const settled = establishedHeating(series!);
          const states = new Map(series!.readings.map((reading, i): [number, ReadingState] => [reading.time, {
            running: reading.running === true,
            hotWater: HOT_WATER_PHASES.includes(reading.phase),
            defrost: reading.sample.defrost === true,
            established: settled[i]!,
          }]));
          for (const sample of fresh) takeSample(sample, heating.has(sample.time), states.get(sample.time) ?? UNSETTLED);
          total = coveredTime(fresh.map((sample) => sample.time), interval);
          for (const metric of METRICS) {
            const times = fresh.filter((sample) => sampleValue(sample, metric) !== null
              || (PUMPED.includes(metric) && sample.pumpRunning === false)).map((sample) => sample.time);
            // pauses alone are no measure of the flow
            if (times.length > 0 && fresh.some((sample) => sampleValue(sample, metric) !== null)) covered.set(metric, coveredTime(times, interval));
          }
          for (const reading of series!.readings) {
            const { sample } = reading;
            if (reading.time >= series!.from && HOT_WATER_PHASES.includes(reading.phase) && sample.pumpRunning !== false
              && sample.flow !== null && sample.flow > 0) addValue(result.dhwFlow, sample.flow);
          }
          // around the day's own means: a slow change over days says nothing here
          const pairs = fresh.flatMap((sample) => (sample.waterIn === null || sample.pressure === null ? [] : [[sample.waterIn, sample.pressure] as const]));
          const meanX = average(pairs.map(([x]) => x)) ?? 0;
          const meanY = average(pairs.map(([, y]) => y)) ?? 0;
          for (const [x, y] of pairs) {
            shift.n += 1;
            shift.sxx += (x - meanX) ** 2;
            shift.syy += (y - meanY) ** 2;
            shift.sxy += (x - meanX) * (y - meanY);
          }
          result.data.push(resolution === 'reading' ? readingRows(day, fresh) : bucketRows(day, buildQuarters(fresh, sources.unit), resolution));
        } else if (buckets.length > 0) {
          interval = bucketInterval(buckets);
          buckets.forEach(takeBucket);
          total = coveredByBuckets(buckets, interval);
          for (const metric of METRICS) {
            const own = buckets.filter((bucket) => bucketValue(bucket, metric)
              || (PUMPED.includes(metric) && (bucket.metrics.pumpSpeed?.[2] ?? 1) <= 0));
            if (own.some((bucket) => bucketValue(bucket, metric))) covered.set(metric, coveredByBuckets(own, interval));
          }
          result.data.push(bucketRows(day, buckets, resolution === 'hour' ? 'hour' : 'quarter'));
        } else if (digest) {
          interval = bounded(digest.intervalMs || intervalMs);
          total = digest.samples * interval;
          if (digest.hydraulic.pressure.n > 0) covered.set('pressure', digest.hydraulic.pressure.n * interval);
          if (digest.hydraulic.flow.n > 0) covered.set('flow', digest.hydraulic.flow.n * interval);
          result.data.push({
            day, basis: 'day', times: [zone.startOf(day)], values: new Float32Array(DATA_COLUMNS.length).fill(Number.NaN),
          });
        }
        result.coveredMs += Math.min(total, daySpan);
        for (const [metric, ms] of covered) covers(metric, Math.min(ms, daySpan));
        // a day the readings or a digest did not judge is judged by its quarters
        if (!digest || digest.hydraulic.pressureRange.observedMs <= 0) result.pressureOutside.push(...bucketExcursions(buckets, limits.pressureRange));
        result.days.push(dayStats(day, zone, basis, digest, samples, buckets, interval));
        if (digest) unmerged.push(digest);
        // merging day by day would copy the year's lists every day
        if (unmerged.length >= MERGE_EVERY) unmerged.splice(0, unmerged.length, mergeDigests(unmerged)!);
      }
      hooks.progress?.((index + 1) / wanted.length);
      await yieldToLoop();
    }
  } finally {
    await iterator?.return(undefined);
  }
  if (unmerged.length > 0) result.digest = unmerged.length === 1 ? unmerged[0]! : mergeDigests(unmerged);
  result.alarms = [...alarms.values()].sort((a, b) => a.first - b.first);
  if (shift.n >= 30 && shift.sxx > 1e-6 && shift.syy > 1e-9) result.withinDay = shift.sxy / Math.sqrt(shift.sxx * shift.syy);
  return result;
}

/** The readings and, for days past the journal, the buckets of a window of time. */
export async function readWindow(
  sources: ReportSources,
  zone: Zone,
  journal: ReadonlySet<string>,
  from: number,
  to: number,
): Promise<{ samples: Sample[]; buckets: QuarterBucket[] }> {
  const samples: Sample[] = [];
  const buckets: QuarterBucket[] = [];
  const missing = new Set<string>();
  for (const day of daysBetween(zone.dayOf(from), zone.dayOf(to - 1))) {
    const own = journal.has(day) ? await readDay(sources, day) : [];
    if (own.length > 0) {
      for (const sample of own) if (sample.time >= from && sample.time < to && !isStaleSample(sample)) samples.push(sample);
    } else missing.add(day);
    await yieldToLoop();
  }
  const days = [...missing];
  if (days.length > 0) {
    for await (const chunk of localBuckets(sources, days[0]!, days[days.length - 1]!, zone)) {
      if (missing.has(chunk.day)) buckets.push(...chunk.buckets.filter((b) => b.time >= from && b.time < to));
    }
  }
  return { samples, buckets };
}

export interface RunWindow {
  start: number;
  stop: number;
  minutes: number;
}

/** A run of one day seen from start to stop whose length is the usual one of that day. */
export function typicalRun(samples: readonly Sample[], maxGapMs: number): RunWindow | null {
  const runs: RunWindow[] = [];
  let since: number | null = null;
  let previous: { time: number; running: boolean | null } | null = null;
  for (const sample of samples) {
    const running = runningOf(sample);
    const linked = previous !== null && sample.time - previous.time <= maxGapMs;
    if (!linked || running === null) since = null;
    else if (previous!.running === false && running) since = sample.time;
    else if (previous!.running && !running) {
      if (since !== null) runs.push({ start: since, stop: sample.time, minutes: (sample.time - since) / MINUTE });
      since = null;
    }
    previous = { time: sample.time, running };
  }
  const middle = median(runs.map((run) => run.minutes));
  if (middle === null) return null;
  return runs.reduce((best, run) => (Math.abs(run.minutes - middle) < Math.abs(best.minutes - middle) ? run : best));
}

export interface Seen {
  requested: Period;
  days: { day: string; rows: number; basis: DayBasis }[];
  rows: number;
  /** 0..1 of the time asked for, up to now; null before it starts. */
  coverage: number | null;
  /** How much of that time has each measure. */
  metricMs: Partial<Record<Metric, number>>;
  spanMs: number;
  metrics: Set<Metric>;
  /** Pump speeds held for whole quarters outside hot water, to compare. */
  speeds: number[];
}

/** What there is over a period, without working out any figure: cheap enough to answer at once. */
export async function survey(sources: ReportSources, period: Period): Promise<Seen> {
  const zone = zoneOf(sources.timeZone);
  const now = sources.now();
  const today = zone.dayOf(now);
  const wanted = daysBetween(period.from, period.to < today ? period.to : today);
  const intervalMs = Math.max(10_000, sources.pollIntervalMs || MINUTE);
  const limits = limitsOf(sources);
  const journal = new Set(await sources.journalDays());
  const digests = new Set(await sources.digestDays());
  const bucketDays = new Map<string, { n: number; covered: number }>();
  const metrics = new Set<Metric>();
  const metricMs: Seen['metricMs'] = {};
  const speeds = new Set<number>();
  const covers = (metric: Metric, ms: number) => {
    metrics.add(metric);
    metricMs[metric] = (metricMs[metric] ?? 0) + ms;
  };
  if (wanted.length > 0) {
    for await (const chunk of localBuckets(sources, wanted[0]!, wanted[wanted.length - 1]!, zone)) {
      if (chunk.day < wanted[0]! || chunk.day > wanted[wanted.length - 1]!) continue;
      const interval = bucketInterval(chunk.buckets);
      let n = 0;
      let covered = 0;
      for (const bucket of chunk.buckets) {
        n += bucket.n;
        covered += bucketCovered(bucket, interval);
        for (const metric of METRICS) if (bucketValue(bucket, metric)) covers(metric, bucketCovered(bucket, interval));
        const speed = bucket.metrics.pumpSpeed;
        if (speed && speed[0] === speed[2] && speed[2] > 0 && !bucket.dhw) speeds.add(Math.round(speed[2]));
      }
      bucketDays.set(chunk.day, { n, covered });
      await yieldToLoop();
    }
  }
  const days: Seen['days'] = [];
  let coveredMs = 0;
  for (const day of wanted) {
    const bucket = bucketDays.get(day);
    let rows = bucket?.n ?? 0;
    let covered = bucket?.covered ?? 0;
    let basis: DayBasis = digests.has(day) ? 'digest' : 'quarter';
    // one journal day without buckets is read; the others are counted from their buckets
    if (journal.has(day)) {
      basis = 'minute';
      if (rows === 0 || metrics.size === 0) {
        const samples = (await readDay(sources, day)).filter((sample) => !isStaleSample(sample));
        const interval = intervalOf(samples.map((sample) => sample.time), intervalMs);
        rows = samples.length;
        covered = coveredTime(samples.map((sample) => sample.time), interval);
        if (!bucket) {
          for (const metric of METRICS) {
            const n = samples.filter((sample) => sampleValue(sample, metric) !== null).length;
            if (n > 0) covers(metric, n * interval);
          }
        }
        await yieldToLoop();
      }
    } else if (!bucket && digests.has(day)) {
      const digest = await storedDigest(sources, day, limits);
      if (digest) {
        rows = digest.samples;
        covered = digest.samples * bounded(digest.intervalMs || intervalMs);
      }
    }
    if (rows > 0) days.push({ day, rows, basis });
    coveredMs += covered;
  }
  const start = zone.startOf(period.from);
  const spanMs = Math.max(0, Math.min(zone.startOf(addDays(period.to, 1)), now) - start);
  return {
    requested: period,
    days,
    rows: days.reduce((sum, day) => sum + day.rows, 0),
    coverage: spanMs > 0 ? Math.min(1, coveredMs / spanMs) : null,
    metricMs,
    spanMs,
    metrics,
    speeds: [...speeds].sort((a, b) => a - b),
  };
}
