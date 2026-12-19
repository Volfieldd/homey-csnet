import { boundTarget, type TargetRange } from './mapping.js';

/**
 * A temporary rise of a heating circuit's target, for example to store solar surplus
 * as heat in a floor. The device keeps what the boost really added (after rounding
 * to the step and the circuit's limits) and takes off exactly that at the end, so
 * the target never drifts when the start and end cards do not run in pairs.
 */
export interface BoostPlan {
  /** The target to send. */
  target: number;
  /** What the boost adds to the target without it (°C), to keep until it ends. */
  applied: number;
}

/** Avoids 0.30000000000000004 in what is kept. */
function tidy(value: number): number {
  return Math.round(value * 100) / 100;
}

/**
 * The target for a boost of `offset` °C. A boost already running is replaced, from
 * the target without it: two starts of +0.5 give +0.5, not +1.
 * Null when the current target is unknown or the offset is not a number.
 */
export function startBoost(current: number | null, running: number | null, offset: number, range: TargetRange): BoostPlan | null {
  if (current === null || !Number.isFinite(current) || !Number.isFinite(offset)) return null;
  const base = current - (running ?? 0);
  const target = boundTarget(base + offset, range);
  if (target === null) return null;
  return { target, applied: tidy(target - base) };
}

/**
 * The target once the boost is over: the current one less what the boost added, so
 * a change made during the boost (by hand, by the CSNet schedule) is kept.
 * Null when there is nothing to take off.
 */
export function endBoost(current: number | null, running: number | null, range: TargetRange): number | null {
  if (current === null || running === null || running === 0) return null;
  return boundTarget(current - running, range);
}
