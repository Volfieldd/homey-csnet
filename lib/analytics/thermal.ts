/*
 * Temperature rises and heat output, in established heating only, and the water targets
 * seen at each outdoor temperature (the water law as it was observed).
 *
 * The three water temperatures are not interchangeable (see lib/unit.ts): water_in is
 * the return to the unit, exchanger_out leaves the heat pump's own exchanger, water_out
 * leaves the unit, after a backup heater. The two rises are kept apart, never one for
 * the other. The heat output is an estimate: flow x rise x the specific heat of pure
 * water, times a glycol factor when one is given.
 */
import type { Sample } from '../history/types.js';
import { continuous, type Series } from './phases.js';
import {
  addCounts, addValue, emptyHistogram, histogramSummary, mergeHistograms, MINUTE_MS, minutesOf, type Histogram, type Summary,
} from './statistics.js';

/** kW per (L/min x K), pure water. */
export const WATER_KW = 0.06977;
/** Running this long in heating before the figures mean something. */
export const ESTABLISHED_MS = 10 * MINUTE_MS;
export const DELTA_BIN = 0.1;
export const HEAT_BIN = 0.05;

/** Rise across the heat pump's exchanger (K). */
export function exchangerRise(sample: Sample): number | null {
  return sample.exchangerOut === null || sample.waterIn === null ? null : sample.exchangerOut - sample.waterIn;
}

/** Rise from the return to the unit's outlet, backup heater included (K). */
export function outletRise(sample: Sample): number | null {
  return sample.waterOut === null || sample.waterIn === null ? null : sample.waterOut - sample.waterIn;
}

export function estimatedHeat(flow: number | null, rise: number | null, glycolFactor = 1): number | null {
  return flow === null || rise === null || rise < 0 ? null : flow * rise * WATER_KW * glycolFactor;
}

/** Which readings are established heating, by index. */
export function establishedHeating(series: Series, establishedMs: number = ESTABLISHED_MS): boolean[] {
  let since: number | null = null;
  return series.readings.map((current, i) => {
    const previous = series.readings[i - 1];
    if (current.phase !== 'heating') since = null;
    else if (since === null || !previous || !continuous(series, previous, current)) since = current.time;
    return since !== null && current.time - since >= establishedMs;
  });
}

export interface ThermalAggregate {
  establishedMs: number;
  exchangerRise: Histogram;
  outletRise: Histogram;
  /** kW from the exchanger rise. */
  exchangerHeat: Histogram;
  /** kW from the outlet rise, only while no backup heater runs. */
  outletHeat: Histogram;
  glycolFactor: number;
  /** Readings by 'outdoor|target', in whole °C. */
  waterLaw: { heating: Record<string, number>; cooling: Record<string, number> };
}

export interface ThermalOptions {
  glycolFactor?: number;
  establishedMs?: number;
}

export function analyseThermal(series: Series, options: ThermalOptions = {}): ThermalAggregate {
  const glycolFactor = options.glycolFactor ?? 1;
  const established = establishedHeating(series, options.establishedMs);
  const aggregate: ThermalAggregate = {
    establishedMs: 0,
    exchangerRise: emptyHistogram(DELTA_BIN),
    outletRise: emptyHistogram(DELTA_BIN),
    exchangerHeat: emptyHistogram(HEAT_BIN),
    outletHeat: emptyHistogram(HEAT_BIN),
    glycolFactor,
    waterLaw: { heating: {}, cooling: {} },
  };
  series.readings.forEach((reading, i) => {
    const { sample, phase, time } = reading;
    if (time < series.from) return;
    if ((phase === 'heating' || phase === 'cooling') && sample.outdoor !== null && sample.waterTarget !== null) {
      const key = `${Math.round(sample.outdoor)}|${Math.round(sample.waterTarget)}`;
      aggregate.waterLaw[phase][key] = (aggregate.waterLaw[phase][key] ?? 0) + 1;
    }
    if (!established[i]) return;
    const previous = series.readings[i - 1];
    if (previous && established[i - 1] && continuous(series, previous, reading)) aggregate.establishedMs += time - previous.time;
    addValue(aggregate.exchangerRise, exchangerRise(sample));
    addValue(aggregate.outletRise, outletRise(sample));
    addValue(aggregate.exchangerHeat, estimatedHeat(sample.flow, exchangerRise(sample), glycolFactor));
    if (sample.backupHeater === false) addValue(aggregate.outletHeat, estimatedHeat(sample.flow, outletRise(sample), glycolFactor));
  });
  return aggregate;
}

export function mergeThermal(a: ThermalAggregate, b: ThermalAggregate): ThermalAggregate {
  return {
    establishedMs: a.establishedMs + b.establishedMs,
    exchangerRise: mergeHistograms(a.exchangerRise, b.exchangerRise),
    outletRise: mergeHistograms(a.outletRise, b.outletRise),
    exchangerHeat: mergeHistograms(a.exchangerHeat, b.exchangerHeat),
    outletHeat: mergeHistograms(a.outletHeat, b.outletHeat),
    glycolFactor: b.glycolFactor,
    waterLaw: {
      heating: addCounts({ ...a.waterLaw.heating }, b.waterLaw.heating),
      cooling: addCounts({ ...a.waterLaw.cooling }, b.waterLaw.cooling),
    },
  };
}

export interface WaterLawPoint {
  outdoor: number;
  target: number;
  /** Readings. */
  n: number;
}

export interface ThermalSummary {
  establishedMinutes: number;
  exchangerRise: Summary;
  outletRise: Summary;
  /** Estimates, not measurements. */
  estimatedHeatKw: { exchanger: Summary; outlet: Summary; glycolFactor: number };
  waterLaw: { heating: WaterLawPoint[]; cooling: WaterLawPoint[] };
}

const points = (counts: Record<string, number>): WaterLawPoint[] => Object.entries(counts).map(([key, n]) => {
  const [outdoor, target] = key.split('|').map(Number);
  return { outdoor: outdoor!, target: target!, n };
}).sort((a, b) => a.outdoor - b.outdoor || a.target - b.target);

export function summariseThermal(aggregate: ThermalAggregate): ThermalSummary {
  return {
    establishedMinutes: minutesOf(aggregate.establishedMs),
    exchangerRise: histogramSummary(aggregate.exchangerRise),
    outletRise: histogramSummary(aggregate.outletRise),
    estimatedHeatKw: {
      exchanger: histogramSummary(aggregate.exchangerHeat),
      outlet: histogramSummary(aggregate.outletHeat),
      glycolFactor: aggregate.glycolFactor,
    },
    waterLaw: { heating: points(aggregate.waterLaw.heating), cooling: points(aggregate.waterLaw.cooling) },
  };
}
