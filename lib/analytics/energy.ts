/*
 * Energy of a day and COP of a period, from the daily counters of CSNet's server (whole
 * kWh). A day whose counters do not hold together is left out, and says why. A dedicated
 * meter and the application's own estimates are kept apart: nothing mixes them.
 */
import type { Sample } from '../history/types.js';
import { continuous, isOffline, type Series } from './phases.js';
import { HOUR_MS, MINUTE_MS, round } from './statistics.js';

export const EXCLUSIONS = [
  'no_data', 'reset', 'heat_without_electricity', 'implausible_ratio', 'desynchronised', 'stale', 'incomplete',
] as const;
export type Exclusion = typeof EXCLUSIONS[number];

/** The two counters must have been read this close to each other. */
const SYNC_MS = 30 * MINUTE_MS;
/** A COP above this, on enough electricity, is a fault of the counters. */
const MAX_DAY_COP = 10;
const MIN_KWH_TO_JUDGE = 5;
/** Running this long with no electricity counted: the counter has not moved. */
const STALE_AFTER_RUNNING_MS = 2 * HOUR_MS;
/** Under this much electricity a COP says nothing. */
export const MIN_PERIOD_KWH = 1;

export interface Amounts {
  electricityKwh: number;
  heatKwh: number;
}

export interface EnergyDay {
  day: string;
  /** CSNet's counters for the day, or null when the day is left out. */
  csnet: Amounts | null;
  excluded: Exclusion | null;
  /** A dedicated meter, when the installation has one. */
  meterKwh: number | null;
  /** The application's estimates, summed over the readings that have one. */
  estimate: { electricityKwh: number; electricityMinutes: number; heatKwh: number; heatMinutes: number };
}

interface Counter {
  value: number;
  at: number;
  reset: boolean;
}

function counter(samples: readonly Sample[], key: 'electricityToday' | 'heatToday'): Counter | null {
  let last: Counter | null = null;
  for (const sample of samples) {
    const value = sample[key];
    if (value === null || isOffline(sample)) continue;
    const reset: boolean = last !== null && (last.reset || value < last.value);
    last = { value, at: sample.time, reset };
  }
  return last;
}

/**
 * `series` covers the day; its context is not read for the counters. With `dayEnd`, a day
 * whose counters were last read well before it is left out: what they held is not the day's.
 */
export function analyseEnergy(day: string, series: Series, meterKwh: number | null = null, dayEnd: number | null = null): EnergyDay {
  const samples = series.readings.filter((r) => r.time >= series.from).map((r) => r.sample);
  const estimate = {
    electricityKwh: 0, electricityMinutes: 0, heatKwh: 0, heatMinutes: 0,
  };
  let runningMs = 0;
  series.readings.forEach((current, i) => {
    const previous = series.readings[i - 1];
    if (!previous || current.time < series.from || !continuous(series, previous, current)) return;
    const ms = current.time - previous.time;
    if (previous.running) runningMs += ms;
    const { electricKw, heatKw } = previous.sample;
    if (electricKw !== null) {
      estimate.electricityKwh += (electricKw * ms) / HOUR_MS;
      estimate.electricityMinutes += ms / MINUTE_MS;
    }
    if (heatKw !== null) {
      estimate.heatKwh += (heatKw * ms) / HOUR_MS;
      estimate.heatMinutes += ms / MINUTE_MS;
    }
  });

  const electricity = counter(samples, 'electricityToday');
  const heat = counter(samples, 'heatToday');
  let excluded: Exclusion | null = null;
  if (!electricity || !heat) excluded = 'no_data';
  else if (electricity.reset || heat.reset) excluded = 'reset';
  else if (Math.abs(electricity.at - heat.at) > SYNC_MS) excluded = 'desynchronised';
  else if (electricity.value === 0 && heat.value > 0) excluded = 'heat_without_electricity';
  else if (electricity.value === 0 && runningMs >= STALE_AFTER_RUNNING_MS) excluded = 'stale';
  else if (electricity.value >= MIN_KWH_TO_JUDGE && heat.value / electricity.value > MAX_DAY_COP) excluded = 'implausible_ratio';
  else if (dayEnd !== null && Math.min(electricity.at, heat.at) < dayEnd - HOUR_MS) excluded = 'incomplete';

  return {
    day,
    csnet: excluded === null ? { electricityKwh: electricity!.value, heatKwh: heat!.value } : null,
    excluded,
    meterKwh,
    estimate: {
      electricityKwh: round(estimate.electricityKwh, 3),
      electricityMinutes: round(estimate.electricityMinutes, 1),
      heatKwh: round(estimate.heatKwh, 3),
      heatMinutes: round(estimate.heatMinutes, 1),
    },
  };
}

export interface EnergySummary {
  csnet: Amounts & { cop: number | null; days: number; excludedDays: Record<Exclusion, number> };
  meter: { electricityKwh: number; days: number } | null;
  estimate: Amounts & { electricityMinutes: number; heatMinutes: number };
}

/** The period: heat summed over electricity summed, never a mean of daily COPs. */
export function summariseEnergy(days: readonly EnergyDay[]): EnergySummary {
  const excludedDays = Object.fromEntries(EXCLUSIONS.map((reason) => [reason, 0])) as Record<Exclusion, number>;
  const csnet = { electricityKwh: 0, heatKwh: 0, days: 0 };
  const meter = { electricityKwh: 0, days: 0 };
  const estimate = {
    electricityKwh: 0, heatKwh: 0, electricityMinutes: 0, heatMinutes: 0,
  };
  for (const day of days) {
    if (day.excluded) excludedDays[day.excluded] += 1;
    if (day.csnet) {
      csnet.electricityKwh += day.csnet.electricityKwh;
      csnet.heatKwh += day.csnet.heatKwh;
      csnet.days += 1;
    }
    if (day.meterKwh !== null) {
      meter.electricityKwh += day.meterKwh;
      meter.days += 1;
    }
    estimate.electricityKwh += day.estimate.electricityKwh;
    estimate.heatKwh += day.estimate.heatKwh;
    estimate.electricityMinutes += day.estimate.electricityMinutes;
    estimate.heatMinutes += day.estimate.heatMinutes;
  }
  return {
    csnet: {
      ...csnet,
      cop: csnet.electricityKwh >= MIN_PERIOD_KWH ? round(csnet.heatKwh / csnet.electricityKwh, 2) : null,
      excludedDays,
    },
    meter: meter.days > 0 ? { electricityKwh: round(meter.electricityKwh, 2), days: meter.days } : null,
    estimate: {
      electricityKwh: round(estimate.electricityKwh, 2),
      heatKwh: round(estimate.heatKwh, 2),
      electricityMinutes: round(estimate.electricityMinutes, 1),
      heatMinutes: round(estimate.heatMinutes, 1),
    },
  };
}
