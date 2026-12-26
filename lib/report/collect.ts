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
import { runningOf } from '../analytics/phases.js';
import { median, quantile } from '../analytics/statistics.js';
import type { QuarterBucket, Sample } from '../history/types.js';
import { applicableProfile } from '../manufacturer/profiles.js';
import type { ModelProfile } from '../manufacturer/types.js';
import { detectChanges, emptyObservedState, type ObservedChange } from '../monitoring/interventions.js';
import { isStaleSample } from '../monitoring/quality.js';
import {
  addDays, binFor, BUCKET_MS, bucketValue, daysBetween, DAY, HOUR, METRICS, MINUTE, sampleValue, scatterOf, SeriesCollector, zoneOf, type Scatter,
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
  shortCycling: number;
  electricityKwh: number | null;
  heatKwh: number | null;
  defrosts: number | null;
  defrostMinutes: number | null;
  dhwMinutes: number | null;
  backupMinutes: number | null;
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
  pressureReturn: Scatter;
  flowPump: Scatter;
  /** The latest fresh reading of the period. */
  last: Sample | null;
  /** The latest value of each metric, with its time. */
  latest: Partial<Record<Metric, { time: number; value: number }>>;
  outdoor: { sum: number; n: number };
  expected: number;
  received: number;
  /** Readings having each metric. */
  metricCounts: Partial<Record<Metric, number>>;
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

type StoredDigest = Digest & { limits?: string };

/** A stored digest of this unit and day, or null; time out of range of other limits is dropped. */
export function parseDigest(json: string | null, unit: number, day: string, limits: Limits): Digest | null {
  if (!json) return null;
  try {
    const digest = JSON.parse(json) as StoredDigest;
    if (digest.version !== DIGEST_VERSION || digest.unit !== unit || digest.days.length !== 1 || digest.days[0] !== day) return null;
    if (digest.limits !== limitsKey(limits)) {
      const none = () => ({
        observedMs: 0, belowMs: 0, aboveMs: 0, episodes: [],
      });
      digest.hydraulic.pressureRange = none();
      digest.hydraulic.flowRange = none();
    }
    delete digest.limits;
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
    if (stored && (stored.samples > digest.samples || (stored.samples === digest.samples && !withContext))) return;
    const json = JSON.stringify({ ...digest, limits: limitsKey(limits) });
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

function dayStats(day: string, zone: Zone, basis: DayBasis, digest: Digest | null, samples: readonly Sample[], buckets: readonly QuarterBucket[]): DayStats {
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
    shortCycling: summary?.shortCycling.length ?? 0,
    electricityKwh: energy?.electricityKwh ?? null,
    heatKwh: energy?.heatKwh ?? null,
    defrosts: summary ? summary.defrost.episodes : null,
    defrostMinutes: digest ? Math.round(digest.defrost.episodes.reduce((sum, e) => sum + e.minutes, 0) * 10) / 10 : null,
    dhwMinutes: summary ? summary.dhw.dhwMinutes + summary.dhw.boostMinutes + summary.dhw.legionellaMinutes : null,
    backupMinutes: summary ? summary.dhw.backupHeater.minutes : null,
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
    pressureReturn: scatterOf(1, 0.04),
    flowPump: scatterOf(1, 0.2),
    last: null,
    latest: {},
    outdoor: { sum: 0, n: 0 },
    expected: Math.max(1, Math.floor((end - start) / intervalMs)),
    received: 0,
    metricCounts: {},
    staleReadings: 0,
    alarms: [],
    changes: [],
  };
  const alarms = new Map<number, AlarmSeen>();
  let alarm = 0;
  let observed = emptyObservedState();
  const unmerged: Digest[] = [];
  let previous: { day: string; samples: Sample[] } | null = null;

  const count = (metric: Metric, n: number) => {
    result.metricCounts[metric] = (result.metricCounts[metric] ?? 0) + n;
  };
  const latest = (metric: Metric, time: number, value: number) => {
    result.latest[metric] = { time, value };
  };

  const takeSample = (sample: Sample) => {
    result.series.addSample(sample);
    for (const metric of METRICS) {
      const value = sampleValue(sample, metric);
      if (value === null) continue;
      count(metric, 1);
      latest(metric, sample.time, value);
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
      time: sample.time, pumpSpeed: sample.pumpSpeed, pumpRunning: sample.pumpRunning, curves: { curve: sample.heatingCurve },
    });
    observed = next.state;
    result.changes.push(...next.changes);
    if (result.changes.length > 60) result.changes.splice(0, result.changes.length - 60);
    result.last = sample;
  };

  const takeBucket = (bucket: QuarterBucket) => {
    result.series.addBucket(bucket);
    for (const metric of METRICS) {
      const spread = bucketValue(bucket, metric);
      if (!spread) continue;
      count(metric, bucket.n);
      latest(metric, bucket.time, spread[1]);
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
      let digest: Digest | null = null;
      let basis: DayBasis = 'quarter';
      if (samples.length > 0) {
        const before = addDays(day, -1);
        let context: Sample[] = [];
        if (previous && previous.day === before) context = previous.samples;
        else if (journal.has(before)) context = (await readDay(sources, before)).slice(-200);
        const options: DigestOptions = {
          day,
          context,
          pressureRange: limits.pressureRange,
          flowRange: limits.flowRange,
          flowMinLpm: limits.flowMinLpm,
        };
        digest = digestDay(samples, options);
        basis = 'minute';
        previous = { day, samples: samples.slice(-200) };
        if (day < today) await keepDigest(sources, day, digest, limits, context.length > 0);
      } else if (digests.has(day)) {
        digest = await storedDigest(sources, day, limits);
        if (digest) basis = 'digest';
      }
      if (digest) result.cells.set(day, digest.cells);

      if (inside.has(day) && (digest || buckets.length > 0 || samples.length > 0)) {
        if (samples.length > 0) {
          const slots = new Set<number>();
          for (const sample of samples) {
            if (isStaleSample(sample)) {
              result.staleReadings += 1;
              continue;
            }
            slots.add(Math.floor(sample.time / intervalMs));
            takeSample(sample);
          }
          result.received += slots.size;
        } else {
          buckets.forEach(takeBucket);
          const perBucket = Math.ceil(BUCKET_MS / intervalMs);
          const fromBuckets = buckets.reduce((sum, bucket) => sum + Math.min(bucket.n, perBucket), 0);
          result.received += fromBuckets || Math.min(digest?.samples ?? 0, Math.ceil(DAY / intervalMs));
        }
        result.days.push(dayStats(day, zone, basis, digest, samples, buckets));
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
  coverage: number | null;
  metrics: Set<Metric>;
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
  const bucketDays = new Map<string, { n: number }>();
  const metrics = new Set<Metric>();
  if (wanted.length > 0) {
    for await (const chunk of localBuckets(sources, wanted[0]!, wanted[wanted.length - 1]!, zone)) {
      bucketDays.set(chunk.day, { n: chunk.buckets.reduce((sum, bucket) => sum + bucket.n, 0) });
      for (const bucket of chunk.buckets) {
        for (const metric of METRICS) if (!metrics.has(metric) && bucketValue(bucket, metric)) metrics.add(metric);
      }
      await yieldToLoop();
    }
  }
  const days: Seen['days'] = [];
  for (const day of wanted) {
    const bucket = bucketDays.get(day);
    let rows = bucket?.n ?? 0;
    // one journal day without buckets is read; the others are counted from their buckets
    if (journal.has(day)) {
      if (rows === 0 || metrics.size === 0) {
        const samples = await readDay(sources, day);
        rows = samples.length;
        for (const sample of samples) for (const metric of METRICS) if (sampleValue(sample, metric) !== null) metrics.add(metric);
        await yieldToLoop();
      }
      if (rows > 0) days.push({ day, rows, basis: 'minute' });
    } else if (bucket) {
      days.push({ day, rows, basis: digests.has(day) ? 'digest' : 'quarter' });
    } else if (digests.has(day)) {
      const digest = await storedDigest(sources, day, limits);
      if (digest) days.push({ day, rows: digest.samples, basis: 'digest' });
    }
  }
  const start = zone.startOf(period.from);
  const end = Math.min(zone.startOf(addDays(period.to, 1)), now);
  const expected = Math.floor((end - start) / intervalMs);
  const rows = days.reduce((sum, day) => sum + day.rows, 0);
  return {
    requested: period,
    days,
    rows,
    coverage: expected > 0 ? Math.min(1, rows / expected) : null,
    metrics,
  };
}
