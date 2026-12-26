/*
 * Compressor cycles, counted only where they mean something: a stop followed by a start,
 * both seen in one unbroken series of readings while the unit heats or cools the house.
 * Hot water and defrosts are left out, and nothing is assumed across a hole: a compressor
 * found running after one has not been seen to start.
 *
 * Everything here is pure: the device keeps the state in its store.
 */

/** Kept and summed up over this long. */
export const CYCLE_HISTORY_MS = 24 * 3_600_000;
/** Longest time between two readings of one series, at a reading a minute. */
export const DEFAULT_MAX_GAP_MS = 95_000;
/** Below this much counted time over the history, no rate is given. */
export const MIN_RATE_MS = 3_600_000;

export interface CycleSample {
  /** ms */
  time: number;
  /** null: unknown, or the unit's two signals disagree. */
  running: boolean | null;
  /** The two signals disagree: the compressor is starting or stopping. */
  unsettled?: boolean;
  /** Hot water or a defrost: the compressor does not work for the house. */
  excluded: boolean;
  maxGapMs?: number;
}

export interface CycleState {
  /** The previous reading of the series, null when it is broken. */
  last: { time: number; running: boolean; unsettled?: boolean } | null;
  /** When the run in progress was seen to start, or null. */
  runStart: number | null;
  /** Counted time, as [from, to] stretches, oldest first. */
  counted: [number, number][];
  /** Starts seen (ms). */
  starts: number[];
  /** Runs seen from start to stop. */
  runs: { end: number; minutes: number }[];
}

export interface CycleStats {
  starts: number;
  countedMs: number;
}

export function emptyCycleState(): CycleState {
  return {
    last: null, runStart: null, counted: [], starts: [], runs: [],
  };
}

/** Whether the compressor runs: the unit's flag and frequency must agree when both are known. */
export function compressorState(flag: boolean | null, frequency: number | null): boolean | null {
  if (flag === null || frequency === null) return flag;
  return flag === frequency > 0 ? flag : null;
}

/** Take one reading into account. */
export function recordCycle(state: CycleState, sample: CycleSample): CycleState {
  const { time, running } = sample;
  const oldest = time - CYCLE_HISTORY_MS;
  const counted = state.counted.filter(([, to]) => to > oldest).map(([from, to]): [number, number] => [Math.max(from, oldest), to]);
  const starts = state.starts.filter((at) => at > oldest);
  const runs = state.runs.filter((run) => run.end > oldest);
  const { last } = state;
  const continuous = last !== null && time > last.time && time - last.time <= (sample.maxGapMs ?? DEFAULT_MAX_GAP_MS);
  // one reading with the signals apart is a change under way: the series goes on from the
  // state before it, and the next reading settles it. Two in a row break it.
  const unsettled = running === null && sample.unsettled === true && continuous && !last.unsettled;
  if ((running === null && !unsettled) || sample.excluded) {
    return {
      last: null, runStart: null, counted, starts, runs,
    };
  }

  let runStart = continuous ? state.runStart : null;
  if (continuous) {
    const stretch = counted[counted.length - 1];
    if (stretch && stretch[1] === last.time) counted[counted.length - 1] = [stretch[0], time];
    else counted.push([last.time, time]);
    if (running === true && !last.running) {
      starts.push(time);
      runStart = time;
    } else if (running === false && last.running && runStart !== null) {
      runs.push({ end: time, minutes: Math.round((time - runStart) / 6_000) / 10 });
      runStart = null;
    }
  }
  return {
    last: running === null ? { time, running: last!.running, unsettled: true } : { time, running },
    runStart,
    counted,
    starts,
    runs,
  };
}

/** Starts and counted time of the last `windowMs`. */
export function cycleStats(state: CycleState, time: number, windowMs: number): CycleStats {
  const oldest = time - windowMs;
  return {
    starts: state.starts.filter((at) => at > oldest).length,
    countedMs: state.counted.reduce((sum, [from, to]) => sum + Math.max(0, to - Math.max(from, oldest)), 0),
  };
}

/** Starts per hour of counted time over the history, or null with too little of it. */
export function startsPerHour(state: CycleState, time: number): number | null {
  const { starts, countedMs } = cycleStats(state, time, CYCLE_HISTORY_MS);
  return countedMs < MIN_RATE_MS ? null : Math.round((starts * 36_000_000) / countedMs) / 10;
}

/** Median length (minutes) of the runs seen from start to stop over the history, or null. */
export function medianRunMinutes(state: CycleState, time: number): number | null {
  const minutes = state.runs.filter((run) => run.end > time - CYCLE_HISTORY_MS).map((run) => run.minutes).sort((a, b) => a - b);
  if (minutes.length === 0) return null;
  const middle = (minutes.length - 1) / 2;
  return Math.round(((minutes[Math.floor(middle)]! + minutes[Math.ceil(middle)]!) / 2) * 10) / 10;
}

const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);

/** The state read back from the device store; anything malformed is left out. */
export function storedCycles(value: unknown): CycleState {
  const empty = emptyCycleState();
  if (typeof value !== 'object' || value === null) return empty;
  const {
    last, runStart, counted, starts, runs,
  } = value as Record<string, unknown>;
  const reading = last as { time?: unknown; running?: unknown; unsettled?: unknown } | null | undefined;
  return {
    last: reading && finite(reading.time) && typeof reading.running === 'boolean'
      ? { time: reading.time, running: reading.running, ...(reading.unsettled === true ? { unsettled: true } : {}) } : null,
    runStart: finite(runStart) ? runStart : null,
    counted: Array.isArray(counted)
      ? counted.filter((item): item is [number, number] => Array.isArray(item) && finite(item[0]) && finite(item[1])) : [],
    starts: Array.isArray(starts) ? starts.filter(finite) : [],
    runs: Array.isArray(runs)
      ? runs.filter((run): run is CycleState['runs'][number] => finite((run as { end?: unknown })?.end)
        && finite((run as { minutes?: unknown }).minutes)) : [],
  };
}
