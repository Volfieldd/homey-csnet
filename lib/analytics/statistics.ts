/*
 * The figures the report is made of. Exact quantiles for lists; for values gathered over
 * many days, sparse histograms with a fixed bin width: two of them add up, and a quantile
 * read from one is within half a bin of the exact one (exact for values that are
 * multiples of the width). null means "not known".
 */

export interface Summary {
  n: number;
  min: number | null;
  max: number | null;
  mean: number | null;
  median: number | null;
  p10: number | null;
  p25: number | null;
  p75: number | null;
  p90: number | null;
  p95: number | null;
}

export interface Histogram {
  width: number;
  n: number;
  sum: number;
  min: number | null;
  max: number | null;
  /** Count by bin index: the bin stands for index x width. */
  bins: Record<string, number>;
}

export const MINUTE_MS = 60_000;
export const HOUR_MS = 3_600_000;

export const round = (value: number, digits = 2): number => {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
};

export const minutesOf = (ms: number): number => round(ms / MINUTE_MS, 1);
export const hoursOf = (ms: number): number => round(ms / HOUR_MS, 2);

/** a / b, or null without a denominator. */
export const ratio = (a: number, b: number, digits = 3): number | null => (b > 0 ? round(a / b, digits) : null);

export function mean(values: readonly number[]): number | null {
  return values.length === 0 ? null : values.reduce((sum, value) => sum + value, 0) / values.length;
}

/** Linear interpolation between the two nearest of values sorted ascending. */
function interpolate(length: number, q: number, at: (index: number) => number): number {
  const position = (length - 1) * q;
  const low = at(Math.floor(position));
  const high = at(Math.ceil(position));
  return low + (high - low) * (position - Math.floor(position));
}

export function quantile(values: readonly number[], q: number): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return interpolate(sorted.length, q, (index) => sorted[index]!);
}

export const median = (values: readonly number[]): number | null => quantile(values, 0.5);

export function emptySummary(): Summary {
  return {
    n: 0, min: null, max: null, mean: null, median: null, p10: null, p25: null, p75: null, p90: null, p95: null,
  };
}

export function summaryOf(values: readonly number[]): Summary {
  if (values.length === 0) return emptySummary();
  const sorted = [...values].sort((a, b) => a - b);
  const q = (at: number) => round(interpolate(sorted.length, at, (index) => sorted[index]!));
  return {
    n: sorted.length,
    min: sorted[0]!,
    max: sorted[sorted.length - 1]!,
    mean: round(mean(sorted)!),
    median: q(0.5),
    p10: q(0.1),
    p25: q(0.25),
    p75: q(0.75),
    p90: q(0.9),
    p95: q(0.95),
  };
}

export function emptyHistogram(width: number): Histogram {
  return {
    width, n: 0, sum: 0, min: null, max: null, bins: {},
  };
}

export function addValue(histogram: Histogram, value: number | null): void {
  if (value === null || !Number.isFinite(value)) return;
  const bin = String(Math.round(value / histogram.width));
  histogram.bins[bin] = (histogram.bins[bin] ?? 0) + 1;
  histogram.n += 1;
  histogram.sum += value;
  histogram.min = histogram.min === null ? value : Math.min(histogram.min, value);
  histogram.max = histogram.max === null ? value : Math.max(histogram.max, value);
}

export function mergeHistograms(a: Histogram, b: Histogram): Histogram {
  if (a.width !== b.width) throw new Error('Histograms of different bin widths');
  const bins = { ...a.bins };
  for (const [bin, count] of Object.entries(b.bins)) bins[bin] = (bins[bin] ?? 0) + count;
  const pick = (x: number | null, y: number | null, of: (...v: number[]) => number) => {
    if (x === null) return y;
    return y === null ? x : of(x, y);
  };
  return {
    width: a.width, n: a.n + b.n, sum: a.sum + b.sum, min: pick(a.min, b.min, Math.min), max: pick(a.max, b.max, Math.max), bins,
  };
}

export function histogramSummary(histogram: Histogram): Summary {
  if (histogram.n === 0) return emptySummary();
  const sorted = Object.entries(histogram.bins).map(([bin, count]) => [Number(bin), count] as const).sort((a, b) => a[0] - b[0]);
  const at = (index: number): number => {
    let seen = 0;
    for (const [bin, count] of sorted) {
      seen += count;
      if (index < seen) return bin * histogram.width;
    }
    return sorted[sorted.length - 1]![0] * histogram.width;
  };
  const q = (value: number) => round(interpolate(histogram.n, value, at));
  return {
    n: histogram.n,
    min: round(histogram.min!),
    max: round(histogram.max!),
    mean: round(histogram.sum / histogram.n),
    median: q(0.5),
    p10: q(0.1),
    p25: q(0.25),
    p75: q(0.75),
    p90: q(0.9),
    p95: q(0.95),
  };
}

/** Outdoor temperature classes (°C), lower bound included. */
export const OUTDOOR_EDGES = [-10, -5, 0, 5, 10, 15] as const;
/** Water target classes (°C). */
export const TARGET_EDGES = [25, 30, 35, 40, 45, 50, 55] as const;
/** Pump speed classes (%). */
export const PUMP_EDGES = [20, 30, 40, 50, 60, 70, 80, 90] as const;
export const UNKNOWN_CLASS = 'unknown';

/** '<-10', '-10..-5', ..., '>=15', or 'unknown'. */
export function classOf(value: number | null, edges: readonly number[]): string {
  if (value === null) return UNKNOWN_CLASS;
  const above = edges.findIndex((edge) => value < edge);
  if (above === 0) return `<${edges[0]}`;
  if (above === -1) return `>=${edges[edges.length - 1]}`;
  return `${edges[above - 1]}..${edges[above]}`;
}

/** The labels of the classes in order, 'unknown' last. */
export function classLabels(edges: readonly number[]): string[] {
  return [`<${edges[0]}`, ...edges.slice(1).map((edge, i) => `${edges[i]}..${edge}`), `>=${edges[edges.length - 1]}`, UNKNOWN_CLASS];
}

/** Add the numbers of `from` to those of `into`, key by key. */
export function addCounts(into: Record<string, number>, from: Record<string, number>): Record<string, number> {
  for (const [key, value] of Object.entries(from)) into[key] = (into[key] ?? 0) + value;
  return into;
}
