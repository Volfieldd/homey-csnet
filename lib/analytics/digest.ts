/*
 * A day of readings turned into a small JSON object, and days added up: a report over a
 * year reads the digests, never a year of minute data. Every figure is worked out on the
 * source readings; only histograms, sums and lists of runs and events are kept.
 */
import type { Phase, Sample } from '../history/types.js';
import {
  establishedCells, mergeCells, totalsCell, type Cells,
} from './comparison.js';
import {
  analyseRuns, classifyStops, detectShortCycling, mergeRuns, STOP_CAUSES, summariseRuns, uniteShortCycling,
  type RunAggregate, type RunSummary, type ShortCyclingConfig, type ShortCyclingEpisode, type StopCause,
  type StopConfidence, type StopEvent,
} from './compressor.js';
import {
  analyseDefrost, mergeDefrost, summariseDefrost, type DefrostAggregate, type DefrostSummary,
} from './defrost.js';
import {
  analyseDhw, mergeDhw, summariseDhw, type DhwAggregate, type DhwSummary, type HeaterPowers,
} from './dhw.js';
import {
  analyseEnergy, summariseEnergy, type EnergyDay, type EnergySummary,
} from './energy.js';
import {
  analyseHydraulic, mergeHydraulic, summariseHydraulic, type HydraulicAggregate, type HydraulicOptions, type HydraulicSummary,
} from './hydraulic.js';
import {
  buildSeries, PHASES, phaseTimes, type SeriesOptions,
} from './phases.js';
import { addCounts, minutesOf } from './statistics.js';
import {
  analyseThermal, mergeThermal, summariseThermal, type ThermalAggregate, type ThermalOptions, type ThermalSummary,
} from './thermal.js';

export const DIGEST_VERSION = 1;
/** Stops kept whole for each cause, the latest ones; all of them are counted. */
export const STOP_EXAMPLES = 5;

export interface StopDigest {
  counts: Partial<Record<StopCause, Partial<Record<StopConfidence, number>>>>;
  examples: StopEvent[];
}

export interface Digest {
  version: number;
  unit: number;
  /** YYYY-MM-DD, ascending. */
  days: string[];
  samples: number;
  /** Longest usual interval between readings of the days: runs are measured to this. */
  intervalMs: number;
  phaseMs: Record<Phase, number>;
  /** 'heating' is the space heating analysis; 'all' the compressor whatever it works for. */
  compressor: { heating: RunAggregate; all: RunAggregate };
  shortCycling: ShortCyclingEpisode[];
  stops: StopDigest;
  hydraulic: HydraulicAggregate;
  thermal: ThermalAggregate;
  defrost: DefrostAggregate;
  dhw: DhwAggregate;
  energy: EnergyDay[];
  /** Established heating by classes, for comparisons. */
  cells: Cells;
}

export interface DigestOptions extends SeriesOptions, ThermalOptions, HydraulicOptions {
  /** The local day of the samples. */
  day: string;
  /** The instant that day ends: its energy counts only when read up to then. */
  dayEnd?: number;
  shortCycling?: ShortCyclingConfig;
  flowMinLpm?: number | null;
  /** kWh of the day from a dedicated meter. */
  meterKwh?: number | null;
}

const latest = (events: readonly StopEvent[]): StopEvent[] => STOP_CAUSES.flatMap(
  (cause) => events.filter((event) => event.cause === cause).sort((a, b) => a.time - b.time).slice(-STOP_EXAMPLES),
);

function stopDigest(events: readonly StopEvent[]): StopDigest {
  const counts: StopDigest['counts'] = {};
  for (const { cause, confidence } of events) {
    const entry = counts[cause] ?? {};
    counts[cause] = entry;
    entry[confidence] = (entry[confidence] ?? 0) + 1;
  }
  return { counts, examples: latest(events) };
}

/** The samples of one unit and one local day, in time order. */
export function digestDay(samples: readonly Sample[], options: DigestOptions): Digest {
  const series = buildSeries(samples, options);
  const heating = analyseRuns(series, 'heating');
  const energy = analyseEnergy(options.day, series, options.meterKwh ?? null, options.dayEnd ?? null);
  return {
    version: DIGEST_VERSION,
    unit: samples[0]?.unit ?? 0,
    days: [options.day],
    samples: samples.length,
    intervalMs: series.intervalMs,
    phaseMs: phaseTimes(series),
    compressor: { heating: heating.aggregate, all: analyseRuns(series, 'all').aggregate },
    shortCycling: detectShortCycling(series, options.shortCycling),
    stops: stopDigest(classifyStops(series, heating.ends, options)),
    hydraulic: analyseHydraulic(series, options),
    thermal: analyseThermal(series, options),
    defrost: analyseDefrost(series),
    dhw: analyseDhw(series),
    energy: [energy],
    cells: { ...establishedCells(series, options), ...totalsCell(series, heating.aggregate, energy) },
  };
}

function merge(a: Digest, b: Digest): Digest {
  const counts: StopDigest['counts'] = {};
  for (const source of [a.stops.counts, b.stops.counts]) {
    for (const [cause, levels] of Object.entries(source) as [StopCause, Record<string, number>][]) {
      counts[cause] = addCounts({ ...(counts[cause] as Record<string, number> | undefined) }, levels);
    }
  }
  return {
    version: DIGEST_VERSION,
    unit: a.unit,
    days: [...new Set([...a.days, ...b.days])].sort(),
    samples: a.samples + b.samples,
    intervalMs: Math.max(a.intervalMs, b.intervalMs),
    phaseMs: addCounts({ ...a.phaseMs }, b.phaseMs) as Record<Phase, number>,
    compressor: {
      heating: mergeRuns(a.compressor.heating, b.compressor.heating),
      all: mergeRuns(a.compressor.all, b.compressor.all),
    },
    shortCycling: uniteShortCycling(a.shortCycling.concat(b.shortCycling)),
    stops: { counts, examples: latest(a.stops.examples.concat(b.stops.examples)) },
    hydraulic: mergeHydraulic(a.hydraulic, b.hydraulic),
    thermal: mergeThermal(a.thermal, b.thermal),
    defrost: mergeDefrost(a.defrost, b.defrost),
    dhw: mergeDhw(a.dhw, b.dhw),
    energy: a.energy.concat(b.energy),
    cells: mergeCells(a.cells, b.cells),
  };
}

/** Days of one unit added up, or null without any. A day must be given once. */
export function mergeDigests(digests: readonly Digest[]): Digest | null {
  const [first, ...rest] = digests;
  if (!first) return null;
  // a day without readings belongs to no unit
  const units = [...new Set(digests.filter((digest) => digest.samples > 0).map((digest) => digest.unit))];
  if (units.length > 1) throw new Error('Digests of different units');
  if (digests.some((digest) => digest.version !== DIGEST_VERSION)) throw new Error('Digest of another version');
  return { ...rest.reduce(merge, first), unit: units[0] ?? first.unit };
}

export interface PeriodSummary {
  unit: number;
  days: string[];
  samples: number;
  intervalMs: number;
  phaseMinutes: Record<Phase, number>;
  compressor: { heating: RunSummary; all: RunSummary };
  shortCycling: ShortCyclingEpisode[];
  stops: StopDigest;
  hydraulic: HydraulicSummary;
  thermal: ThermalSummary;
  defrost: DefrostSummary;
  dhw: DhwSummary;
  energy: EnergySummary;
}

export function summarise(digests: Digest | readonly Digest[], powers: HeaterPowers = {}): PeriodSummary | null {
  const all = mergeDigests(([] as Digest[]).concat(digests));
  if (!all) return null;
  return {
    unit: all.unit,
    days: all.days,
    samples: all.samples,
    intervalMs: all.intervalMs,
    phaseMinutes: Object.fromEntries(PHASES.map((phase) => [phase, minutesOf(all.phaseMs[phase])])) as Record<Phase, number>,
    compressor: { heating: summariseRuns(all.compressor.heating), all: summariseRuns(all.compressor.all) },
    shortCycling: all.shortCycling,
    stops: all.stops,
    hydraulic: summariseHydraulic(all.hydraulic),
    thermal: summariseThermal(all.thermal),
    defrost: summariseDefrost(all.defrost),
    dhw: summariseDhw(all.dhw, powers),
    energy: summariseEnergy(all.energy),
  };
}
