/*
 * Samples summed up into 15 minute buckets (UTC quarter hours), one sample at a time.
 *
 * A hole stays a hole: a quarter without readings has no bucket, `n` says how many
 * readings a bucket holds, and nothing is carried forward. Readings that are not fresh
 * (an earlier answer standing in, a silent unit) are not counted.
 *
 * Everything here is pure; the state is plain JSON so that it can be kept over a restart.
 */
import { SILENT_AFTER_MS } from '../health.js';
import {
  QUARTER_METRICS, QUARTER_MS, type QuarterBucket, type QuarterMetric, type Sample, type Spread,
} from './types.js';

/** [minimum, sum, maximum, count] */
type Running = [number, number, number, number];
/** [readings where it was so, readings where it was known] */
type Share = [number, number];

export interface QuarterState {
  unit: number;
  /** Start of the bucket. */
  time: number;
  n: number;
  /** Time of the last sample counted. */
  last: number;
  acquiredAt: number | null;
  metrics: Partial<Record<QuarterMetric, Running>>;
  compressorOn: Share;
  defrost: Share;
  dhw: Share;
}

export function quarterStart(time: number): number {
  return Math.floor(time / QUARTER_MS) * QUARTER_MS;
}

/** Whether a sample is a reading of its own time. */
export function freshSample(sample: Sample): boolean {
  if (sample.dataQuality === 'carried_over' || sample.dataQuality === 'silent') return false;
  return sample.lastContact === null || sample.time - sample.lastContact <= SILENT_AFTER_MS;
}

/** The sample's value of a metric. The room is circuit 1, or circuit 2 where there is no 1. */
export function metricValue(sample: Sample, metric: QuarterMetric): number | null {
  const room = sample.c1 ?? sample.c2;
  switch (metric) {
    case 'roomTemperature': return room?.temperature ?? null;
    case 'roomTarget': return room?.target ?? null;
    case 'dhwTemperature': return sample.dhw?.temperature ?? null;
    case 'dhwTarget': return sample.dhw?.target ?? null;
    default: return sample[metric];
  }
}

/** Whether the unit makes hot water, or null without the tank's status. */
function makingHotWater(sample: Sample): boolean | null {
  const status = sample.dhw?.status ?? null;
  if (status === null) return null;
  return status === 'dhw_on' || sample.dhwHeater === true;
}

const share = ([hits, known]: Share, value: boolean | null): Share => (value === null ? [hits, known] : [hits + Number(value), known + 1]);
const fraction = ([hits, known]: Share): number | null => (known === 0 ? null : Math.round((hits / known) * 1000) / 1000);
const round = (value: number) => Math.round(value * 100) / 100;

export function bucketOf(state: QuarterState): QuarterBucket {
  const metrics: QuarterBucket['metrics'] = {};
  for (const metric of QUARTER_METRICS) {
    const running = state.metrics[metric];
    if (!running) continue;
    const [min, sum, max, count] = running;
    const spread: Spread = [round(min), round(sum / count), round(max)];
    metrics[metric] = spread;
  }
  return {
    time: state.time,
    n: state.n,
    metrics,
    compressorOn: fraction(state.compressorOn),
    defrost: fraction(state.defrost),
    dhw: fraction(state.dhw),
  };
}

/**
 * Count one sample of the state's unit. `closed` is the bucket this sample ends. A stale
 * sample, a repeat of the same acquisition, one out of order or of another unit changes
 * nothing.
 */
export function addSample(state: QuarterState | null, sample: Sample): { state: QuarterState | null; closed: QuarterBucket | null } {
  const unchanged = { state, closed: null };
  if (!freshSample(sample)) return unchanged;
  if (state && (sample.unit !== state.unit || sample.time <= state.last
    || (sample.acquiredAt !== null && sample.acquiredAt === state.acquiredAt))) return unchanged;
  const time = quarterStart(sample.time);
  const same = state !== null && state.time === time;
  const base: QuarterState = same ? state : {
    unit: sample.unit, time, n: 0, last: 0, acquiredAt: null, metrics: {}, compressorOn: [0, 0], defrost: [0, 0], dhw: [0, 0],
  };
  const metrics = { ...base.metrics };
  for (const metric of QUARTER_METRICS) {
    const value = metricValue(sample, metric);
    if (value === null) continue;
    const running = metrics[metric];
    metrics[metric] = running
      ? [Math.min(running[0], value), running[1] + value, Math.max(running[2], value), running[3] + 1]
      : [value, value, value, 1];
  }
  return {
    state: {
      unit: sample.unit,
      time,
      n: base.n + 1,
      last: sample.time,
      acquiredAt: sample.acquiredAt,
      metrics,
      compressorOn: share(base.compressorOn, sample.compressorRunning),
      defrost: share(base.defrost, sample.defrost),
      dhw: share(base.dhw, makingHotWater(sample)),
    },
    closed: state && !same ? bucketOf(state) : null,
  };
}

/** The buckets of one unit's samples, oldest first. */
export function buildQuarters(samples: readonly Sample[], unit: number): QuarterBucket[] {
  const buckets: QuarterBucket[] = [];
  let state: QuarterState | null = null;
  for (const sample of [...samples].sort((a, b) => a.time - b.time)) {
    if (sample.unit !== unit) continue;
    const next = addSample(state, sample);
    if (next.closed) buckets.push(next.closed);
    state = next.state;
  }
  if (state) buckets.push(bucketOf(state));
  return buckets;
}

const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);
const numbers = (value: unknown, length: number) => Array.isArray(value) && value.length === length && value.every(finite);

/** A state read back from a file, or null when it is not one. */
export function storedQuarterState(value: unknown): QuarterState | null {
  if (typeof value !== 'object' || value === null) return null;
  const state = value as QuarterState;
  const ok = finite(state.unit) && finite(state.time) && finite(state.n) && finite(state.last)
    && (state.acquiredAt === null || finite(state.acquiredAt))
    && typeof state.metrics === 'object' && state.metrics !== null
    && Object.values(state.metrics).every((running) => numbers(running, 4))
    && [state.compressorOn, state.defrost, state.dhw].every((item) => numbers(item, 2));
  return ok ? state : null;
}
