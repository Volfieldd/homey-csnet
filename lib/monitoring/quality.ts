/*
 * How much of a period the data actually covers, metric by metric: what was expected,
 * what came, what is usable, and where the holes are. No score: figures and four words.
 *
 * The period is cut in slots of one reading interval.
 *   expected  = slots in the period
 *   received  = slots with a reading of the unit, usable or not
 *   valid     = slots with a fresh value of the metric
 *   stale     = slots whose only values are old (carried over, or the unit silent)
 *   ratio     = valid / expected
 *   rating    = 'high' from 0.9, 'partial' from 0.5, 'insufficient' above 0,
 *               'unavailable' without a single valid value
 *   gaps      = stretches without a valid value longer than 1.5 intervals + 5 s
 *
 * Extra readings within a slot count once. Everything here is pure.
 */

import { STALE_CONTACT_MS } from '../health.js';
import {
  QUARTER_MS, type QuarterBucket, type QuarterMetric, type Sample,
} from '../history/types.js';

export type CoverageRating = 'high' | 'partial' | 'insufficient' | 'unavailable';

export const HIGH_COVERAGE = 0.9;
export const PARTIAL_COVERAGE = 0.5;

export interface Coverage {
  expected: number;
  received: number;
  valid: number;
  stale: number;
  ratio: number;
  rating: CoverageRating;
  gaps: { from: number; to: number }[];
  gapMs: number;
  longestGapMs: number;
}

export function coverageRating(valid: number, expected: number): CoverageRating {
  if (valid <= 0 || expected <= 0) return 'unavailable';
  const ratio = valid / expected;
  if (ratio >= HIGH_COVERAGE) return 'high';
  return ratio >= PARTIAL_COVERAGE ? 'partial' : 'insufficient';
}

/** One reading as seen for one metric. */
export interface CoveragePoint {
  time: number;
  hasValue: boolean;
  stale: boolean;
}

function summarise(
  points: readonly CoveragePoint[],
  from: number,
  to: number,
  interval: number,
  gapAfter: number,
): Coverage {
  const expected = to > from && interval > 0 ? Math.floor((to - from) / interval) : 0;
  const received = new Set<number>();
  const valid = new Set<number>();
  const old = new Set<number>();
  const times: number[] = [];
  for (const point of points) {
    if (point.time < from || point.time >= to || expected === 0) continue;
    const slot = Math.min(expected - 1, Math.floor((point.time - from) / interval));
    received.add(slot);
    if (!point.hasValue) continue;
    if (point.stale) {
      old.add(slot);
    } else {
      valid.add(slot);
      times.push(point.time);
    }
  }
  times.sort((a, b) => a - b);
  const gaps: Coverage['gaps'] = [];
  // each reading stands for one interval
  const edges = [from - interval, ...times, to];
  for (let index = 1; index < edges.length && expected > 0; index += 1) {
    if (edges[index]! - edges[index - 1]! > gapAfter) gaps.push({ from: Math.max(from, edges[index - 1]! + interval), to: edges[index]! });
  }
  const lengths = gaps.map((gap) => gap.to - gap.from);
  return {
    expected,
    received: received.size,
    valid: valid.size,
    stale: [...old].filter((slot) => !valid.has(slot)).length,
    ratio: expected ? Math.round((valid.size / expected) * 1000) / 1000 : 0,
    rating: coverageRating(valid.size, expected),
    gaps,
    gapMs: lengths.reduce((sum, length) => sum + length, 0),
    longestGapMs: Math.max(0, ...lengths),
  };
}

/** Whether a reading's values are old ones. */
export function isStaleSample(sample: Sample): boolean {
  if (sample.dataQuality === 'carried_over' || sample.dataQuality === 'silent') return true;
  return sample.lastContact !== null && sample.time - sample.lastContact > STALE_CONTACT_MS;
}

/** The coverage of one metric over [from, to), for readings expected every `intervalMs`. */
export function metricCoverage(
  samples: readonly Sample[],
  metric: keyof Sample,
  from: number,
  to: number,
  intervalMs: number,
): Coverage {
  const points = samples.map((sample) => ({ time: sample.time, hasValue: sample[metric] !== null, stale: isStaleSample(sample) }));
  return summarise(points, from, to, intervalMs, intervalMs * 1.5 + 5_000);
}

/**
 * The same from the 15 minute summaries, for long periods: a quarter counts when it has
 * the metric. Coarser: it does not say how many readings of the quarter had it.
 */
export function bucketCoverage(buckets: readonly QuarterBucket[], metric: QuarterMetric, from: number, to: number): Coverage {
  const points = buckets.map((bucket) => ({ time: bucket.time, hasValue: Boolean(bucket.metrics[metric]), stale: false }));
  return summarise(points, from, to, QUARTER_MS, QUARTER_MS);
}
