/*
 * Defrosts: how long, how often for the time the compressor runs, at which outdoor
 * temperature, and how long the water takes to get back. Long and close defrosts are
 * observations of this application, not limits of the manufacturer.
 */
import type { Sample } from '../history/types.js';
import { continuous, type Series } from './phases.js';
import {
  addCounts, classLabels, classOf, HOUR_MS, hoursOf, median, MINUTE_MS, OUTDOOR_EDGES, ratio, round, summaryOf, type Summary,
} from './statistics.js';

export const LONG_DEFROST_MINUTES = 15;
/** More starts than this within the window are reported. */
export const FREQUENT_DEFROSTS = 4;
export const FREQUENT_WINDOW_MS = 2 * HOUR_MS;
/** The water has recovered when it is back within this of where it was (K). */
export const RECOVERY_MARGIN = 1;
export const RECOVERY_WINDOW_MS = HOUR_MS;

export interface DefrostEpisode {
  start: number;
  end: number;
  minutes: number;
  /** The start was seen (not already defrosting after a hole). */
  startSeen: boolean;
  /** Start and end both seen: the length is exact to one reading. */
  complete: boolean;
  outdoor: number | null;
  /** Minutes from the end until the water is back; null when not seen. */
  recoveryMinutes: number | null;
  recoverySource: 'exchanger_out' | 'water_out' | null;
}

export interface DefrostAggregate {
  episodes: DefrostEpisode[];
  runningMs: number;
  runningByOutdoor: Record<string, number>;
  /** Times when more than FREQUENT_DEFROSTS started within the window. */
  bursts: { start: number; end: number; count: number }[];
}

function recovery(series: Series, before: Sample, endIndex: number): Pick<DefrostEpisode, 'recoveryMinutes' | 'recoverySource'> {
  const key = before.exchangerOut === null ? 'waterOut' : 'exchangerOut';
  const level = before[key];
  const none = { recoveryMinutes: null, recoverySource: null };
  if (level === null) return none;
  const source = key === 'waterOut' ? 'water_out' as const : 'exchanger_out' as const;
  const { readings } = series;
  const ended = readings[endIndex]!.time;
  for (let i = endIndex; i < readings.length && readings[i]!.time - ended <= RECOVERY_WINDOW_MS; i += 1) {
    const reading = readings[i]!;
    if ((i > endIndex && !continuous(series, readings[i - 1]!, reading)) || reading.phase === 'defrost') return none;
    const value = reading.sample[key];
    if (value !== null && value >= level - RECOVERY_MARGIN) {
      return { recoveryMinutes: round((reading.time - ended) / MINUTE_MS, 1), recoverySource: source };
    }
  }
  return none;
}

export function analyseDefrost(series: Series): DefrostAggregate {
  const { readings, from } = series;
  const aggregate: DefrostAggregate = {
    episodes: [], runningMs: 0, runningByOutdoor: {}, bursts: [],
  };
  let open: number | null = null;
  let seen = false;
  const starts: number[] = [];
  const close = (endIndex: number, ended: boolean) => {
    const start = readings[open!]!;
    const end = readings[endIndex]!;
    // a finished defrost belongs to the day it ends in, a cut one to the day it starts in
    if ((ended ? end.time : start.time) >= from) {
      aggregate.episodes.push({
        start: start.time,
        end: end.time,
        minutes: round((end.time - start.time) / MINUTE_MS, 1),
        startSeen: seen,
        complete: seen && ended,
        outdoor: start.sample.outdoor,
        ...(seen && ended ? recovery(series, readings[open! - 1]!.sample, endIndex) : { recoveryMinutes: null, recoverySource: null }),
      });
    }
    open = null;
  };

  readings.forEach((current, i) => {
    const previous = readings[i - 1];
    const linked = previous !== undefined && continuous(series, previous, current);
    if (linked && current.time >= from && previous.running) {
      const ms = current.time - previous.time;
      aggregate.runningMs += ms;
      const label = classOf(previous.sample.outdoor, OUTDOOR_EDGES);
      aggregate.runningByOutdoor[label] = (aggregate.runningByOutdoor[label] ?? 0) + ms;
    }
    if (open !== null && !linked) close(i - 1, false);
    if (current.phase === 'defrost') {
      if (open !== null) return;
      open = i;
      seen = linked && previous.sample.defrost === false;
      if (!seen) return;
      starts.push(current.time);
      const recent = starts.filter((at) => current.time - at <= FREQUENT_WINDOW_MS);
      if (recent.length <= FREQUENT_DEFROSTS || current.time < from) return;
      const burst = aggregate.bursts[aggregate.bursts.length - 1];
      if (burst && recent[0]! <= burst.end) {
        burst.count += 1;
        burst.end = current.time;
      } else aggregate.bursts.push({ start: recent[0]!, end: current.time, count: recent.length });
    } else if (open !== null) close(i, current.sample.defrost === false);
  });
  if (open !== null) close(readings.length - 1, false);
  return aggregate;
}

export function mergeDefrost(a: DefrostAggregate, b: DefrostAggregate): DefrostAggregate {
  return {
    episodes: a.episodes.concat(b.episodes),
    runningMs: a.runningMs + b.runningMs,
    runningByOutdoor: addCounts({ ...a.runningByOutdoor }, b.runningByOutdoor),
    bursts: a.bursts.concat(b.bursts),
  };
}

export interface DefrostSummary {
  /** Defrosts seen to start. */
  episodes: number;
  /** Compressor running hours, the denominator. */
  runningHours: number;
  perRunningHour: number | null;
  minutes: Summary;
  recoveryMinutes: Summary;
  longObservations: DefrostEpisode[];
  frequentObservations: DefrostAggregate['bursts'];
  byOutdoor: { label: string; episodes: number; runningHours: number; perRunningHour: number | null; medianMinutes: number | null }[];
}

export function summariseDefrost(aggregate: DefrostAggregate): DefrostSummary {
  const started = aggregate.episodes.filter((episode) => episode.startSeen);
  return {
    episodes: started.length,
    runningHours: hoursOf(aggregate.runningMs),
    perRunningHour: ratio(started.length, aggregate.runningMs / HOUR_MS, 2),
    minutes: summaryOf(aggregate.episodes.filter((e) => e.complete).map((e) => e.minutes)),
    recoveryMinutes: summaryOf(aggregate.episodes.flatMap((e) => (e.recoveryMinutes === null ? [] : [e.recoveryMinutes]))),
    // seen lasting this long, whether or not both ends were
    longObservations: aggregate.episodes.filter((e) => e.minutes > LONG_DEFROST_MINUTES),
    frequentObservations: aggregate.bursts,
    byOutdoor: classLabels(OUTDOOR_EDGES).flatMap((label) => {
      const ms = aggregate.runningByOutdoor[label] ?? 0;
      const own = started.filter((e) => classOf(e.outdoor, OUTDOOR_EDGES) === label);
      if (ms === 0 && own.length === 0) return [];
      const middle = median(own.filter((e) => e.complete).map((e) => e.minutes));
      return [{
        label, episodes: own.length, runningHours: hoursOf(ms), perRunningHour: ratio(own.length, ms / HOUR_MS, 2), medianMinutes: middle,
      }];
    }),
  };
}
