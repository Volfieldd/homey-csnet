/*
 * Fewer points for a chart without changing what it shows: the first, last, lowest and
 * highest of each bucket are kept, as are both sides of every threshold crossing, start
 * and stop, the readings around the marked instants, and every hole. The same readings
 * always give the same result; no value is ever computed.
 */
import type { ChartPoint } from './model.js';

export interface DecimateOptions {
  /** Aimed at, not a ceiling: what must be kept is kept. */
  maxPoints: number;
  /** Two readings further apart are a hole; null or absent: only null values are. */
  maxGap?: number | null;
  /** Stretches without data: nothing is joined across them. */
  holes?: readonly { from: number; to: number }[];
  thresholds?: readonly number[];
  /** Instants (x) whose neighbouring readings are kept. */
  marks?: readonly number[];
}

type Reading = [number, number];

/** The unbroken runs of readings, in ascending x. */
export function splitSegments(
  points: readonly ChartPoint[],
  maxGap: number | null = null,
  holes: readonly { from: number; to: number }[] = [],
): Reading[][] {
  const segments: Reading[][] = [];
  let current: Reading[] = [];
  for (const [x, y] of [...points].sort((a, b) => a[0] - b[0])) {
    const last = current[current.length - 1];
    if (y === null || !Number.isFinite(y) || !Number.isFinite(x)) {
      if (last) segments.push(current);
      current = [];
      continue;
    }
    if (last && ((maxGap !== null && x - last[0] > maxGap) || holes.some((hole) => hole.from < x && hole.to > last[0]))) {
      segments.push(current);
      current = [];
    }
    current.push([x, y]);
  }
  if (current.length > 0) segments.push(current);
  return segments;
}

/** The readings of one unbroken run that must stay, with buckets `width` wide from `origin`. */
export function thinSegment(
  segment: readonly Reading[],
  origin: number,
  width: number,
  options: Pick<DecimateOptions, 'thresholds' | 'marks'> = {},
): Reading[] {
  if (segment.length <= 2 || !(width > 0)) return [...segment];
  const keep = new Set<number>([0, segment.length - 1]);

  let bucket = Number.NaN;
  let low = 0;
  let high = 0;
  const closeBucket = (last: number) => keep.add(low).add(high).add(last);
  segment.forEach(([x, y], i) => {
    const at = Math.floor((x - origin) / width);
    if (at !== bucket) {
      if (i > 0) closeBucket(i - 1);
      bucket = at;
      low = i;
      high = i;
      keep.add(i);
      return;
    }
    if (y < segment[low]![1]) low = i;
    if (y > segment[high]![1]) high = i;
  });
  closeBucket(segment.length - 1);

  const thresholds = options.thresholds ?? [];
  for (let i = 1; i < segment.length; i += 1) {
    const before = segment[i - 1]![1];
    const after = segment[i]![1];
    const crossed = thresholds.some((value) => (before < value) !== (after < value) || (before > value) !== (after > value));
    const switched = (before === 0) !== (after === 0);
    if (crossed || switched) keep.add(i - 1).add(i);
  }

  for (const mark of options.marks ?? []) {
    const next = segment.findIndex(([x]) => x >= mark);
    if (next === -1) continue;
    keep.add(next);
    if (next > 0) keep.add(next - 1);
  }
  return [...keep].sort((a, b) => a - b).map((i) => segment[i]!);
}

/**
 * The series with fewer points. A null stands at every hole in the result, so give it to a
 * chart with `maxGap: null`: the kept readings are further apart than the original ones.
 */
export function decimate(points: readonly ChartPoint[], options: DecimateOptions): ChartPoint[] {
  const segments = splitSegments(points, options.maxGap ?? null, options.holes ?? []);
  const total = segments.reduce((sum, segment) => sum + segment.length, 0);
  const first = segments[0]?.[0]?.[0] ?? 0;
  const lastSegment = segments[segments.length - 1];
  const span = (lastSegment?.[lastSegment.length - 1]?.[0] ?? first) - first;
  // Four readings at most stand for a bucket.
  const width = total > options.maxPoints ? span / Math.max(1, Math.floor(options.maxPoints / 4)) : 0;
  const result: ChartPoint[] = [];
  segments.forEach((segment, i) => {
    if (i > 0) {
      const before = segments[i - 1]!;
      result.push([(before[before.length - 1]![0] + segment[0]![0]) / 2, null]);
    }
    // One by one: a long run spread into the arguments would overflow the stack.
    for (const reading of thinSegment(segment, first, width, options)) result.push(reading);
  });
  return result;
}
