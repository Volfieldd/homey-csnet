/*
 * Watching the heat pump for signs of trouble, from one poll to the next: pressure,
 * circulation, heat production, short cycling and a unit that stops reporting.
 *
 * Everything here is pure: the device gives a sample and the state, and gets back the
 * new state with the problems raised and resolved. The texts are the device's job.
 */

import type { Quantity } from './units.js';

/** The checks, in the order they are shown. */
export const HEALTH_CHECKS = [
  'unit_silent',
  'pressure_low',
  'pressure_drop',
  'pressure_high',
  'circulation',
  'no_heat',
  'slow_heating',
  'short_cycling',
] as const;

export type HealthCheck = typeof HEALTH_CHECKS[number];

/** A problem needs looking at now; a warning can wait for the next visit. */
export type HealthSeverity = 'problem' | 'warning';

export const HEALTH_SEVERITY: Readonly<Record<HealthCheck, HealthSeverity>> = {
  unit_silent: 'problem',
  pressure_low: 'problem',
  pressure_drop: 'problem',
  pressure_high: 'warning',
  circulation: 'problem',
  no_heat: 'problem',
  slow_heating: 'warning',
  short_cycling: 'warning',
};

/** What the values of each check's text measure, to show them in the user's units. */
export const HEALTH_VALUE_QUANTITIES: Readonly<Record<HealthCheck, Readonly<Record<string, Quantity>>>> = {
  unit_silent: {},
  pressure_low: { pressure: 'pressure', min: 'pressure' },
  pressure_drop: { pressure: 'pressure', reference: 'pressure', drop: 'pressure' },
  pressure_high: { pressure: 'pressure', max: 'pressure' },
  circulation: { flow: 'flow', min: 'flow' },
  no_heat: { delta: 'temperature_delta' },
  slow_heating: { temperature: 'temperature', target: 'temperature' },
  short_cycling: {},
};

/** How long an anomaly must last before it is raised (ms). */
export const HEALTH_DELAY_MS: Readonly<Record<HealthCheck, number>> = {
  unit_silent: 0,
  pressure_low: 5 * 60_000,
  pressure_drop: 10 * 60_000,
  pressure_high: 10 * 60_000,
  circulation: 5 * 60_000,
  no_heat: 45 * 60_000,
  slow_heating: 120 * 60_000,
  short_cycling: 0,
};

/** The unit is silent when CSNet has not heard from it for this long. */
export const SILENT_AFTER_MS = 30 * 60_000;
/** Pressure readings kept to find a drop. */
export const PRESSURE_WINDOW_MS = 3 * 3_600_000;
/** A drop is only looked for once the readings cover this long. */
export const PRESSURE_MIN_COVERAGE_MS = 60 * 60_000;
/** Pressures are compared at water temperatures this close (°C): water expands as it warms. */
export const PRESSURE_SAME_TEMPERATURE = 3;
/** Compressor starts are counted over this long. */
export const STARTS_WINDOW_MS = 60 * 60_000;
/** Below this difference between outgoing and return water, no heat is made (°C). */
export const NO_HEAT_DELTA = 1;
/** The outgoing water must reach this close to its target for slow heating to end (°C). */
export const SLOW_HEATING_GAP = 5;

export interface HealthSettings {
  /** bar */
  pressureMin: number;
  /** bar */
  pressureMax: number;
  /** bar, within PRESSURE_WINDOW_MS */
  pressureDrop: number;
  /** L/min */
  flowMin: number;
  startsPerHour: number;
  /** Which checks run; a check turned off is dropped without a "resolved" event. */
  enabled: Readonly<Record<HealthCheck, boolean>>;
}

export const DEFAULT_HEALTH_SETTINGS: HealthSettings = {
  pressureMin: 1,
  pressureMax: 2.5,
  pressureDrop: 0.2,
  flowMin: 5,
  startsPerHour: 6,
  enabled: Object.fromEntries(HEALTH_CHECKS.map((check) => [check, true])) as Record<HealthCheck, boolean>,
};

/** One poll of the unit, as the checks need it. null: the unit does not report it. */
export interface HealthSample {
  /** ms */
  time: number;
  /** When CSNet last heard from the unit (ms), or null. */
  lastContact: number | null;
  /** bar */
  pressure: number | null;
  /** L/min */
  flow: number | null;
  pumpRunning: boolean | null;
  compressorRunning: boolean | null;
  defrosting: boolean | null;
  /** The unit cools: the heat checks do not apply. */
  cooling: boolean;
  waterOut: number | null;
  waterIn: number | null;
  waterTarget: number | null;
}

/** A problem found, with the values its text shows. */
export interface HealthIssue {
  check: HealthCheck;
  severity: HealthSeverity;
  /** When it was raised (ms). */
  since: number;
  values: Record<string, number>;
}

export interface HealthState {
  /** Problems raised and not resolved yet; kept in the device store. */
  active: Partial<Record<HealthCheck, HealthIssue>>;
  /** When each anomaly was first seen, before it is raised. */
  seen: Partial<Record<HealthCheck, number>>;
  /** Recent pressures with the return water temperature. */
  pressures: { time: number; pressure: number; waterIn: number | null }[];
  /** Compressor starts (ms). */
  starts: number[];
  /** Compressor state at the previous poll. */
  compressor: boolean | null;
  /** Since when compressor starts are counted (ms). */
  countingSince: number | null;
}

export function emptyHealthState(): HealthState {
  return {
    active: {}, seen: {}, pressures: [], starts: [], compressor: null, countingSince: null,
  };
}

export interface HealthResult {
  state: HealthState;
  raised: HealthIssue[];
  resolved: HealthIssue[];
}

/**
 * What a check says about this poll. `hit`: the anomaly is there (null: cannot tell,
 * the timer is kept). `ok`: a raised problem is over (null: cannot tell yet).
 */
interface Verdict {
  hit: boolean | null;
  ok: boolean | null;
  values: Record<string, number>;
}

const round = (value: number, decimals = 2) => Math.round(value * 10 ** decimals) / 10 ** decimals;

function unitSilent(sample: HealthSample): Verdict {
  if (sample.lastContact === null) return { hit: null, ok: null, values: {} };
  const age = sample.time - sample.lastContact;
  return { hit: age > SILENT_AFTER_MS, ok: age <= SILENT_AFTER_MS, values: { minutes: Math.max(0, Math.round(age / 60_000)) } };
}

function pressureLow({ pressure }: HealthSample, settings: HealthSettings): Verdict {
  if (pressure === null) return { hit: null, ok: null, values: {} };
  return { hit: pressure < settings.pressureMin, ok: pressure >= settings.pressureMin + 0.05, values: { pressure, min: settings.pressureMin } };
}

function pressureHigh({ pressure }: HealthSample, settings: HealthSettings): Verdict {
  if (pressure === null) return { hit: null, ok: null, values: {} };
  return { hit: pressure > settings.pressureMax, ok: pressure <= settings.pressureMax - 0.05, values: { pressure, max: settings.pressureMax } };
}

/**
 * The highest recent pressure at a comparable water temperature, or null when the
 * readings do not cover long enough to tell.
 */
export function pressureReference(state: HealthState, sample: HealthSample): number | null {
  const [oldest] = state.pressures;
  if (!oldest || sample.time - oldest.time < PRESSURE_MIN_COVERAGE_MS) return null;
  const comparable = state.pressures.filter((item) => item.waterIn === null || sample.waterIn === null
    || Math.abs(item.waterIn - sample.waterIn) <= PRESSURE_SAME_TEMPERATURE);
  return comparable.length ? Math.max(...comparable.map((item) => item.pressure)) : null;
}

function pressureDrop(state: HealthState, sample: HealthSample, settings: HealthSettings): Verdict {
  const { pressure } = sample;
  if (pressure === null) return { hit: null, ok: null, values: {} };
  const raised = state.active.pressure_drop;
  if (raised) {
    // over once the pressure is back near where it was before the drop
    const reference = raised.values.reference ?? pressure;
    return { hit: null, ok: pressure >= reference - settings.pressureDrop / 2, values: { ...raised.values, pressure, drop: round(reference - pressure) } };
  }
  const reference = pressureReference(state, sample);
  if (reference === null) return { hit: null, ok: null, values: {} };
  return { hit: reference - pressure >= settings.pressureDrop, ok: null, values: { pressure, reference, drop: round(reference - pressure) } };
}

function circulation(sample: HealthSample, settings: HealthSettings): Verdict {
  const running = sample.pumpRunning ?? sample.compressorRunning;
  if (running === null || sample.flow === null) return { hit: null, ok: null, values: {} };
  const values = { flow: sample.flow, min: settings.flowMin };
  if (!running) return { hit: false, ok: null, values };
  return { hit: sample.flow < settings.flowMin, ok: sample.flow >= settings.flowMin, values };
}

/** The compressor makes heat now: running, not defrosting, not cooling. null when unknown. */
function heating(sample: HealthSample): boolean | null {
  if (sample.cooling) return false;
  if (sample.compressorRunning === null) return null;
  if (sample.defrosting) return null;
  return sample.compressorRunning;
}

function noHeat(sample: HealthSample): Verdict {
  const { waterOut, waterIn } = sample;
  const making = heating(sample);
  if (making === false) return { hit: false, ok: null, values: {} };
  if (making === null || waterOut === null || waterIn === null) return { hit: null, ok: null, values: {} };
  const delta = round(waterOut - waterIn, 1);
  return {
    hit: delta < NO_HEAT_DELTA, ok: delta >= NO_HEAT_DELTA * 2, values: { delta, minutes: HEALTH_DELAY_MS.no_heat / 60_000 },
  };
}

function slowHeating(sample: HealthSample): Verdict {
  const { waterOut, waterTarget } = sample;
  const making = heating(sample);
  if (making === false) return { hit: false, ok: null, values: {} };
  if (making === null || waterOut === null || waterTarget === null) return { hit: null, ok: null, values: {} };
  return {
    hit: waterOut < waterTarget - SLOW_HEATING_GAP,
    ok: waterOut >= waterTarget - 2,
    values: { temperature: waterOut, target: waterTarget, hours: HEALTH_DELAY_MS.slow_heating / 3_600_000 },
  };
}

function shortCycling(state: HealthState, sample: HealthSample, settings: HealthSettings): Verdict {
  const starts = state.starts.length;
  const values = { starts, limit: settings.startsPerHour };
  const counted = state.countingSince !== null && sample.time - state.countingSince >= STARTS_WINDOW_MS;
  if (starts > settings.startsPerHour) return { hit: true, ok: false, values };
  return { hit: counted ? false : null, ok: counted ? true : null, values };
}

/** Remember this poll's pressure and compressor start; forget what is too old. */
function remember(state: HealthState, sample: HealthSample): HealthState {
  const pressures = state.pressures.filter((item) => sample.time - item.time <= PRESSURE_WINDOW_MS && item.time < sample.time);
  if (sample.pressure !== null) pressures.push({ time: sample.time, pressure: sample.pressure, waterIn: sample.waterIn });

  const starts = state.starts.filter((time) => sample.time - time < STARTS_WINDOW_MS);
  if (state.compressor === false && sample.compressorRunning === true) starts.push(sample.time);
  const known = sample.compressorRunning !== null;
  return {
    ...state,
    pressures,
    starts,
    compressor: sample.compressorRunning,
    countingSince: known ? state.countingSince ?? sample.time : null,
  };
}

/** Take one poll into account. */
export function checkHealth(previous: HealthState, sample: HealthSample, settings: HealthSettings): HealthResult {
  // the drop is measured against the readings before this one
  const verdicts: Partial<Record<HealthCheck, Verdict>> = { pressure_drop: pressureDrop(previous, sample, settings) };
  const state = remember(previous, sample);
  const active = { ...state.active };
  const seen = { ...state.seen };
  const raised: HealthIssue[] = [];
  const resolved: HealthIssue[] = [];

  verdicts.unit_silent = unitSilent(sample);
  verdicts.pressure_low = pressureLow(sample, settings);
  verdicts.pressure_high = pressureHigh(sample, settings);
  verdicts.circulation = circulation(sample, settings);
  verdicts.no_heat = noHeat(sample);
  verdicts.slow_heating = slowHeating(sample);
  verdicts.short_cycling = shortCycling(state, sample, settings);

  for (const check of HEALTH_CHECKS) {
    if (!settings.enabled[check]) {
      delete active[check];
      delete seen[check];
      continue;
    }
    // a silent unit sends old values: judge nothing else on them
    if (check !== 'unit_silent' && active.unit_silent) continue;
    const verdict = verdicts[check];
    if (!verdict) continue;
    const issue = active[check];
    if (issue) {
      if (verdict.ok === true) {
        delete active[check];
        delete seen[check];
        resolved.push({ ...issue, values: { ...issue.values, ...verdict.values } });
      } else if (Object.keys(verdict.values).length) {
        active[check] = { ...issue, values: { ...issue.values, ...verdict.values } };
      }
      continue;
    }
    if (verdict.hit === false) delete seen[check];
    if (verdict.hit !== true) continue;
    const since = seen[check] ?? sample.time;
    seen[check] = since;
    if (sample.time - since >= HEALTH_DELAY_MS[check]) {
      const raisedIssue: HealthIssue = {
        check, severity: HEALTH_SEVERITY[check], since: sample.time, values: verdict.values,
      };
      active[check] = raisedIssue;
      delete seen[check];
      raised.push(raisedIssue);
    }
  }
  return { state: { ...state, active, seen }, raised, resolved };
}

/** 'ok', or the worst severity among the problems raised. */
export function healthStatus(active: HealthState['active']): 'ok' | HealthSeverity {
  const issues = Object.values(active);
  if (issues.some((issue) => issue.severity === 'problem')) return 'problem';
  return issues.length ? 'warning' : 'ok';
}

/** The problems raised, worst first, then in the checks' order. */
export function activeIssues(active: HealthState['active']): HealthIssue[] {
  const issues = HEALTH_CHECKS.flatMap((check) => (active[check] ? [active[check]] : []));
  return [...issues.filter((issue) => issue.severity === 'problem'), ...issues.filter((issue) => issue.severity !== 'problem')];
}

const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);

/** Problems read back from the device store; anything malformed is left out. */
export function storedIssues(value: unknown): HealthState['active'] {
  if (typeof value !== 'object' || value === null) return {};
  const active: HealthState['active'] = {};
  for (const check of HEALTH_CHECKS) {
    const item = (value as Record<string, unknown>)[check];
    if (typeof item !== 'object' || item === null) continue;
    const { since, values } = item as Record<string, unknown>;
    if (!finite(since)) continue;
    const kept = typeof values === 'object' && values !== null
      ? Object.fromEntries(Object.entries(values).filter(([, number]) => finite(number))) as Record<string, number>
      : {};
    active[check] = {
      check, severity: HEALTH_SEVERITY[check], since, values: kept,
    };
  }
  return active;
}

/** Device settings read with the defaults for anything missing or out of range. */
export function healthSettings(settings: Record<string, unknown>): HealthSettings {
  const number = (key: string, fallback: number, min: number, max: number) => {
    const value = Number(settings[key]);
    return Number.isFinite(value) && value >= min && value <= max ? value : fallback;
  };
  const flag = (key: string) => settings[key] !== false;
  const pressure = flag('health_pressure');
  const heat = flag('health_heating');
  return {
    pressureMin: number('health_pressure_min', DEFAULT_HEALTH_SETTINGS.pressureMin, 0.1, 3),
    pressureMax: number('health_pressure_max', DEFAULT_HEALTH_SETTINGS.pressureMax, 1, 4),
    pressureDrop: number('health_pressure_drop', DEFAULT_HEALTH_SETTINGS.pressureDrop, 0.05, 2),
    flowMin: number('health_flow_min', DEFAULT_HEALTH_SETTINGS.flowMin, 0, 100),
    startsPerHour: number('health_starts_per_hour', DEFAULT_HEALTH_SETTINGS.startsPerHour, 1, 60),
    enabled: {
      unit_silent: flag('health_unit_silent'),
      pressure_low: pressure,
      pressure_drop: pressure,
      pressure_high: pressure,
      circulation: flag('health_circulation'),
      no_heat: heat,
      slow_heating: heat,
      short_cycling: flag('health_short_cycling'),
    },
  };
}
