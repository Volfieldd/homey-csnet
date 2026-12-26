/*
 * Water pressure and flow: their distribution, the time spent outside a given range, and
 * the flow seen at each speed the pump reports. No range is assumed here.
 */
import { continuous, type Reading, type Series } from './phases.js';
import {
  addValue, classLabels, classOf, emptyHistogram, histogramSummary, mergeHistograms, minutesOf, PUMP_EDGES, round,
  type Histogram, type Summary,
} from './statistics.js';

/** Bins: the pressure comes in steps of 0.02 bar, the flow in tenths of L/min. */
export const PRESSURE_BIN = 0.01;
export const FLOW_BIN = 0.1;

export interface Range {
  min: number | null;
  max: number | null;
}

export interface Excursion {
  start: number;
  end: number;
  minutes: number;
  side: 'below' | 'above';
  /** The furthest value from the range. */
  extreme: number;
}

export interface RangeAggregate {
  observedMs: number;
  belowMs: number;
  aboveMs: number;
  episodes: Excursion[];
}

export interface HydraulicAggregate {
  pressure: Histogram;
  flow: Histogram;
  flowByPump: Record<string, Histogram>;
  pressureRange: RangeAggregate;
  flowRange: RangeAggregate;
}

export interface HydraulicOptions {
  pressureRange?: Range | null;
  flowRange?: Range | null;
}

const pressureOf = (reading: Reading) => (reading.phase === 'offline' ? null : reading.sample.pressure);

/** Flow counts only while water should be moving. */
function flowOf(reading: Reading): number | null {
  const { pumpRunning, flow } = reading.sample;
  if (reading.phase === 'offline' || flow === null || pumpRunning === false) return null;
  return pumpRunning === true || reading.running === true || flow > 0 ? flow : null;
}

function emptyRange(): RangeAggregate {
  return {
    observedMs: 0, belowMs: 0, aboveMs: 0, episodes: [],
  };
}

export function rangeTimes(series: Series, valueOf: (reading: Reading) => number | null, range: Range | null | undefined): RangeAggregate {
  const aggregate = emptyRange();
  if (!range || (range.min === null && range.max === null)) return aggregate;
  const { readings, from } = series;
  const sideOf = (value: number) => {
    if (range.min !== null && value < range.min) return 'below';
    return range.max !== null && value > range.max ? 'above' : null;
  };
  let open: Excursion | null = null;
  const close = (end: number) => {
    if (open && end >= from) {
      const start = Math.max(open.start, from);
      aggregate.episodes.push({
        ...open, start, end, minutes: minutesOf(end - start),
      });
    }
    open = null;
  };
  readings.forEach((current, i) => {
    const value = valueOf(current);
    const previous = readings[i - 1];
    const before = previous ? valueOf(previous) : null;
    const linked = previous !== undefined && before !== null && value !== null && continuous(series, previous, current);
    if (linked && current.time >= from) {
      const stretch = current.time - previous.time;
      aggregate.observedMs += stretch;
      const side = sideOf(before);
      if (side === 'below') aggregate.belowMs += stretch;
      if (side === 'above') aggregate.aboveMs += stretch;
    }
    if (!linked && open) close(previous!.time);
    const side = value === null ? null : sideOf(value);
    if (open && side !== open.side) close(current.time);
    if (value === null || side === null) return;
    if (!open) {
      open = {
        start: current.time, end: current.time, minutes: 0, side, extreme: value,
      };
    } else open.extreme = side === 'below' ? Math.min(open.extreme, value) : Math.max(open.extreme, value);
  });
  const lastReading = readings[readings.length - 1];
  if (lastReading) close(lastReading.time);
  return aggregate;
}

export function analyseHydraulic(series: Series, options: HydraulicOptions = {}): HydraulicAggregate {
  const pressure = emptyHistogram(PRESSURE_BIN);
  const flow = emptyHistogram(FLOW_BIN);
  const flowByPump: Record<string, Histogram> = {};
  for (const reading of series.readings) {
    if (reading.time < series.from) continue;
    addValue(pressure, pressureOf(reading));
    const value = flowOf(reading);
    if (value === null) continue;
    addValue(flow, value);
    const label = classOf(reading.sample.pumpSpeed, PUMP_EDGES);
    flowByPump[label] ??= emptyHistogram(FLOW_BIN);
    addValue(flowByPump[label]!, value);
  }
  return {
    pressure,
    flow,
    flowByPump,
    pressureRange: rangeTimes(series, pressureOf, options.pressureRange),
    flowRange: rangeTimes(series, flowOf, options.flowRange),
  };
}

const mergeRange = (a: RangeAggregate, b: RangeAggregate): RangeAggregate => ({
  observedMs: a.observedMs + b.observedMs,
  belowMs: a.belowMs + b.belowMs,
  aboveMs: a.aboveMs + b.aboveMs,
  episodes: a.episodes.concat(b.episodes),
});

export function mergeHydraulic(a: HydraulicAggregate, b: HydraulicAggregate): HydraulicAggregate {
  const flowByPump = { ...a.flowByPump };
  for (const [label, histogram] of Object.entries(b.flowByPump)) {
    flowByPump[label] = flowByPump[label] ? mergeHistograms(flowByPump[label]!, histogram) : histogram;
  }
  return {
    pressure: mergeHistograms(a.pressure, b.pressure),
    flow: mergeHistograms(a.flow, b.flow),
    flowByPump,
    pressureRange: mergeRange(a.pressureRange, b.pressureRange),
    flowRange: mergeRange(a.flowRange, b.flowRange),
  };
}

export interface RangeSummary {
  observedMinutes: number;
  belowMinutes: number;
  aboveMinutes: number;
  /** Share 0..1 of the observed time outside the range; null when nothing was judged. */
  outShare: number | null;
  episodes: Excursion[];
}

export interface HydraulicSummary {
  pressure: Summary;
  flow: Summary;
  flowByPumpSpeed: { label: string; flow: Summary }[];
  pressureRange: RangeSummary;
  flowRange: RangeSummary;
}

const rangeSummary = (range: RangeAggregate): RangeSummary => ({
  observedMinutes: minutesOf(range.observedMs),
  belowMinutes: minutesOf(range.belowMs),
  aboveMinutes: minutesOf(range.aboveMs),
  outShare: range.observedMs > 0 ? round((range.belowMs + range.aboveMs) / range.observedMs, 3) : null,
  episodes: range.episodes,
});

export function summariseHydraulic(aggregate: HydraulicAggregate): HydraulicSummary {
  return {
    pressure: histogramSummary(aggregate.pressure),
    flow: histogramSummary(aggregate.flow),
    flowByPumpSpeed: classLabels(PUMP_EDGES).flatMap((label) => {
      const histogram = aggregate.flowByPump[label];
      return histogram ? [{ label, flow: histogramSummary(histogram) }] : [];
    }),
    pressureRange: rangeSummary(aggregate.pressureRange),
    flowRange: rangeSummary(aggregate.flowRange),
  };
}
