/*
 * Two sets of established heating compared like for like: by periods, before and after a
 * moment, or between two pump speeds. Only readings of the same outdoor and water target
 * classes (and of the same indoor demand, when the room is known) are set against each
 * other, with enough of each. A difference is a difference: nothing here calls it an
 * improvement or says what caused it.
 *
 * What cannot be matched that way (starts, runs, stops, duty, energy, COP, outdoor
 * temperature) comes from the whole days of each side: low confidence at most, and not
 * given when the two sides had weather too different.
 */
import type { Sample } from '../history/types.js';
import type { RunAggregate } from './compressor.js';
import type { EnergyDay } from './energy.js';
import { MIN_PERIOD_KWH } from './energy.js';
import {
  buildSeries, continuous, isOffline, type Series, type SeriesOptions,
} from './phases.js';
import {
  addValue, classOf, emptyHistogram, histogramSummary, HOUR_MS, hoursOf, median, mergeHistograms, MINUTE_MS, OUTDOOR_EDGES,
  PUMP_EDGES, round, TARGET_EDGES, UNKNOWN_CLASS, type Histogram,
} from './statistics.js';
import {
  establishedHeating, estimatedHeat, exchangerRise, outletRise, type ThermalOptions,
} from './thermal.js';

/** Matched class by class. */
export const CLASS_METRICS = [
  'compressorHz', 'flow', 'flowMedian', 'pumpSpeed', 'pressure', 'exchangerRise', 'outletRise', 'estimatedHeatKw',
  'waterAboveTarget', 'waterOut', 'waterIn', 'roomTemperature',
] as const;
/** Worked out over the whole days of each side. */
export const PERIOD_METRICS = [
  'outdoor', 'startsPerHour', 'medianRunMinutes', 'medianStopMinutes', 'dutyPercent', 'electricityKwhPerDay', 'heatKwhPerDay', 'cop',
] as const;
export const COMPARISON_METRICS = [...CLASS_METRICS, ...PERIOD_METRICS] as const;
export type ClassMetric = typeof CLASS_METRICS[number];
export type PeriodMetric = typeof PERIOD_METRICS[number];
export type ComparisonMetric = ClassMetric | PeriodMetric;

/** Mean outdoor temperatures further apart than this (K) make whole days not comparable. */
export const MAX_OUTDOOR_APART = 5;
/** A room this far under its target (K) is calling for heat. */
export const DEMAND_GAP = 0.5;

/** A side needs this much in matched classes. */
export const MIN_USABLE_MS = 2 * HOUR_MS;
/** A class counts with this much on each side. */
export const MIN_CELL_MS = 10 * MINUTE_MS;

/** The whole days of one side, added up. */
export interface PeriodTotals {
  days: number;
  /** Space heating, as in the compressor analysis. */
  observableMs: number;
  runningMs: number;
  starts: number;
  /** Lengths (minutes) of the complete runs and of the stops. */
  runs: number[];
  stops: number[];
  outdoorSum: number;
  outdoorN: number;
  /** Days with both counters, and their kWh. */
  energyDays: number;
  electricityKwh: number;
  heatKwh: number;
}

export interface Cell {
  ms: number;
  /** [sum, readings] */
  metrics: Partial<Record<ClassMetric, [number, number]>>;
  /** The flows, for their median. */
  flow?: Histogram;
  /** In the cell TOTALS_CELL only. */
  totals?: PeriodTotals;
}

/** Where the totals of the whole days travel with the classes. */
export const TOTALS_CELL = 'totals';

/** By 'outdoor class|water target class|pump speed class|demand', and TOTALS_CELL. */
export type Cells = Record<string, Cell>;

/** The room of the first heating circuit that has one. */
const room = (sample: Sample) => [sample.c1, sample.c2]
  .find((circuit) => circuit && circuit.status !== 'off' && circuit.temperature !== null) ?? null;

function demandClass(sample: Sample): string {
  const circuit = room(sample);
  if (!circuit || circuit.temperature === null || circuit.target === null) return UNKNOWN_CLASS;
  return circuit.target - circuit.temperature >= DEMAND_GAP ? 'calling' : 'met';
}

const VALUES: Readonly<Record<ClassMetric, (sample: Sample, glycol: number) => number | null>> = {
  compressorHz: (s) => s.compressorHz,
  flow: (s) => s.flow,
  // from the histogram of the cell
  flowMedian: () => null,
  waterOut: (s) => s.waterOut,
  waterIn: (s) => s.waterIn,
  roomTemperature: (s) => room(s)?.temperature ?? null,
  pumpSpeed: (s) => s.pumpSpeed,
  pressure: (s) => s.pressure,
  exchangerRise: (s) => exchangerRise(s),
  outletRise: (s) => outletRise(s),
  estimatedHeatKw: (s, glycol) => estimatedHeat(s.flow, exchangerRise(s), glycol),
  waterAboveTarget: (s) => (s.waterOut === null || s.waterTarget === null ? null : s.waterOut - s.waterTarget),
};

/** The established heating of a series; `keep` chooses the readings. */
export function establishedCells(series: Series, options: ThermalOptions = {}, keep: (sample: Sample) => boolean = () => true): Cells {
  const established = establishedHeating(series, options.establishedMs);
  const cells: Cells = {};
  series.readings.forEach((reading, i) => {
    const { sample, time } = reading;
    if (!established[i] || time < series.from || !keep(sample)) return;
    const previous = series.readings[i - 1];
    // a reading stands for the time back to the one before
    const ms = previous && continuous(series, previous, reading) ? time - previous.time : 0;
    const key = [classOf(sample.outdoor, OUTDOOR_EDGES), classOf(sample.waterTarget, TARGET_EDGES),
      classOf(sample.pumpSpeed, PUMP_EDGES), demandClass(sample)].join('|');
    const cell = cells[key] ?? { ms: 0, metrics: {} };
    cells[key] = cell;
    cell.ms += ms;
    if (sample.flow !== null) {
      cell.flow ??= emptyHistogram(0.1);
      addValue(cell.flow, sample.flow);
    }
    for (const metric of CLASS_METRICS) {
      const value = VALUES[metric](sample, options.glycolFactor ?? 1);
      if (value === null) continue;
      const [sum, n] = cell.metrics[metric] ?? [0, 0];
      cell.metrics[metric] = [sum + value, n + 1];
    }
  });
  return cells;
}

/** The totals of one day, to go with its classes. */
export function totalsCell(series: Series, heating: RunAggregate, energy: EnergyDay): Cells {
  const outdoor = series.readings.flatMap(({ sample, time }) => (
    time >= series.from && !isOffline(sample) && sample.outdoor !== null ? [sample.outdoor] : []));
  if (outdoor.length === 0 && heating.observableMs === 0) return {};
  return {
    [TOTALS_CELL]: {
      ms: 0,
      metrics: {},
      totals: {
        days: 1,
        observableMs: heating.observableMs,
        runningMs: heating.runningMs,
        starts: heating.starts,
        runs: heating.runs.map((run) => run.minutes),
        stops: [...heating.stops],
        outdoorSum: outdoor.reduce((sum, value) => sum + value, 0),
        outdoorN: outdoor.length,
        energyDays: energy.csnet ? 1 : 0,
        electricityKwh: energy.csnet?.electricityKwh ?? 0,
        heatKwh: energy.csnet?.heatKwh ?? 0,
      },
    },
  };
}

function addTotals(a: PeriodTotals | undefined, b: PeriodTotals): PeriodTotals {
  if (!a) return { ...b, runs: [...b.runs], stops: [...b.stops] };
  return {
    days: a.days + b.days,
    observableMs: a.observableMs + b.observableMs,
    runningMs: a.runningMs + b.runningMs,
    starts: a.starts + b.starts,
    runs: a.runs.concat(b.runs),
    stops: a.stops.concat(b.stops),
    outdoorSum: a.outdoorSum + b.outdoorSum,
    outdoorN: a.outdoorN + b.outdoorN,
    energyDays: a.energyDays + b.energyDays,
    electricityKwh: a.electricityKwh + b.electricityKwh,
    heatKwh: a.heatKwh + b.heatKwh,
  };
}

function addCell(into: Cells, key: string, cell: Cell): void {
  const target: Cell = into[key] ?? { ms: 0, metrics: {} };
  into[key] = target;
  target.ms += cell.ms;
  if (cell.totals) target.totals = addTotals(target.totals, cell.totals);
  if (cell.flow) target.flow = mergeHistograms(target.flow ?? emptyHistogram(cell.flow.width), cell.flow);
  for (const metric of CLASS_METRICS) {
    const added = cell.metrics[metric];
    if (!added) continue;
    const [sum, n] = target.metrics[metric] ?? [0, 0];
    target.metrics[metric] = [sum + added[0], n + added[1]];
  }
}

/** A class's [sum, readings] of a metric; the median of the flows counts as one value. */
function sumOf(cell: Cell, metric: ClassMetric): [number, number] | null {
  if (metric !== 'flowMedian') return cell.metrics[metric] ?? null;
  return cell.flow && cell.flow.n > 0 ? [histogramSummary(cell.flow).median! * cell.flow.n, cell.flow.n] : null;
}

export function mergeCells(a: Cells, b: Cells): Cells {
  const merged: Cells = {};
  for (const source of [a, b]) for (const [key, cell] of Object.entries(source)) addCell(merged, key, cell);
  return merged;
}

export type ComparisonConfidence = 'high' | 'medium' | 'low' | 'none';

export interface MetricComparison {
  metric: ComparisonMetric;
  /** null: not enough data to say anything. */
  before: number | null;
  after: number | null;
  difference: number | null;
  /** difference / |before|; null when before is 0. */
  relative: number | null;
  /** Readings used on each side. */
  nBefore: number;
  nAfter: number;
  cells: number;
  confidence: ComparisonConfidence;
}

export interface Comparison {
  status: 'ok' | 'insufficient_data';
  matchedCells: number;
  beforeHours: number;
  afterHours: number;
  confidence: ComparisonConfidence;
  metrics: MetricComparison[];
}

/** Sum over the pump speed: the classes left are outdoor, water target and demand. */
function matchable(cells: Cells): Cells {
  const result: Cells = {};
  for (const [key, cell] of Object.entries(cells)) {
    if (key === TOTALS_CELL) continue;
    const [outdoor, target, , demand = UNKNOWN_CLASS] = key.split('|');
    if (outdoor !== UNKNOWN_CLASS && target !== UNKNOWN_CLASS) addCell(result, `${outdoor}|${target}|${demand}`, cell);
  }
  return result;
}

function confidence(beforeMs: number, afterMs: number, cells: number): ComparisonConfidence {
  const least = Math.min(beforeMs, afterMs);
  if (least < MIN_USABLE_MS) return 'none';
  if (least >= 12 * HOUR_MS && cells >= 3) return 'high';
  return least >= 4 * HOUR_MS && cells >= 2 ? 'medium' : 'low';
}

function compared(
  metric: ComparisonMetric,
  first: number | null,
  second: number | null,
  sizes: Pick<MetricComparison, 'nBefore' | 'nAfter' | 'cells' | 'confidence'>,
): MetricComparison {
  const x = first === null ? null : round(first, 3);
  const y = second === null ? null : round(second, 3);
  const difference = x === null || y === null ? null : round(y - x, 3);
  return {
    metric,
    before: x,
    after: y,
    difference,
    relative: difference === null || x === 0 ? null : round(difference / Math.abs(x!), 3),
    ...sizes,
  };
}

/** A period metric of one side, with how many days or runs it rests on. */
function periodValue(totals: PeriodTotals | undefined, metric: PeriodMetric): [number | null, number] {
  if (!totals) return [null, 0];
  if (metric === 'outdoor') return [totals.outdoorN > 0 ? totals.outdoorSum / totals.outdoorN : null, totals.days];
  if (metric === 'electricityKwhPerDay' || metric === 'heatKwhPerDay' || metric === 'cop') {
    const { energyDays, electricityKwh, heatKwh } = totals;
    if (energyDays === 0) return [null, 0];
    if (metric === 'cop') return [electricityKwh >= MIN_PERIOD_KWH ? heatKwh / electricityKwh : null, energyDays];
    return [(metric === 'heatKwhPerDay' ? heatKwh : electricityKwh) / energyDays, energyDays];
  }
  if (totals.observableMs < MIN_USABLE_MS) return [null, 0];
  if (metric === 'medianRunMinutes') return [median(totals.runs), totals.runs.length];
  if (metric === 'medianStopMinutes') return [median(totals.stops), totals.stops.length];
  if (metric === 'startsPerHour') return [totals.starts / (totals.observableMs / HOUR_MS), totals.days];
  return [(100 * totals.runningMs) / totals.observableMs, totals.days];
}

function periodComparisons(before: PeriodTotals | undefined, after: PeriodTotals | undefined): MetricComparison[] {
  const [coldBefore] = periodValue(before, 'outdoor');
  const [coldAfter] = periodValue(after, 'outdoor');
  const apart = coldBefore !== null && coldAfter !== null && Math.abs(coldAfter - coldBefore) > MAX_OUTDOOR_APART;
  return PERIOD_METRICS.map((metric) => {
    const [x, nBefore] = periodValue(before, metric);
    const [y, nAfter] = periodValue(after, metric);
    const usable = x !== null && y !== null && !(apart && metric !== 'outdoor');
    return compared(metric, usable ? x : null, usable ? y : null, {
      nBefore, nAfter, cells: 0, confidence: usable ? 'low' : 'none',
    });
  });
}

export function compareCells(before: Cells, after: Cells): Comparison {
  const a = matchable(before);
  const b = matchable(after);
  const keys = Object.keys(a).filter((key) => a[key]!.ms >= MIN_CELL_MS && (b[key]?.ms ?? 0) >= MIN_CELL_MS);
  const time = (side: Cells, used: string[]) => used.reduce((sum, key) => sum + side[key]!.ms, 0);
  const classes = CLASS_METRICS.map((metric): MetricComparison => {
    const used = keys.filter((key) => sumOf(a[key]!, metric) && sumOf(b[key]!, metric));
    const level = confidence(time(a, used), time(b, used), used.length);
    let weights = 0;
    let first = 0;
    let second = 0;
    let nBefore = 0;
    let nAfter = 0;
    for (const key of used) {
      const [sumA, nA] = sumOf(a[key]!, metric)!;
      const [sumB, nB] = sumOf(b[key]!, metric)!;
      // the same mix of classes on both sides
      const weight = Math.min(a[key]!.ms, b[key]!.ms);
      weights += weight;
      first += (sumA / nA) * weight;
      second += (sumB / nB) * weight;
      nBefore += nA;
      nAfter += nB;
    }
    const usable = level !== 'none' && weights > 0;
    return compared(metric, usable ? first / weights : null, usable ? second / weights : null, {
      nBefore, nAfter, cells: used.length, confidence: level,
    });
  });
  const metrics = [...classes, ...periodComparisons(before[TOTALS_CELL]?.totals, after[TOTALS_CELL]?.totals)];
  const level = confidence(time(a, keys), time(b, keys), keys.length);
  return {
    status: level === 'none' ? 'insufficient_data' : 'ok',
    matchedCells: keys.length,
    beforeHours: hoursOf(time(a, keys)),
    afterHours: hoursOf(time(b, keys)),
    confidence: level,
    metrics,
  };
}

/** Before against after a moment, within the samples given. */
export function compareAround(samples: readonly Sample[], at: number, options: SeriesOptions & ThermalOptions = {}): Comparison {
  const series = buildSeries(samples, options);
  return compareCells(
    establishedCells(series, options, (sample) => sample.time < at),
    establishedCells(series, options, (sample) => sample.time >= at),
  );
}

/** The pump speed classes seen, for a comparison between two of them. */
export function pumpSpeedClasses(cells: Cells): { label: string; hours: number }[] {
  const times = new Map<string, number>();
  for (const [key, cell] of Object.entries(cells)) {
    if (key === TOTALS_CELL) continue;
    const label = key.split('|')[2]!;
    if (label !== UNKNOWN_CLASS) times.set(label, (times.get(label) ?? 0) + cell.ms);
  }
  return [...times].map(([label, ms]) => ({ label, hours: hoursOf(ms) }));
}

/** A day was held at one speed step when this share of its established heating ran at it. */
export const HELD_SHARE = 0.9;

/** The speed step a day was held at, over two hours of established heating at least; or null. */
function heldSpeed(cells: Cells): string | null {
  const classes = pumpSpeedClasses(cells);
  const total = Object.entries(cells).reduce((sum, [key, cell]) => (key === TOTALS_CELL ? sum : sum + cell.ms), 0);
  if (total < MIN_USABLE_MS) return null;
  return classes.find((item) => item.hours >= HELD_SHARE * hoursOf(total))?.label ?? null;
}

/**
 * Between two pump speed steps, from the cells of each day. The matched classes take the
 * readings at each step; the whole-day figures take the days held at that step, and only
 * those.
 */
export function compareByPumpSpeed(days: readonly Cells[], first: string, second: string): Comparison {
  const side = (label: string): Cells => days.reduce<Cells>((all, day) => {
    const held = heldSpeed(day) === label;
    return mergeCells(all, Object.fromEntries(Object.entries(day)
      .filter(([key]) => (key === TOTALS_CELL ? held : key.split('|')[2] === label))));
  }, {});
  return compareCells(side(first), side(second));
}
