/*
 * Domestic hot water: tank temperatures, time spent making it, reheats, and the electric
 * heaters. A heater's energy is only given when its power is.
 */
import { continuous, HOT_WATER_PHASES, type Series } from './phases.js';
import {
  addValue, emptyHistogram, histogramSummary, HOUR_MS, mergeHistograms, MINUTE_MS, minutesOf, round, summaryOf,
  type Histogram, type Summary,
} from './statistics.js';

export const TANK_BIN = 0.5;
/** Backup heating is counted apart above this outdoor temperature (°C). */
export const BACKUP_OUTDOOR = 5;

/** A reheat seen from start to end. */
export interface Reheat {
  start: number;
  minutes: number;
  startTemperature: number | null;
  endTemperature: number | null;
  /** The tank's target when it ended. */
  target?: number | null;
}

export interface DhwAggregate {
  tank: Histogram;
  top: Histogram;
  bottom: Histogram;
  dhwMs: number;
  boostMs: number;
  legionellaMs: number;
  /** Hot water productions seen to start. */
  cycles: number;
  reheats: Reheat[];
  dhwHeaterMs: number;
  backupMs: number;
  /** Times each electric heater was seen to switch on. */
  dhwHeaterStarts: number;
  backupStarts: number;
  backupAboveMs: number;
  backupUnknownOutdoorMs: number;
}

export function analyseDhw(series: Series): DhwAggregate {
  const { readings, from } = series;
  const aggregate: DhwAggregate = {
    tank: emptyHistogram(TANK_BIN),
    top: emptyHistogram(TANK_BIN),
    bottom: emptyHistogram(TANK_BIN),
    dhwMs: 0,
    boostMs: 0,
    legionellaMs: 0,
    cycles: 0,
    reheats: [],
    dhwHeaterMs: 0,
    backupMs: 0,
    dhwHeaterStarts: 0,
    backupStarts: 0,
    backupAboveMs: 0,
    backupUnknownOutdoorMs: 0,
  };
  let producing = false;
  let start: number | null = null;
  readings.forEach((current, i) => {
    const counted = current.time >= from;
    const previous = readings[i - 1];
    const linked = previous !== undefined && continuous(series, previous, current);
    if (counted && current.phase !== 'offline') {
      addValue(aggregate.tank, current.sample.dhw?.temperature ?? null);
      addValue(aggregate.top, current.sample.dhwTop);
      addValue(aggregate.bottom, current.sample.dhwBottom);
    }
    if (linked && counted) {
      if (previous.sample.dhwHeater === false && current.sample.dhwHeater === true) aggregate.dhwHeaterStarts += 1;
      if (previous.sample.backupHeater === false && current.sample.backupHeater === true) aggregate.backupStarts += 1;
      const ms = current.time - previous.time;
      if (previous.phase === 'dhw') aggregate.dhwMs += ms;
      if (previous.phase === 'dhw_boost') aggregate.boostMs += ms;
      if (previous.phase === 'legionella') aggregate.legionellaMs += ms;
      const { dhwHeater, backupHeater, outdoor } = previous.sample;
      if (dhwHeater === true) aggregate.dhwHeaterMs += ms;
      if (backupHeater === true) {
        aggregate.backupMs += ms;
        if (outdoor === null) aggregate.backupUnknownOutdoorMs += ms;
        else if (outdoor > BACKUP_OUTDOOR) aggregate.backupAboveMs += ms;
      }
    }
    if (!linked) {
      producing = false;
      start = null;
    }
    // a defrost in the middle of a reheat does not end it
    if (producing && current.phase === 'defrost') return;
    const now = HOT_WATER_PHASES.includes(current.phase);
    if (now && !producing && linked && previous.phase !== 'unknown') {
      start = i;
      if (counted) aggregate.cycles += 1;
    } else if (!now && producing) {
      if (start !== null && counted && current.phase !== 'unknown') {
        aggregate.reheats.push({
          start: readings[start]!.time,
          minutes: round((current.time - readings[start]!.time) / MINUTE_MS, 1),
          startTemperature: readings[start]!.sample.dhw?.temperature ?? null,
          endTemperature: current.sample.dhw?.temperature ?? null,
          target: current.sample.dhw?.target ?? null,
        });
      }
      start = null;
    }
    producing = now;
  });
  return aggregate;
}

export function mergeDhw(a: DhwAggregate, b: DhwAggregate): DhwAggregate {
  return {
    tank: mergeHistograms(a.tank, b.tank),
    top: mergeHistograms(a.top, b.top),
    bottom: mergeHistograms(a.bottom, b.bottom),
    dhwMs: a.dhwMs + b.dhwMs,
    boostMs: a.boostMs + b.boostMs,
    legionellaMs: a.legionellaMs + b.legionellaMs,
    cycles: a.cycles + b.cycles,
    reheats: a.reheats.concat(b.reheats),
    dhwHeaterMs: a.dhwHeaterMs + b.dhwHeaterMs,
    backupMs: a.backupMs + b.backupMs,
    dhwHeaterStarts: (a.dhwHeaterStarts ?? 0) + (b.dhwHeaterStarts ?? 0),
    backupStarts: (a.backupStarts ?? 0) + (b.backupStarts ?? 0),
    backupAboveMs: a.backupAboveMs + b.backupAboveMs,
    backupUnknownOutdoorMs: a.backupUnknownOutdoorMs + b.backupUnknownOutdoorMs,
  };
}

export interface HeaterPowers {
  dhwHeaterKw?: number | null;
  backupHeaterKw?: number | null;
}

export interface DhwSummary {
  tank: Summary;
  top: Summary;
  bottom: Summary;
  dhwMinutes: number;
  boostMinutes: number;
  legionellaMinutes: number;
  cycles: number;
  reheatMinutes: Summary;
  /** How far under its target (K) the tank ended a heating session; negative: above it. */
  shortfall: Summary;
  dhwHeater: { minutes: number; starts: number; kwh: number | null };
  backupHeater: { minutes: number; starts: number; minutesAbove5: number; minutesUnknownOutdoor: number; kwh: number | null };
}

export function summariseDhw(aggregate: DhwAggregate, powers: HeaterPowers = {}): DhwSummary {
  const energy = (ms: number, kw: number | null | undefined) => (kw === null || kw === undefined ? null : round((ms / HOUR_MS) * kw, 2));
  return {
    tank: histogramSummary(aggregate.tank),
    top: histogramSummary(aggregate.top),
    bottom: histogramSummary(aggregate.bottom),
    dhwMinutes: minutesOf(aggregate.dhwMs),
    boostMinutes: minutesOf(aggregate.boostMs),
    legionellaMinutes: minutesOf(aggregate.legionellaMs),
    cycles: aggregate.cycles,
    reheatMinutes: summaryOf(aggregate.reheats.map((reheat) => reheat.minutes)),
    shortfall: summaryOf(aggregate.reheats.flatMap(({ target, endTemperature }) => (
      typeof target === 'number' && endTemperature !== null ? [target - endTemperature] : []))),
    dhwHeater: { minutes: minutesOf(aggregate.dhwHeaterMs), starts: aggregate.dhwHeaterStarts ?? 0, kwh: energy(aggregate.dhwHeaterMs, powers.dhwHeaterKw) },
    backupHeater: {
      minutes: minutesOf(aggregate.backupMs),
      starts: aggregate.backupStarts ?? 0,
      minutesAbove5: minutesOf(aggregate.backupAboveMs),
      minutesUnknownOutdoor: minutesOf(aggregate.backupUnknownOutdoorMs),
      kwh: energy(aggregate.backupMs, powers.backupHeaterKw),
    },
  };
}
