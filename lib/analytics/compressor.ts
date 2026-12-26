/*
 * The compressor's runs and stops. As in lib/cycles.ts, a start or a stop exists only
 * between two readings of one unbroken series: a compressor found running after a hole
 * has not been seen to start, and its run is not measured.
 *
 * The causes given to the stops are hypotheses drawn from what happened around them,
 * never proofs: CSNet gives no stop code.
 */
import type { Sample } from '../history/types.js';
import {
  continuous, HOT_WATER_PHASES, type Reading, type Series,
} from './phases.js';
import {
  addCounts, addValue, classLabels, classOf, emptyHistogram, histogramSummary, HOUR_MS, hoursOf, mean, median, mergeHistograms,
  MINUTE_MS, OUTDOOR_EDGES, PUMP_EDGES, ratio, round, summaryOf, TARGET_EDGES, type Histogram, type Summary,
} from './statistics.js';

/** Which readings count. */
export type Scope = 'heating' | 'all';

/** Heating analysis: space heating and the pauses between, nothing else. */
export const IN_SCOPE: Readonly<Record<Scope, (reading: Reading) => boolean>> = {
  heating: (r) => r.running !== null && (r.phase === 'heating' || (r.phase === 'standby' && r.sample.cooling !== true)),
  all: (r) => r.running !== null && r.phase !== 'offline',
};

/**
 * A pause counts as heating time only with a heating circuit on: with every circuit off
 * (summer, hot water only) nothing asks the compressor to start. Circuits not known: it
 * counts.
 */
function heatingAsked(sample: Sample): boolean {
  const statuses = [sample.c1?.status, sample.c2?.status].filter((status): status is string => typeof status === 'string');
  return statuses.length === 0 || statuses.some((status) => status !== 'off' && !status.startsWith('cool_'));
}

/** Whether the stretch starting at this reading is time the compressor could have started in. */
const observable = (scope: Scope, reading: Reading) => (
  scope === 'all' || reading.running === true || heatingAsked(reading.sample));

/** Bin of the frequency histogram (Hz). */
export const HZ_BIN = 1;

export const CLASS_KINDS = ['outdoor', 'waterTarget', 'pumpSpeed'] as const;
export type ClassKind = typeof CLASS_KINDS[number];
const EDGES: Readonly<Record<ClassKind, readonly number[]>> = { outdoor: OUTDOOR_EDGES, waterTarget: TARGET_EDGES, pumpSpeed: PUMP_EDGES };
const VALUE: Readonly<Record<ClassKind, (sample: Sample) => number | null>> = {
  outdoor: (s) => s.outdoor, waterTarget: (s) => s.waterTarget, pumpSpeed: (s) => s.pumpSpeed,
};

/** A run seen from its start to its stop. */
export interface Run {
  start: number;
  minutes: number;
  outdoor: number | null;
  waterTarget: number | null;
  pumpSpeed: number | null;
}

export interface ClassTime {
  observableMs: number;
  runningMs: number;
  starts: number;
}

export interface RunAggregate {
  observableMs: number;
  runningMs: number;
  starts: number;
  /** Runs cut short by another phase or a hole. */
  interrupted: number;
  runs: Run[];
  /** Lengths (minutes) of the stops seen from stop to start. */
  stops: number[];
  /** Frequency of the readings with the compressor running. */
  hz: Histogram;
  classes: Record<ClassKind, Record<string, ClassTime>>;
}

/** Where a run ended: the reading that shows it. */
export interface RunEnd {
  index: number;
  /** 'stop': seen stopping; 'interrupted': still running when another phase took over. */
  kind: 'stop' | 'interrupted';
  /** Index of the run's first reading, or null when its start was not seen. */
  startIndex: number | null;
}

export function emptyRunAggregate(): RunAggregate {
  return {
    observableMs: 0,
    runningMs: 0,
    starts: 0,
    interrupted: 0,
    runs: [],
    stops: [],
    hz: emptyHistogram(HZ_BIN),
    classes: { outdoor: {}, waterTarget: {}, pumpSpeed: {} },
  };
}

function classTime(aggregate: RunAggregate, sample: Sample, add: Partial<ClassTime>): void {
  for (const kind of CLASS_KINDS) {
    const label = classOf(VALUE[kind](sample), EDGES[kind]);
    const entry = aggregate.classes[kind][label] ?? { observableMs: 0, runningMs: 0, starts: 0 };
    entry.observableMs += add.observableMs ?? 0;
    entry.runningMs += add.runningMs ?? 0;
    entry.starts += add.starts ?? 0;
    aggregate.classes[kind][label] = entry;
  }
}

const known = (values: (number | null)[]) => values.filter((value): value is number => value !== null);
const rounded = (value: number | null) => (value === null ? null : round(value, 1));

function runOf(readings: readonly Reading[], start: number, end: number): Run {
  const own = readings.slice(start, end).map((reading) => reading.sample);
  return {
    start: readings[start]!.time,
    minutes: round((readings[end]!.time - readings[start]!.time) / MINUTE_MS, 1),
    outdoor: rounded(mean(known(own.map((s) => s.outdoor)))),
    waterTarget: rounded(mean(known(own.map((s) => s.waterTarget)))),
    pumpSpeed: rounded(median(known(own.map((s) => s.pumpSpeed)))),
  };
}

export function analyseRuns(series: Series, scope: Scope): { aggregate: RunAggregate; ends: RunEnd[] } {
  const { readings, from } = series;
  const inScope = IN_SCOPE[scope];
  const aggregate = emptyRunAggregate();
  const ends: RunEnd[] = [];
  let runStart: number | null = null;
  let stopAt: number | null = null;

  readings.forEach((current, i) => {
    const counted = current.time >= from;
    if (counted && inScope(current) && current.running && current.sample.compressorHz !== null && current.sample.compressorHz > 0) {
      addValue(aggregate.hz, current.sample.compressorHz);
    }
    const previous = readings[i - 1];
    if (!previous) return;
    const linked = continuous(series, previous, current);
    if (!linked || !inScope(previous) || !inScope(current)) {
      if (inScope(previous) && previous.running && counted) {
        aggregate.interrupted += 1;
        if (linked && current.phase !== 'unknown') ends.push({ index: i, kind: 'interrupted', startIndex: runStart });
      }
      runStart = null;
      stopAt = null;
      return;
    }
    const stretch = current.time - previous.time;
    if (counted && observable(scope, previous)) {
      const runningMs = previous.running ? stretch : 0;
      aggregate.observableMs += stretch;
      aggregate.runningMs += runningMs;
      classTime(aggregate, previous.sample, { observableMs: stretch, runningMs });
    }
    if (!previous.running && current.running) {
      runStart = i;
      if (counted) {
        aggregate.starts += 1;
        classTime(aggregate, current.sample, { starts: 1 });
        if (stopAt !== null) aggregate.stops.push(round((current.time - stopAt) / MINUTE_MS, 1));
      }
      stopAt = null;
    } else if (previous.running && !current.running) {
      stopAt = current.time;
      if (counted) {
        ends.push({ index: i, kind: 'stop', startIndex: runStart });
        if (runStart !== null) aggregate.runs.push(runOf(readings, runStart, i));
      }
      runStart = null;
    }
  });
  return { aggregate, ends };
}

export function mergeRuns(a: RunAggregate, b: RunAggregate): RunAggregate {
  const classes = { outdoor: {}, waterTarget: {}, pumpSpeed: {} } as RunAggregate['classes'];
  for (const kind of CLASS_KINDS) {
    for (const source of [a, b]) {
      for (const [label, time] of Object.entries(source.classes[kind])) {
        classes[kind][label] = addCounts({ ...(classes[kind][label] ?? {}) }, { ...time }) as unknown as ClassTime;
      }
    }
  }
  return {
    observableMs: a.observableMs + b.observableMs,
    runningMs: a.runningMs + b.runningMs,
    starts: a.starts + b.starts,
    interrupted: a.interrupted + b.interrupted,
    runs: a.runs.concat(b.runs),
    stops: a.stops.concat(b.stops),
    hz: mergeHistograms(a.hz, b.hz),
    classes,
  };
}

/** Upper bounds (minutes) of the run length histogram; a bound belongs to the class above. */
export const RUN_BINS = ['<5', '5-10', '10-15', '15-30', '30-60', '>=60'] as const;
const RUN_BOUNDS = [5, 10, 15, 30, 60];

export interface ClassRow {
  label: string;
  observableHours: number;
  runningHours: number;
  starts: number;
  startsPerObservableHour: number | null;
  completeRuns: number;
  medianRunMinutes: number | null;
  /** Complete runs shorter than 10 minutes. */
  shortRuns: number;
}

export interface RunSummary {
  /** The denominators of the rates. */
  observableHours: number;
  runningHours: number;
  starts: number;
  completeRuns: number;
  interruptedRuns: number;
  startsPerObservableHour: number | null;
  startsPerRunningHour: number | null;
  /** Running time / observable time, 0..1. */
  duty: number | null;
  runMinutes: Summary;
  stopMinutes: Summary;
  hz: Summary;
  /** Share 0..1 of the complete runs shorter than this many minutes. */
  shortShare: { under5: number | null; under10: number | null; under15: number | null };
  /** And how many they are: a share rounded to a thousandth cannot give the count back. */
  shortCount: { under5: number; under10: number; under15: number };
  runHistogram: Record<typeof RUN_BINS[number], number>;
  byClass: Record<ClassKind, ClassRow[]>;
}

export function summariseRuns(aggregate: RunAggregate): RunSummary {
  const minutes = aggregate.runs.map((run) => run.minutes);
  const count = (limit: number) => minutes.filter((value) => value < limit).length;
  const share = (limit: number) => ratio(count(limit), minutes.length);
  const runHistogram = Object.fromEntries(RUN_BINS.map((bin) => [bin, 0])) as RunSummary['runHistogram'];
  for (const value of minutes) {
    const above = RUN_BOUNDS.findIndex((bound) => value < bound);
    runHistogram[RUN_BINS[above === -1 ? RUN_BOUNDS.length : above]!] += 1;
  }
  const byClass = Object.fromEntries(CLASS_KINDS.map((kind) => [kind, classLabels(EDGES[kind]).flatMap((label): ClassRow[] => {
    const time = aggregate.classes[kind][label];
    if (!time) return [];
    const runs = aggregate.runs.filter((run) => classOf(run[kind], EDGES[kind]) === label);
    const middle = median(runs.map((run) => run.minutes));
    return [{
      label,
      observableHours: hoursOf(time.observableMs),
      runningHours: hoursOf(time.runningMs),
      starts: time.starts,
      startsPerObservableHour: ratio(time.starts, time.observableMs / HOUR_MS, 2),
      completeRuns: runs.length,
      medianRunMinutes: middle === null ? null : round(middle, 1),
      shortRuns: runs.filter((run) => run.minutes < 10).length,
    }];
  })])) as RunSummary['byClass'];
  return {
    observableHours: hoursOf(aggregate.observableMs),
    runningHours: hoursOf(aggregate.runningMs),
    starts: aggregate.starts,
    completeRuns: aggregate.runs.length,
    interruptedRuns: aggregate.interrupted,
    startsPerObservableHour: ratio(aggregate.starts, aggregate.observableMs / HOUR_MS, 2),
    startsPerRunningHour: ratio(aggregate.starts, aggregate.runningMs / HOUR_MS, 2),
    duty: ratio(aggregate.runningMs, aggregate.observableMs),
    runMinutes: summaryOf(minutes),
    stopMinutes: summaryOf(aggregate.stops),
    hz: histogramSummary(aggregate.hz),
    shortShare: { under5: share(5), under10: share(10), under15: share(15) },
    shortCount: { under5: count(5), under10: count(10), under15: count(15) },
    runHistogram,
    byClass,
  };
}

/* Short cycling, over whole clock hours. */

export interface ShortCyclingConfig {
  startsPerHour: number;
  /** Observable minutes an hour needs to be judged. */
  observableMinutes: number;
  medianRunMinutes: number;
  /** Complete runs needed in the two hours. */
  runs: number;
  /** Runs under this are reported apart. */
  veryShortMinutes: number;
}

export const SHORT_CYCLING: ShortCyclingConfig = {
  startsPerHour: 4, observableMinutes: 50, medianRunMinutes: 10, runs: 6, veryShortMinutes: 5,
};

export interface ShortCyclingHour {
  at: number;
  starts: number;
  /** Lengths (minutes) of the complete runs started in it. */
  runs: number[];
}

export interface ShortCyclingEpisode {
  start: number;
  end: number;
  starts: number;
  completeRuns: number;
  medianRunMinutes: number;
  veryShortRuns: number;
  /** Its clock hours, so that two days seeing one stretch count each hour once. */
  hours?: ShortCyclingHour[];
}

function episodeOf(hours: ShortCyclingHour[], veryShortMinutes: number): ShortCyclingEpisode {
  const runs = hours.flatMap((hour) => hour.runs);
  return {
    start: hours[0]!.at,
    end: hours[hours.length - 1]!.at + HOUR_MS,
    starts: hours.reduce((sum, hour) => sum + hour.starts, 0),
    completeRuns: runs.length,
    medianRunMinutes: round(median(runs)!, 1),
    veryShortRuns: runs.filter((minutes) => minutes < veryShortMinutes).length,
    hours,
  };
}

/**
 * Join the episodes that overlap or touch: a stretch over midnight is seen by both days,
 * each with the hours before as context.
 */
export function uniteShortCycling(
  episodes: readonly ShortCyclingEpisode[],
  veryShortMinutes = SHORT_CYCLING.veryShortMinutes,
): ShortCyclingEpisode[] {
  const result: ShortCyclingEpisode[] = [];
  for (const episode of [...episodes].sort((a, b) => a.start - b.start)) {
    const last = result[result.length - 1];
    if (!last || !last.hours || !episode.hours || episode.start > last.end) {
      result.push(episode);
      continue;
    }
    const hours = new Map(last.hours.map((hour) => [hour.at, hour]));
    for (const hour of episode.hours) {
      const seen = hours.get(hour.at);
      // the day that saw the hour whole: a run over midnight is only complete on the later one
      hours.set(hour.at, seen ? {
        at: hour.at,
        starts: Math.max(seen.starts, hour.starts),
        runs: hour.runs.length > seen.runs.length ? hour.runs : seen.runs,
      } : hour);
    }
    result[result.length - 1] = episodeOf([...hours.values()].sort((a, b) => a.at - b.at), veryShortMinutes);
  }
  return result;
}

export function detectShortCycling(series: Series, config: ShortCyclingConfig = SHORT_CYCLING): ShortCyclingEpisode[] {
  const { readings, from } = series;
  const inScope = IN_SCOPE.heating;
  const hours = new Map<number, { observableMs: number; starts: number; runs: number[] }>();
  const hour = (time: number) => {
    const key = Math.floor(time / HOUR_MS);
    const entry = hours.get(key) ?? { observableMs: 0, starts: 0, runs: [] };
    hours.set(key, entry);
    return entry;
  };
  // the context counts here: an episode may begin before midnight
  const { aggregate } = analyseRuns({ ...series, from: 0 }, 'heating');
  readings.forEach((current, i) => {
    const previous = readings[i - 1];
    if (!previous || !continuous(series, previous, current) || !inScope(previous) || !inScope(current)) return;
    if (observable('heating', previous)) hour(previous.time).observableMs += current.time - previous.time;
    if (!previous.running && current.running) hour(current.time).starts += 1;
  });
  for (const run of aggregate.runs) hour(run.start).runs.push(run.minutes);

  const busy = (key: number) => {
    const entry = hours.get(key);
    return entry !== undefined && entry.starts >= config.startsPerHour && entry.observableMs >= config.observableMinutes * MINUTE_MS;
  };
  const windows: number[][] = [];
  for (const key of [...hours.keys()].sort((a, b) => a - b)) {
    if (key < Math.floor(from / HOUR_MS) || !busy(key) || !busy(key - 1)) continue;
    const runs = [...hours.get(key - 1)!.runs, ...hours.get(key)!.runs];
    if (runs.length < config.runs || median(runs)! > config.medianRunMinutes) continue;
    const last = windows[windows.length - 1];
    if (last && last[last.length - 1]! >= key - 1) last.push(...[key - 1, key].filter((at) => !last.includes(at)));
    else windows.push([key - 1, key]);
  }
  return windows.map((keys) => episodeOf(
    keys.map((key) => ({ at: key * HOUR_MS, starts: hours.get(key)!.starts, runs: hours.get(key)!.runs })),
    config.veryShortMinutes,
  ));
}

/* Why a run ended. */

export const STOP_CAUSES = [
  'native_alarm', 'defrost', 'dhw_transition', 'user_action', 'min_power_above_demand', 'water_target_reached',
  'room_demand_satisfied', 'insufficient_flow_possible', 'undetermined',
] as const;
export type StopCause = typeof STOP_CAUSES[number];
export type StopConfidence = 'high' | 'medium' | 'low';

export interface Fact {
  /** 'analytics.fact.*' */
  key: string;
  values: Record<string, number | string>;
}

export interface StopEvent {
  time: number;
  kind: RunEnd['kind'];
  cause: StopCause;
  confidence: StopConfidence;
  facts: Fact[];
  /** 'analytics.stop_cause.<cause>.hypothesis' */
  hypothesis: string;
  /** 'analytics.missing.*': what would be needed to say more. */
  missing: string[];
}

export interface StopConfig {
  /** L/min under which the flow is low for this model; without it only a fall counts. */
  flowMinLpm?: number | null;
}

export const STOP_WINDOW_MS = 15 * MINUTE_MS;
/** The frequency must have varied this much for its lowest value to mean something. */
export const MODULATION_HZ = 10;
const NEAR_BEFORE_MS = 2 * MINUTE_MS;
const NEAR_AFTER_MS = 5 * MINUTE_MS;

/** The unbroken readings on each side of the end of a run. */
function around(series: Series, index: number): { before: Reading[]; after: Reading[] } {
  const { readings } = series;
  const { time } = readings[index]!;
  const before: Reading[] = [];
  for (let i = index - 1; i >= 0 && time - readings[i]!.time <= STOP_WINDOW_MS; i -= 1) {
    if (!continuous(series, readings[i]!, readings[i + 1]!)) break;
    before.unshift(readings[i]!);
  }
  const after: Reading[] = [readings[index]!];
  for (let i = index + 1; i < readings.length && readings[i]!.time - time <= STOP_WINDOW_MS; i += 1) {
    if (!continuous(series, readings[i - 1]!, readings[i]!)) break;
    after.push(readings[i]!);
  }
  return { before, after };
}

export function classifyStop(series: Series, end: RunEnd, floorHz: number | null, config: StopConfig = {}): StopEvent {
  const { time } = series.readings[end.index]!;
  const { before, after } = around(series, end.index);
  const last = before[before.length - 1]!.sample;
  const soon = after.filter((r) => r.time - time <= NEAR_AFTER_MS);
  const near = [...before.filter((r) => time - r.time <= NEAR_BEFORE_MS), ...soon];
  const facts: Fact[] = [];
  const missing = ['analytics.missing.stop_code'];
  const event = (cause: StopCause, confidence: StopConfidence): StopEvent => ({
    time, kind: end.kind, cause, confidence, facts, hypothesis: `analytics.stop_cause.${cause}.hypothesis`, missing,
  });
  const fact = (name: string, values: Fact['values'] = {}) => facts.push({ key: `analytics.fact.${name}`, values });

  // only an alarm that appears: one already there explains nothing
  const first = before[0]!.sample.alarmCode;
  const alarm = [...before.filter((r) => time - r.time <= NEAR_AFTER_MS), ...soon]
    .map((r) => r.sample.alarmCode)
    .find((code) => code !== null && code > 0 && first !== null && code !== first);
  if (alarm) {
    fact('alarm_appeared', { code: alarm });
    return event('native_alarm', 'medium');
  }
  if (near.some((r) => r.phase === 'defrost')) {
    fact('defrost_at_stop');
    return event('defrost', 'high');
  }
  if (near.some((r) => HOT_WATER_PHASES.includes(r.phase))) {
    fact('hot_water_at_stop');
    return event('dhw_transition', 'high');
  }

  const now = after.map((r) => r.sample);
  const next = soon.map((r) => r.sample);
  const circuits = ['c1', 'c2'] as const;
  const changedMode = next.find((s) => (s.operatingMode !== null && last.operatingMode !== null && s.operatingMode !== last.operatingMode)
    || (s.cooling !== null && last.cooling !== null && s.cooling !== last.cooling));
  const turnedOff = circuits.find((c) => last[c]?.status && last[c]!.status !== 'off' && next.some((s) => s[c]?.status === 'off'));
  const lowered = circuits.find((c) => {
    const target = last[c]?.target;
    return target !== null && target !== undefined && next.some((s) => (s[c]?.target ?? target) <= target - 0.5);
  });
  if (changedMode || turnedOff || lowered) {
    if (changedMode) fact('mode_changed');
    if (turnedOff) fact('circuit_turned_off', { circuit: turnedOff });
    if (lowered) fact('target_lowered', { circuit: lowered });
    missing.push('analytics.missing.who_changed');
    return event('user_action', changedMode || turnedOff ? 'medium' : 'low');
  }

  const recent = before.filter((r) => time - r.time <= NEAR_AFTER_MS).map((r) => r.sample);
  // at the stop itself the water is still that of the run
  const overs = known([...recent, ...now.slice(0, 1)].map((s) => (
    s.waterOut === null || s.waterTarget === null ? null : s.waterOut - s.waterTarget)));
  const over = overs.length === 0 ? null : round(Math.max(...overs), 1);
  if (over === null) missing.push('analytics.missing.water_outlet');
  if (over !== null && over >= 0) {
    fact('water_over_target', { delta: over });
    const hz = last.compressorHz;
    if (floorHz !== null && hz !== null && hz <= floorHz + 3 && over >= 1) {
      fact('frequency_at_floor', { hz, min: floorHz });
      missing.push('analytics.missing.min_frequency');
      return event('min_power_above_demand', 'low');
    }
    return event('water_target_reached', over >= 1 ? 'medium' : 'low');
  }

  const demandOff = circuits.find((c) => last[c]?.status !== 'heat_demand_off' && now.some((s) => s[c]?.status === 'heat_demand_off'));
  const reached = circuits.find((c) => {
    const circuit = now[0]?.[c];
    return circuit !== null && circuit !== undefined && circuit.status !== 'off'
      && circuit.temperature !== null && circuit.target !== null && circuit.temperature >= circuit.target;
  });
  if (demandOff || reached) {
    if (demandOff) fact('demand_off', { circuit: demandOff });
    if (reached) fact('room_at_target', { circuit: reached });
    return event('room_demand_satisfied', demandOff ? 'medium' : 'low');
  }
  if (!now.some((s) => circuits.some((c) => s[c] && s[c]!.temperature !== null))) missing.push('analytics.missing.room_temperature');

  const pumped = before.map((r) => r.sample).filter((s) => s.pumpRunning !== false && s.flow !== null);
  const usual = median(pumped.map((s) => s.flow!));
  const final = median(pumped.filter((s) => time - s.time <= 3 * MINUTE_MS).map((s) => s.flow!));
  const minimum = config.flowMinLpm ?? null;
  if (final !== null && usual !== null && ((minimum !== null && final < minimum) || final < usual * 0.7)) {
    fact('flow_fell', { flow: round(final, 1), usual: round(usual, 1) });
    missing.push('analytics.missing.flow_switch');
    return event('insufficient_flow_possible', 'low');
  }
  if (final === null) missing.push('analytics.missing.flow');
  return event('undetermined', 'low');
}

/** The cause of each end of a heating run. */
export function classifyStops(series: Series, ends: readonly RunEnd[], config: StopConfig = {}): StopEvent[] {
  // the lowest frequency of the day stands in for the unit's minimum, which is not given
  const running = series.readings.flatMap((r) => (r.running && r.sample.compressorHz ? [r.sample.compressorHz] : []));
  // without modulation seen, no frequency can be called the lowest
  const modulated = running.length > 0 && Math.max(...running) - Math.min(...running) >= MODULATION_HZ;
  const floorHz = modulated ? Math.min(...running) : null;
  return ends.map((end) => classifyStop(series, end, floorHz, config));
}
