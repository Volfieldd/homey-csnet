/*
 * How much of a period a measure covers, in four words and no score: 'high' from 0.9 of
 * what was expected, 'partial' from 0.5, 'insufficient' above 0, 'unavailable' without a
 * single valid value. And which readings only repeat old values.
 */

import { STALE_CONTACT_MS } from '../health.js';
import type { Sample } from '../history/types.js';

export type CoverageRating = 'high' | 'partial' | 'insufficient' | 'unavailable';

export const HIGH_COVERAGE = 0.9;
export const PARTIAL_COVERAGE = 0.5;

export function coverageRating(valid: number, expected: number): CoverageRating {
  if (valid <= 0 || expected <= 0) return 'unavailable';
  const ratio = valid / expected;
  if (ratio >= HIGH_COVERAGE) return 'high';
  return ratio >= PARTIAL_COVERAGE ? 'partial' : 'insufficient';
}

/** Whether a reading's values are old ones. */
export function isStaleSample(sample: Sample): boolean {
  if (sample.dataQuality === 'carried_over' || sample.dataQuality === 'silent') return true;
  return sample.lastContact !== null && sample.time - sample.lastContact > STALE_CONTACT_MS;
}
