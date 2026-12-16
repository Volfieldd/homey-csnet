/**
 * Following the unit's own anti-legionella cycle from one poll to the next, to tell
 * at the end how long it ran and how hot the tank got. The unit only says whether a
 * cycle is running: the rest is measured here, as precisely as the poll interval.
 */

/** A cycle in progress, kept in the device store so that it survives a restart. */
export interface LegionellaCycle {
  /** When the cycle was first seen running (ms). */
  startedAt: number;
  /** The unit's anti-legionella setting (°C). */
  target: number | null;
  /** Highest temperature of the coldest part of the tank seen so far (°C). */
  reached: number | null;
}

/** A cycle read back from the device store, or null when the value is not one. */
export function storedCycle(value: unknown): LegionellaCycle | null {
  if (typeof value !== 'object' || value === null) return null;
  const { startedAt, target, reached } = value as Record<string, unknown>;
  const numberOrNull = (item: unknown) => (typeof item === 'number' && Number.isFinite(item) ? item : null);
  const start = numberOrNull(startedAt);
  return start === null ? null : { startedAt: start, target: numberOrNull(target), reached: numberOrNull(reached) };
}

/** What a finished cycle did. */
export interface LegionellaReport {
  minutes: number;
  temperature: number | null;
  target: number | null;
  /** Whether the whole tank reached the setting; null when either is unknown. */
  reached: boolean | null;
}

/** The coldest of the tank temperatures that are reported: that is the part a cycle must heat. */
export function coldestTemperature(...temperatures: (number | null | undefined)[]): number | null {
  const known = temperatures.filter((value): value is number => typeof value === 'number' && Number.isFinite(value));
  return known.length ? Math.min(...known) : null;
}

/**
 * Take one poll into account. While the cycle runs the cycle is returned, updated;
 * when it has just ended the cycle is null and the report says what it did.
 */
export function followCycle(
  cycle: LegionellaCycle | null,
  running: boolean,
  now: number,
  temperature: number | null,
  target: number | null,
): { cycle: LegionellaCycle | null; report?: LegionellaReport } {
  if (running) {
    const next: LegionellaCycle = cycle ? { ...cycle } : { startedAt: now, target, reached: null };
    if (target !== null) next.target = target;
    if (temperature !== null) next.reached = next.reached === null ? temperature : Math.max(next.reached, temperature);
    return { cycle: next };
  }
  if (!cycle) return { cycle: null };
  const report: LegionellaReport = {
    minutes: Math.max(0, Math.round((now - cycle.startedAt) / 60_000)),
    temperature: cycle.reached,
    target: cycle.target,
    reached: cycle.reached !== null && cycle.target !== null ? cycle.reached >= cycle.target : null,
  };
  return { cycle: null, report };
}
