/*
 * Two sets of established heating compared like for like: by periods, before and after a
 * moment, or between two pump speeds. Only readings of the same outdoor and water target
 * classes are set against each other, with enough of each. A difference is a difference:
 * nothing here calls it an improvement or says what caused it.
 */
import type { Sample } from '../history/types.js';
import {
  buildSeries, continuous, type Series, type SeriesOptions,
} from './phases.js';
import {
  classOf, HOUR_MS, hoursOf, MINUTE_MS, OUTDOOR_EDGES, PUMP_EDGES, round, TARGET_EDGES, UNKNOWN_CLASS,
} from './statistics.js';
import {
  establishedHeating, estimatedHeat, exchangerRise, outletRise, type ThermalOptions,
} from './thermal.js';

export const COMPARISON_METRICS = [
  'compressorHz', 'flow', 'pumpSpeed', 'pressure', 'exchangerRise', 'outletRise', 'estimatedHeatKw', 'waterAboveTarget',
] as const;
export type ComparisonMetric = typeof COMPARISON_METRICS[number];

/** A side needs this much in matched classes. */
export const MIN_USABLE_MS = 2 * HOUR_MS;
/** A class counts with this much on each side. */
export const MIN_CELL_MS = 10 * MINUTE_MS;

export interface Cell {
  ms: number;
  /** [sum, readings] */
  metrics: Partial<Record<ComparisonMetric, [number, number]>>;
}

/** By 'outdoor class|water target class|pump speed class'. */
export type Cells = Record<string, Cell>;

const VALUES: Readonly<Record<ComparisonMetric, (sample: Sample, glycol: number) => number | null>> = {
  compressorHz: (s) => s.compressorHz,
  flow: (s) => s.flow,
  pumpSpeed: (s) => s.pumpSpeed,
  pressure: (s) => s.pressure,
  exchangerRise: (s) => exchangerRise(s),
  outletRise: (s) => outletRise(s),
  estimatedHeatKw: (s, glycol) => estimatedHeat(s.flow, exchangerRise(s), glycol),
  waterAboveTarget: (s) => (s.waterOut === null || s.waterTarget === null ? null : s.waterOut - s.waterTarget),
};

/** The established heating of a series; `keep` chooses the readings. */
export function establishedCells(series: Series, options: ThermalOptions = {}, keep: (sample: Sample) => boolean = () => true): Cells {
  const established = establishedHeating(series, options.establishedMs);
  const cells: Cells = {};
  series.readings.forEach((reading, i) => {
    const { sample, time } = reading;
    if (!established[i] || time < series.from || !keep(sample)) return;
    const previous = series.readings[i - 1];
    // a reading stands for the time back to the one before
    const ms = previous && continuous(series, previous, reading) ? time - previous.time : 0;
    const key = `${classOf(sample.outdoor, OUTDOOR_EDGES)}|${classOf(sample.waterTarget, TARGET_EDGES)}|${classOf(sample.pumpSpeed, PUMP_EDGES)}`;
    const cell = cells[key] ?? { ms: 0, metrics: {} };
    cells[key] = cell;
    cell.ms += ms;
    for (const metric of COMPARISON_METRICS) {
      const value = VALUES[metric](sample, options.glycolFactor ?? 1);
      if (value === null) continue;
      const [sum, n] = cell.metrics[metric] ?? [0, 0];
      cell.metrics[metric] = [sum + value, n + 1];
    }
  });
  return cells;
}

function addCell(into: Cells, key: string, cell: Cell): void {
  const target = into[key] ?? { ms: 0, metrics: {} };
  into[key] = target;
  target.ms += cell.ms;
  for (const metric of COMPARISON_METRICS) {
    const added = cell.metrics[metric];
    if (!added) continue;
    const [sum, n] = target.metrics[metric] ?? [0, 0];
    target.metrics[metric] = [sum + added[0], n + added[1]];
  }
}

export function mergeCells(a: Cells, b: Cells): Cells {
  const merged: Cells = {};
  for (const source of [a, b]) for (const [key, cell] of Object.entries(source)) addCell(merged, key, cell);
  return merged;
}

export type ComparisonConfidence = 'high' | 'medium' | 'low' | 'none';

export interface MetricComparison {
  metric: ComparisonMetric;
  /** null: not enough data to say anything. */
  before: number | null;
  after: number | null;
  difference: number | null;
  /** difference / |before|; null when before is 0. */
  relative: number | null;
  /** Readings used on each side. */
  nBefore: number;
  nAfter: number;
  cells: number;
  confidence: ComparisonConfidence;
}

export interface Comparison {
  status: 'ok' | 'insufficient_data';
  matchedCells: number;
  beforeHours: number;
  afterHours: number;
  confidence: ComparisonConfidence;
  metrics: MetricComparison[];
}

/** Sum over the pump speed: the classes left are outdoor and water target. */
function matchable(cells: Cells): Cells {
  const result: Cells = {};
  for (const [key, cell] of Object.entries(cells)) {
    const [outdoor, target] = key.split('|');
    if (outdoor !== UNKNOWN_CLASS && target !== UNKNOWN_CLASS) addCell(result, `${outdoor}|${target}`, cell);
  }
  return result;
}

function confidence(beforeMs: number, afterMs: number, cells: number): ComparisonConfidence {
  const least = Math.min(beforeMs, afterMs);
  if (least < MIN_USABLE_MS) return 'none';
  if (least >= 12 * HOUR_MS && cells >= 3) return 'high';
  return least >= 4 * HOUR_MS && cells >= 2 ? 'medium' : 'low';
}

export function compareCells(before: Cells, after: Cells): Comparison {
  const a = matchable(before);
  const b = matchable(after);
  const keys = Object.keys(a).filter((key) => a[key]!.ms >= MIN_CELL_MS && (b[key]?.ms ?? 0) >= MIN_CELL_MS);
  const time = (side: Cells, used: string[]) => used.reduce((sum, key) => sum + side[key]!.ms, 0);
  const metrics = COMPARISON_METRICS.map((metric): MetricComparison => {
    const used = keys.filter((key) => a[key]!.metrics[metric] && b[key]!.metrics[metric]);
    const level = confidence(time(a, used), time(b, used), used.length);
    let weights = 0;
    let first = 0;
    let second = 0;
    let nBefore = 0;
    let nAfter = 0;
    for (const key of used) {
      const [sumA, nA] = a[key]!.metrics[metric]!;
      const [sumB, nB] = b[key]!.metrics[metric]!;
      // the same mix of classes on both sides
      const weight = Math.min(a[key]!.ms, b[key]!.ms);
      weights += weight;
      first += (sumA / nA) * weight;
      second += (sumB / nB) * weight;
      nBefore += nA;
      nAfter += nB;
    }
    const usable = level !== 'none' && weights > 0;
    const x = usable ? round(first / weights, 3) : null;
    const y = usable ? round(second / weights, 3) : null;
    const difference = x === null || y === null ? null : round(y - x, 3);
    return {
      metric,
      before: x,
      after: y,
      difference,
      relative: difference === null || x === 0 ? null : round(difference / Math.abs(x!), 3),
      nBefore,
      nAfter,
      cells: used.length,
      confidence: level,
    };
  });
  const level = confidence(time(a, keys), time(b, keys), keys.length);
  return {
    status: level === 'none' ? 'insufficient_data' : 'ok',
    matchedCells: keys.length,
    beforeHours: hoursOf(time(a, keys)),
    afterHours: hoursOf(time(b, keys)),
    confidence: level,
    metrics,
  };
}

/** Before against after a moment, within the samples given. */
export function compareAround(samples: readonly Sample[], at: number, options: SeriesOptions & ThermalOptions = {}): Comparison {
  const series = buildSeries(samples, options);
  return compareCells(
    establishedCells(series, options, (sample) => sample.time < at),
    establishedCells(series, options, (sample) => sample.time >= at),
  );
}

/** The pump speed classes seen, for a comparison between two of them. */
export function pumpSpeedClasses(cells: Cells): { label: string; hours: number }[] {
  const times = new Map<string, number>();
  for (const [key, cell] of Object.entries(cells)) {
    const label = key.split('|')[2]!;
    if (label !== UNKNOWN_CLASS) times.set(label, (times.get(label) ?? 0) + cell.ms);
  }
  return [...times].map(([label, ms]) => ({ label, hours: hoursOf(ms) }));
}

export function compareByPumpSpeed(cells: Cells, first: string, second: string): Comparison {
  const only = (label: string): Cells => Object.fromEntries(Object.entries(cells).filter(([key]) => key.split('|')[2] === label));
  return compareCells(only(first), only(second));
}
