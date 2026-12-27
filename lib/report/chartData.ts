/*
 * The data of the charts: local days, the values of a metric in a reading or in a 15 minute
 * bucket, bins of median with a minimum to maximum band for long periods, and series that
 * are broken wherever readings are missing. Canonical units here (°C, bar, L/min, Hz).
 */
import { daysBefore } from '../history/retention.js';
import { metricValue } from '../history/quarters.js';
import type { QuarterBucket, QuarterMetric, Sample } from '../history/types.js';
import type { Quantity } from '../units.js';
import type { ChartPoint, ChartSeries } from './model.js';

export const MINUTE = 60_000;
export const HOUR = 60 * MINUTE;
export const DAY = 24 * HOUR;
/** Longest time between two minute readings of one line. */
export const MINUTE_GAP = 95_000;
export const BUCKET_MS = 15 * MINUTE;
export const BUCKET_GAP = 1.5 * BUCKET_MS;

export interface Zone {
  /** YYYY-MM-DD of an instant in the time zone. */
  dayOf(time: number): string;
  /** The instant the local day begins. */
  startOf(day: string): number;
}

export const addDays = (day: string, count: number): string => daysBefore(day, -count);

/** The days of [from, to], both included. */
export function daysBetween(from: string, to: string): string[] {
  const days: string[] = [];
  for (let day = from; day <= to && days.length < 1000; day = addDays(day, 1)) days.push(day);
  return days;
}

export function zoneOf(timeZone: string): Zone {
  const options: Intl.DateTimeFormatOptions = {
    hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric',
  };
  let formatter: Intl.DateTimeFormat;
  try {
    formatter = new Intl.DateTimeFormat('en-US', { ...options, timeZone });
  } catch {
    formatter = new Intl.DateTimeFormat('en-US', { ...options, timeZone: 'UTC' });
  }
  const offsets = new Map<number, number>();
  // offsets only change on quarter hours
  const offset = (time: number): number => {
    const key = Math.floor(time / BUCKET_MS);
    let value = offsets.get(key);
    if (value === undefined) {
      const at = key * BUCKET_MS;
      const parts = Object.fromEntries(formatter.formatToParts(at).map((part) => [part.type, Number(part.value)]));
      value = Date.UTC(parts.year!, parts.month! - 1, parts.day!, parts.hour!, parts.minute!) - at;
      if (offsets.size > 100_000) offsets.clear();
      offsets.set(key, value);
    }
    return value;
  };
  return {
    dayOf: (time) => new Date(time + offset(time)).toISOString().slice(0, 10),
    startOf: (day) => {
      const wall = Date.parse(`${day}T00:00:00Z`);
      return wall - offset(wall - offset(wall));
    },
  };
}

export const METRICS = [
  'pressure', 'flow', 'pumpSpeed', 'compressorHz', 'compressorA', 'waterOut', 'waterIn', 'waterTarget', 'exchangerOut', 'deltaT',
  'outdoor', 'room', 'roomTarget', 'dhw', 'dhwTarget', 'dhwTop', 'dhwBottom', 'heatKw', 'electricKw',
  'discharge', 'evaporator', 'gas', 'liquid', 'dischargePressure', 'suctionPressure',
] as const;
export type Metric = typeof METRICS[number];

/** How a metric is converted for display; the others (Hz, %, kW) are shown as they are. */
export const QUANTITIES: Readonly<Partial<Record<Metric, Quantity>>> = {
  pressure: 'pressure',
  flow: 'flow',
  waterOut: 'temperature',
  waterIn: 'temperature',
  waterTarget: 'temperature',
  exchangerOut: 'temperature',
  deltaT: 'temperature_delta',
  outdoor: 'temperature',
  room: 'temperature',
  roomTarget: 'temperature',
  dhw: 'temperature',
  dhwTarget: 'temperature',
  dhwTop: 'temperature',
  dhwBottom: 'temperature',
  discharge: 'temperature',
  evaporator: 'temperature',
  gas: 'temperature',
  liquid: 'temperature',
  dischargePressure: 'pressure',
  suctionPressure: 'pressure',
};

const BUCKET_NAMES: Readonly<Record<Exclude<Metric, 'deltaT'>, QuarterMetric>> = {
  pressure: 'pressure',
  flow: 'flow',
  pumpSpeed: 'pumpSpeed',
  compressorHz: 'compressorHz',
  compressorA: 'compressorA',
  waterOut: 'waterOut',
  waterIn: 'waterIn',
  waterTarget: 'waterTarget',
  exchangerOut: 'exchangerOut',
  outdoor: 'outdoor',
  room: 'roomTemperature',
  roomTarget: 'roomTarget',
  dhw: 'dhwTemperature',
  dhwTarget: 'dhwTarget',
  dhwTop: 'dhwTop',
  dhwBottom: 'dhwBottom',
  heatKw: 'heatKw',
  electricKw: 'electricKw',
  discharge: 'discharge',
  evaporator: 'evaporator',
  gas: 'gas',
  liquid: 'liquid',
  dischargePressure: 'dischargePressure',
  suctionPressure: 'suctionPressure',
};

export function sampleValue(sample: Sample, metric: Metric): number | null {
  if (metric === 'deltaT') {
    // across the heat pump's exchanger, while water moves
    return sample.exchangerOut === null || sample.waterIn === null || sample.pumpRunning === false
      ? null : sample.exchangerOut - sample.waterIn;
  }
  // a flow or a speed read with the pump stopped is no circulation figure
  if ((metric === 'flow' || metric === 'pumpSpeed') && sample.pumpRunning === false) return null;
  const value = metricValue(sample, BUCKET_NAMES[metric]);
  return metric === 'pumpSpeed' && value === 0 ? null : value;
}

/** What a reading was taken in, for the metrics that only say something then. */
export interface ReadingState {
  running: boolean;
  hotWater: boolean;
  defrost: boolean;
  /** Space heating with the compressor running steadily. */
  established: boolean;
}

const COMPRESSOR_METRICS: readonly Metric[] = ['compressorHz', 'compressorA', 'discharge', 'evaporator', 'gas', 'liquid', 'dischargePressure', 'suctionPressure'];
const WATER_METRICS: readonly Metric[] = ['waterOut', 'waterIn', 'waterTarget', 'exchangerOut'];

/**
 * Whether a metric says something of the installation in that state: a stopped compressor,
 * hot water or a defrost would bury it, on a long chart, under values of something else.
 */
export function relevant(metric: Metric, state: ReadingState): boolean {
  if (COMPRESSOR_METRICS.includes(metric)) return state.running;
  if (WATER_METRICS.includes(metric)) return state.running && !state.hotWater && !state.defrost;
  if (metric === 'deltaT' || metric === 'heatKw') return state.established;
  if (metric === 'flow' || metric === 'pumpSpeed') return !state.hotWater;
  return true;
}

/** What a 15 minute bucket was taken in: the compressor on or in hot water for any part of it. */
export function bucketState(bucket: QuarterBucket): ReadingState {
  const running = bucket.compressorOn === 1;
  const hotWater = (bucket.dhw ?? 0) > 0;
  const defrost = (bucket.defrost ?? 0) > 0;
  return {
    running, hotWater, defrost, established: running && !hotWater && !defrost,
  };
}

/** [minimum, mean, maximum] of a metric in a bucket. */
export function bucketValue(bucket: QuarterBucket, metric: Metric): readonly [number, number, number] | null {
  if (metric === 'deltaT') {
    const out = bucket.metrics.exchangerOut;
    const back = bucket.metrics.waterIn;
    if (!out || !back) return null;
    const delta = out[1] - back[1];
    return [delta, delta, delta];
  }
  const spread = bucket.metrics[BUCKET_NAMES[metric]] ?? null;
  // A quarter the pump paused in: its zeros are no flow of the running pump. A pause shows
  // as a stopped pump speed, or as a compressor that did not run all quarter; with the
  // compressor on throughout, a zero is a reading to keep.
  if (metric === 'flow' && spread && spread[0] <= 0) {
    const stopped = (bucket.metrics.pumpSpeed?.[0] ?? 1) <= 0;
    if (spread[2] > 0 && (stopped || bucket.compressorOn !== 1)) return [spread[2], spread[2], spread[2]];
    if (spread[2] <= 0 && stopped) return null;
  }
  // the speed the pump ran at in that quarter: its pauses would pull a mean down
  if (metric === 'pumpSpeed' && spread) return spread[2] > 0 ? [spread[2], spread[2], spread[2]] : null;
  return spread;
}

/** 0: the readings themselves; else the width of a bin. */
export function binFor(spanMs: number): number {
  if (spanMs <= 2 * DAY + HOUR) return 0;
  if (spanMs <= 10 * DAY + HOUR) return BUCKET_MS;
  if (spanMs <= 45 * DAY + HOUR) return HOUR;
  return spanMs <= 120 * DAY + HOUR ? 3 * HOUR : DAY;
}

export interface Point {
  x: number;
  value: number;
  low: number;
  high: number;
  /** Longest distance to the previous point that still joins them. */
  gap: number;
}

interface Open {
  key: number;
  x: number;
  values: number[];
  low: number;
  high: number;
}

function middle(values: number[]): number {
  values.sort((a, b) => a - b);
  const half = values.length >> 1;
  return values.length % 2 === 1 ? values[half]! : (values[half - 1]! + values[half]!) / 2;
}

/**
 * The points of every metric over one period, fed in time order. With bins, a point is the
 * median of a bin and its band the lowest and highest readings; a bin without readings has
 * no point, so the line breaks.
 */
export class SeriesCollector {

  private readonly done = new Map<Metric, Point[]>();
  private readonly open = new Map<Metric, Open>();
  private readonly from: number;
  private readonly zone: Zone;
  readonly binMs: number;
  /** Longest gap between two readings of a line. */
  private minuteGap = MINUTE_GAP;
  /** The local day of the last value binned by day: a year has millions of them. */
  private day = {
    from: 0, to: 0, key: 0, x: 0,
  };

  constructor(from: number, binMs: number, zone: Zone, pollIntervalMs = MINUTE) {
    this.from = from;
    this.binMs = binMs;
    this.zone = zone;
    this.expect(pollIntervalMs);
  }

  /** The interval the readings added from now on were recorded with. */
  expect(intervalMs: number): void {
    this.minuteGap = Math.max(MINUTE_GAP, intervalMs * 1.5 + 5_000);
  }

  add(metric: Metric, time: number, value: number, low: number, high: number, fromBucket: boolean): void {
    if (!Number.isFinite(value)) return;
    if (this.binMs === 0) {
      const gap = fromBucket ? BUCKET_GAP : this.minuteGap;
      this.push(metric, {
        x: time, value, low, high, gap,
      });
      return;
    }
    let key: number;
    let x: number;
    if (this.binMs >= DAY) {
      if (time < this.day.from || time >= this.day.to) {
        const day = this.zone.dayOf(time);
        const from = this.zone.startOf(day);
        this.day = {
          from, to: this.zone.startOf(addDays(day, 1)), key: Date.parse(`${day}T00:00:00Z`), x: from + DAY / 2,
        };
      }
      ({ key, x } = this.day);
    } else {
      key = Math.floor((time - this.from) / this.binMs);
      x = this.from + (key + 0.5) * this.binMs;
    }
    let bin = this.open.get(metric);
    if (bin && bin.key !== key) {
      this.close(metric, bin);
      bin = undefined;
    }
    if (!bin) {
      bin = {
        key, x, values: [], low, high,
      };
      this.open.set(metric, bin);
    }
    bin.values.push(value);
    bin.low = Math.min(bin.low, low);
    bin.high = Math.max(bin.high, high);
  }

  /** With `state`, only the metrics that say something then. */
  addSample(sample: Sample, state?: ReadingState): void {
    for (const metric of METRICS) {
      if (state && !relevant(metric, state)) continue;
      const value = sampleValue(sample, metric);
      if (value !== null) this.add(metric, sample.time, value, value, value, false);
    }
  }

  addBucket(bucket: QuarterBucket, state?: ReadingState): void {
    for (const metric of METRICS) {
      if (state && !relevant(metric, state)) continue;
      const spread = bucketValue(bucket, metric);
      // a bucket stands for the middle of its quarter
      if (spread) this.add(metric, bucket.time + BUCKET_MS / 2, spread[1], spread[0], spread[2], true);
    }
  }

  points(metric: Metric): Point[] {
    const bin = this.open.get(metric);
    if (bin) {
      this.close(metric, bin);
      this.open.delete(metric);
    }
    return this.done.get(metric) ?? [];
  }

  has(metric: Metric): boolean {
    return this.done.has(metric) || this.open.has(metric);
  }

  private close(metric: Metric, bin: Open): void {
    this.push(metric, {
      x: bin.x, value: middle(bin.values), low: bin.low, high: bin.high, gap: this.binMs * 1.5,
    });
  }

  private push(metric: Metric, point: Point): void {
    const list = this.done.get(metric);
    if (list) list.push(point);
    else this.done.set(metric, [point]);
  }

}

/**
 * A line of the chart. A null is put in every stretch longer than its readings allow, so
 * that a hole stays a hole whatever the mix of sources; `convert` gives the display unit.
 */
export function lineSeries(
  label: string,
  points: readonly Point[],
  options: { envelope?: boolean; convert?: (value: number) => number; style?: ChartSeries['style'] } = {},
): ChartSeries {
  const convert = options.convert ?? ((value: number) => Math.round(value * 100) / 100);
  const values: ChartPoint[] = [];
  const band: [number, number | null, number | null][] = [];
  let maxGap = MINUTE_GAP;
  let previous: Point | null = null;
  for (const point of points) {
    const allowed = previous ? Math.max(point.gap, previous.gap) : point.gap;
    maxGap = Math.max(maxGap, point.gap);
    if (previous && point.x - previous.x > allowed) {
      const x = (point.x + previous.x) / 2;
      values.push([x, null]);
      band.push([x, null, null]);
    }
    values.push([point.x, convert(point.value)]);
    band.push([point.x, convert(point.low), convert(point.high)]);
    previous = point;
  }
  const series: ChartSeries = { label, points: values, maxGap };
  if (options.style) series.style = options.style;
  if (options.envelope && points.some((point) => point.low !== point.high)) series.envelope = band;
  return series;
}

/** One point a local day: the median of the day's points, between its lowest and highest. */
export function dailyPoints(points: readonly Point[], zone: Zone): Point[] {
  const days = new Map<string, Point[]>();
  for (const point of points) {
    const day = zone.dayOf(point.x);
    const list = days.get(day);
    if (list) list.push(point);
    else days.set(day, [point]);
  }
  return [...days].map(([day, list]) => ({
    x: zone.startOf(day) + DAY / 2,
    value: middle(list.map((point) => point.value)),
    low: list.reduce((low, point) => Math.min(low, point.low), Infinity),
    high: list.reduce((high, point) => Math.max(high, point.high), -Infinity),
    gap: 1.5 * DAY,
  }));
}

/** The stretches of [from, to] long enough without any point of any list to be shown. */
export function holesOf(lists: readonly (readonly Point[])[], from: number, to: number): { from: number; to: number }[] {
  const points = lists.flat().sort((a, b) => a.x - b.x);
  if (points.length === 0) return [];
  const holes: { from: number; to: number }[] = [];
  let at = from;
  let { gap } = (points[0]!);
  for (const point of points) {
    if (point.x - at > Math.max(30 * MINUTE, 2 * Math.max(gap, point.gap))) holes.push({ from: at + gap / 2, to: point.x - point.gap / 2 });
    at = point.x;
    gap = point.gap;
  }
  if (to - at > Math.max(30 * MINUTE, 2 * gap)) holes.push({ from: at + gap / 2, to });
  return holes;
}

export interface Scatter {
  readonly n: number;
  add(x: number | null, y: number | null): void;
  points(): (readonly [number, number])[];
  /** Pearson's r, or null without enough pairs or variation. */
  correlation(): number | null;
}

/** Pairs of values: one mark for each cell of a fine grid, and the sums of a correlation. */
export function scatterOf(stepX: number, stepY: number): Scatter {
  const cells = new Map<string, readonly [number, number]>();
  let n = 0;
  let sx = 0;
  let sy = 0;
  let sxx = 0;
  let syy = 0;
  let sxy = 0;
  return {
    get n() {
      return n;
    },
    add(x, y) {
      if (x === null || y === null) return;
      n += 1;
      sx += x;
      sy += y;
      sxx += x * x;
      syy += y * y;
      sxy += x * y;
      const i = Math.round(x / stepX);
      const j = Math.round(y / stepY);
      const key = `${i}:${j}`;
      if (!cells.has(key) && cells.size < 4000) cells.set(key, [i * stepX, j * stepY]);
    },
    points: () => [...cells.values()].sort((a, b) => a[0] - b[0] || a[1] - b[1]),
    correlation() {
      if (n < 30) return null;
      const vx = sxx - (sx * sx) / n;
      const vy = syy - (sy * sy) / n;
      if (vx <= 1e-6 || vy <= 1e-9) return null;
      return (sxy - (sx * sy) / n) / Math.sqrt(vx * vy);
    },
  };
}
