/*
 * What the unit was doing at each reading, worked out from the raw values (the journal's
 * own `phase` column calls an idle unit "heating" and is not used). Also the series the
 * other analyses walk: readings in time order, with what makes two of them continuous.
 */
import { compressorState, DEFAULT_MAX_GAP_MS } from '../cycles.js';
import { SILENT_AFTER_MS } from '../health.js';
import type { Phase, Sample } from '../history/types.js';
import { median, MINUTE_MS } from './statistics.js';

/** Heating, cooling or standby this soon after hot water or a defrost is a transition. */
export const TRANSITION_MS = 5 * MINUTE_MS;
/** A longer interval between readings is taken as this one (the longest poll). */
export const MAX_INTERVAL_MS = 10 * MINUTE_MS;

export const PHASES: readonly Phase[] = [
  'heating', 'cooling', 'dhw', 'dhw_boost', 'legionella', 'defrost', 'standby', 'transition', 'unknown', 'offline',
];

/** The phases in which the unit does not work for the house. */
export const HOT_WATER_PHASES: readonly Phase[] = ['dhw', 'dhw_boost', 'legionella'];

export interface Reading {
  time: number;
  sample: Sample;
  phase: Phase;
  /** null: unknown, contradictory signals, or stale values. */
  running: boolean | null;
}

export interface Series {
  readings: Reading[];
  /** Usual time between two readings. */
  intervalMs: number;
  /** Longer than this between two readings breaks the series. */
  maxGapMs: number;
  /** Events before this time are context only (the end of the previous day). */
  from: number;
}

export interface SeriesOptions {
  /** The end of the previous day, so that nothing is lost at midnight. */
  context?: readonly Sample[];
  intervalMs?: number;
  transitionMs?: number;
}

/** The values are not those of the moment of the reading. */
export function isOffline(sample: Sample): boolean {
  return sample.dataQuality === 'carried_over' || sample.dataQuality === 'silent'
    || (sample.lastContact !== null && sample.time - sample.lastContact > SILENT_AFTER_MS);
}

/** The compressor, with the protections of the cycle counts. */
export function runningOf(sample: Sample): boolean | null {
  return isOffline(sample) ? null : compressorState(sample.compressorRunning, sample.compressorHz);
}

/** The phase of one reading alone (without the transitions). */
export function basePhase(sample: Sample): Phase {
  if (isOffline(sample)) return 'offline';
  if (sample.defrost === true) return 'defrost';
  if (sample.antiLegionella === true) return 'legionella';
  if (sample.dhwBoost === true && sample.dhw?.status !== 'dhw_off') return 'dhw_boost';
  if (sample.dhw?.status === 'dhw_on' || sample.dhwHeater === true) return 'dhw';
  // a tank whose state is not known: the compressor may be working for it
  const { dhw } = sample;
  if (dhw && dhw.status === null && (dhw.temperature !== null || dhw.target !== null)) return 'unknown';
  const running = runningOf(sample);
  if (running === null) return 'unknown';
  if (!running) return 'standby';
  const statuses = [sample.c1?.status, sample.c2?.status];
  if (sample.cooling === true) return 'cooling';
  if (sample.cooling === false) return 'heating';
  if (sample.operatingMode === 'cool' || statuses.some((status) => status?.startsWith('cool_'))) return 'cooling';
  if (sample.operatingMode === 'heat' || statuses.some((status) => status?.startsWith('heat_'))) return 'heating';
  return 'unknown';
}

/** The phase of each reading, in the order given (time order). */
export function derivePhases(samples: readonly Sample[], transitionMs: number = TRANSITION_MS): Phase[] {
  let busyAt: number | null = null;
  return samples.map((sample) => {
    const phase = basePhase(sample);
    if (phase === 'defrost' || HOT_WATER_PHASES.includes(phase)) {
      busyAt = sample.time;
      return phase;
    }
    const settling = busyAt !== null && sample.time - busyAt <= transitionMs;
    return settling && (phase === 'heating' || phase === 'cooling' || phase === 'standby') ? 'transition' : phase;
  });
}

export function buildSeries(samples: readonly Sample[], options: SeriesOptions = {}): Series {
  const from = samples[0]?.time ?? 0;
  const context = (options.context ?? []).filter((sample) => sample.time < from);
  const ordered = [...context, ...samples]
    .sort((a, b) => a.time - b.time)
    // two rows of one instant are one reading
    .filter((sample, i, all) => i === 0 || sample.time > all[i - 1]!.time);
  const steps = ordered.slice(1).map((sample, i) => sample.time - ordered[i]!.time);
  const intervalMs = Math.min(MAX_INTERVAL_MS, options.intervalMs ?? median(steps) ?? MINUTE_MS);
  const phases = derivePhases(ordered, options.transitionMs);
  return {
    readings: ordered.map((sample, i) => ({
      time: sample.time, sample, phase: phases[i]!, running: runningOf(sample),
    })),
    intervalMs,
    maxGapMs: Math.max(DEFAULT_MAX_GAP_MS, intervalMs * 1.5 + 5_000),
    from,
  };
}

/** Whether two readings, in this order, belong to one unbroken series. */
export function continuous(series: Series, before: Reading, after: Reading): boolean {
  return before.phase !== 'offline' && after.phase !== 'offline' && after.time - before.time <= series.maxGapMs;
}

/** The time spent in each phase: the stretch between two readings goes to the first. */
export function phaseTimes(series: Series): Record<Phase, number> {
  const times = Object.fromEntries(PHASES.map((phase) => [phase, 0])) as Record<Phase, number>;
  series.readings.forEach((reading, i) => {
    const next = series.readings[i + 1];
    if (!next || next.time < series.from || next.time - reading.time > series.maxGapMs) return;
    times[reading.phase] += next.time - reading.time;
  });
  return times;
}
