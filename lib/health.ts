/*
 * Watching the heat pump for signs of trouble, from one poll to the next: pressure,
 * circulation, heat production, short cycling, a unit that stops reporting, the
 * refrigerant circuit (discharge temperature, signs of a refrigerant shortage), defrosts,
 * the backup heater; and over the days (see trends.ts), the slow drifts that announce a
 * fault: pressure, flow and COP going down.
 *
 * Everything here is pure: the device gives a sample and the state, and gets back the
 * new state with the problems raised and resolved. The texts are the device's job.
 */

import {
  compressorState, cycleStats, emptyCycleState, recordCycle, type CycleState,
} from './cycles.js';
import {
  copTrend, flowTrend, pressureTrend, type DaySummary,
} from './trends.js';
import type { Quantity } from './units.js';

/** The checks, in the order they are shown. */
export const HEALTH_CHECKS = [
  'unit_silent',
  'pressure_low',
  'pressure_drop',
  'pressure_high',
  'circulation',
  'no_heat',
  'slow_heating', 'dhw_cold',
  'short_cycling',
  'discharge_high',
  'refrigerant',
  'defrost_long',
  'defrost_frequent',
  'backup_heater',
  'pressure_trend',
  'flow_trend',
  'cop_trend',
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
  dhw_cold: 'warning',
  short_cycling: 'warning',
  discharge_high: 'warning',
  refrigerant: 'warning',
  defrost_long: 'warning',
  defrost_frequent: 'warning',
  backup_heater: 'warning',
  pressure_trend: 'warning',
  flow_trend: 'warning',
  cop_trend: 'warning',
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
  dhw_cold: { temperature: 'temperature', target: 'temperature' },
  short_cycling: {},
  discharge_high: { temperature: 'temperature', max: 'temperature' },
  refrigerant: {
    discharge: 'temperature', water: 'temperature', evaporator: 'temperature', outdoor: 'temperature', dischargeGap: 'temperature_delta', evaporatorGap: 'temperature_delta',
  },
  defrost_long: {},
  defrost_frequent: {},
  backup_heater: { outdoor: 'temperature', min: 'temperature' },
  pressure_trend: { perWeek: 'pressure', pressure: 'pressure', min: 'pressure' },
  flow_trend: { flow: 'flow', reference: 'flow' },
  cop_trend: { outdoor: 'temperature' },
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
  dhw_cold: 6 * 3_600_000,
  short_cycling: 0,
  discharge_high: 10 * 60_000,
  refrigerant: 60 * 60_000,
  // the checks below measure the duration themselves, or work on whole days
  defrost_long: 0,
  defrost_frequent: 0,
  backup_heater: 60 * 60_000,
  pressure_trend: 0,
  flow_trend: 0,
  cop_trend: 0,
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
/** Under the limit, short cycling is over only with this much of the window counted. */
export const STARTS_COUNTED_MS = 45 * 60_000;
/** Below this difference between outgoing and return water, no heat is made (°C). */
export const NO_HEAT_DELTA = 1;
/** The outgoing water must reach this close to its target for slow heating to end (°C). */
export const SLOW_HEATING_GAP = 5;
/**
 * The hot water tank is cold when it stays this far under its target (°C), more than the
 * unit's own restart differential; the warning ends within DHW_RECOVERED_GAP of it.
 */
export const DHW_COLD_GAP = 8;
export const DHW_RECOVERED_GAP = 3;
/** The discharge temperature must fall this far under the limit for the warning to end (°C). */
export const DISCHARGE_HYSTERESIS = 5;
/**
 * Signs of a refrigerant shortage, on a compressor that has run steadily for a while: the
 * gas leaves the compressor much hotter than the water it heats (high superheat), and the
 * outdoor coil runs much colder than the air (low suction pressure). Both at once.
 */
export const REFRIGERANT = {
  steadyMs: 15 * 60_000, dischargeGap: 50, evaporatorGap: 14, okDischargeGap: 40, okEvaporatorGap: 10,
} as const;
/** A defrost longer than this is not normal (most last 3 to 10 minutes). */
export const DEFROST_LONG_MS = 15 * 60_000;
/** Defrosts are counted over this long. */
export const DEFROST_WINDOW_MS = 2 * 3_600_000;
/** More defrosts than this within the window is too many, whatever the weather. */
export const DEFROSTS_PER_WINDOW = 4;
/** A long defrost is over once none has been seen for this long. */
export const DEFROST_CLEAR_MS = 3 * 3_600_000;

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
  /** °C */
  dischargeMax: number;
  /** °C: above it, the backup heater should not be needed. */
  backupOutdoorMin: number;
  /** Which checks run; a check turned off is dropped without a "resolved" event. */
  enabled: Readonly<Record<HealthCheck, boolean>>;
}

export const DEFAULT_HEALTH_SETTINGS: HealthSettings = {
  pressureMin: 1,
  pressureMax: 2.5,
  pressureDrop: 0.2,
  flowMin: 5,
  startsPerHour: 6,
  dischargeMax: 100,
  backupOutdoorMin: 5,
  // the refrigerant signs are experimental: off unless asked for
  enabled: Object.fromEntries(HEALTH_CHECKS.map((check) => [check, check !== 'refrigerant'])) as Record<HealthCheck, boolean>,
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
  /** Hz, to check the running flag against. */
  compressorFrequency?: number | null;
  /** Hot water is being made: its cycles are not counted. */
  dhw?: boolean;
  /**
   * The tank is being heated: the water goes to it, and the heating circuit's outlet probe
   * may stand in idle water.
   */
  toTank?: boolean;
  /** The hot water tank; null or absent: none, or nothing to expect of it now. */
  tank?: { on: boolean; scheduled: boolean; temperature: number | null; target: number | null } | null;
  /** Longest time between two polls of one series (ms). */
  maxGapMs?: number;
  defrosting: boolean | null;
  /** The unit cools: the heat checks do not apply. */
  cooling: boolean;
  waterOut: number | null;
  waterIn: number | null;
  waterTarget: number | null;
  /** °C */
  outdoor?: number | null;
  /** °C, refrigerant leaving the compressor. */
  discharge?: number | null;
  /** °C, outdoor coil. */
  evaporator?: number | null;
  backupHeater?: boolean | null;
  /** Finished days, oldest first (trends.ts), and today's date (YYYY-MM-DD). */
  history?: readonly DaySummary[];
  today?: string;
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
  /** Compressor starts and runs; kept in the device store. */
  cycles: CycleState;
  /** Since when the compressor runs without a stop or a defrost (ms), or null. */
  runningSince?: number | null;
  /** Recent defrosts: start and end (null while it runs), ms. */
  defrosts?: { start: number; end: number | null }[];
  /** Since when defrosts are counted (ms). */
  defrostCountingSince?: number | null;
}

export function emptyHealthState(): HealthState {
  return {
    active: {}, seen: {}, pressures: [], cycles: emptyCycleState(), runningSince: null, defrosts: [], defrostCountingSince: null,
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

/**
 * The same, for the heating circuit: false while the tank is heated, so that the checks of
 * the heating water wait and their delays start again (the tank has its own, dhw_cold).
 */
function heatingHouse(sample: HealthSample): boolean | null {
  return sample.toTank ? false : heating(sample);
}

function noHeat(sample: HealthSample): Verdict {
  const { waterOut, waterIn } = sample;
  const making = heatingHouse(sample);
  if (making === false) return { hit: false, ok: null, values: {} };
  if (making === null || waterOut === null || waterIn === null) return { hit: null, ok: null, values: {} };
  const delta = round(waterOut - waterIn, 1);
  return {
    hit: delta < NO_HEAT_DELTA, ok: delta >= NO_HEAT_DELTA * 2, values: { delta, minutes: HEALTH_DELAY_MS.no_heat / 60_000 },
  };
}

function slowHeating(sample: HealthSample): Verdict {
  const { waterOut, waterTarget } = sample;
  const making = heatingHouse(sample);
  if (making === false) return { hit: false, ok: null, values: {} };
  if (making === null || waterOut === null || waterTarget === null) return { hit: null, ok: null, values: {} };
  return {
    hit: waterOut < waterTarget - SLOW_HEATING_GAP,
    ok: waterOut >= waterTarget - 2,
    values: { temperature: waterOut, target: waterTarget, hours: HEALTH_DELAY_MS.slow_heating / 3_600_000 },
  };
}

function shortCycling(state: HealthState, sample: HealthSample, settings: HealthSettings): Verdict {
  const { starts, countedMs } = cycleStats(state.cycles, sample.time, STARTS_WINDOW_MS);
  const counted = countedMs >= STARTS_COUNTED_MS;
  if (starts > settings.startsPerHour) return { hit: true, ok: false, values: { starts, limit: settings.startsPerHour } };
  // under the limit, the problem keeps the count that raised it: a lower count (after a
  // restart or a long hot water run) would read "1 start, limit 6"
  return { hit: counted ? false : null, ok: counted ? true : null, values: {} };
}

function dhwCold({ tank }: HealthSample): Verdict {
  if (!tank) return { hit: null, ok: null, values: {} };
  // switched off, or heated at set hours only: a cold tank is expected
  if (!tank.on || tank.scheduled) return { hit: false, ok: true, values: {} };
  const { temperature, target } = tank;
  if (temperature === null || target === null) return { hit: null, ok: null, values: {} };
  return {
    hit: target - temperature >= DHW_COLD_GAP,
    ok: target - temperature <= DHW_RECOVERED_GAP,
    values: { temperature, target, hours: HEALTH_DELAY_MS.dhw_cold / 3_600_000 },
  };
}

function dischargeHigh({ discharge }: HealthSample, settings: HealthSettings): Verdict {
  if (discharge === null || discharge === undefined) return { hit: null, ok: null, values: {} };
  return {
    hit: discharge > settings.dischargeMax,
    ok: discharge <= settings.dischargeMax - DISCHARGE_HYSTERESIS,
    values: { temperature: discharge, max: settings.dischargeMax },
  };
}

function refrigerant(state: HealthState, sample: HealthSample): Verdict {
  const {
    discharge, evaporator, outdoor, waterOut,
  } = sample;
  const making = heatingHouse(sample);
  const steady = making === true && state.runningSince !== null && state.runningSince !== undefined
    && sample.time - state.runningSince >= REFRIGERANT.steadyMs;
  if (!steady || discharge == null || evaporator == null || outdoor == null || waterOut === null) {
    return { hit: making === false ? false : null, ok: null, values: {} };
  }
  const dischargeGap = round(discharge - waterOut, 0);
  const evaporatorGap = round(outdoor - evaporator, 0);
  return {
    hit: dischargeGap >= REFRIGERANT.dischargeGap && evaporatorGap >= REFRIGERANT.evaporatorGap,
    ok: dischargeGap < REFRIGERANT.okDischargeGap || evaporatorGap < REFRIGERANT.okEvaporatorGap,
    values: {
      discharge, water: waterOut, dischargeGap, evaporator, outdoor, evaporatorGap,
    },
  };
}

function defrostLong(state: HealthState, sample: HealthSample): Verdict {
  const defrosts = state.defrosts ?? [];
  const current = defrosts.find((item) => item.end === null);
  if (sample.defrosting === null) return { hit: null, ok: null, values: {} };
  const longest = defrosts
    .filter((item) => sample.time - (item.end ?? sample.time) < DEFROST_CLEAR_MS)
    .reduce((max, item) => Math.max(max, (item.end ?? sample.time) - item.start), 0);
  const minutes = Math.round(longest / 60_000);
  if (sample.defrosting && current) {
    const running = sample.time - current.start;
    return { hit: running > DEFROST_LONG_MS, ok: false, values: { minutes: Math.round(running / 60_000), limit: DEFROST_LONG_MS / 60_000 } };
  }
  return { hit: false, ok: longest <= DEFROST_LONG_MS, values: { minutes, limit: DEFROST_LONG_MS / 60_000 } };
}

function defrostFrequent(state: HealthState, sample: HealthSample): Verdict {
  if (sample.defrosting === null) return { hit: null, ok: null, values: {} };
  const count = (state.defrosts ?? []).filter((item) => sample.time - item.start < DEFROST_WINDOW_MS).length;
  const counted = state.defrostCountingSince != null && sample.time - state.defrostCountingSince >= DEFROST_WINDOW_MS;
  const values = { count, limit: DEFROSTS_PER_WINDOW, hours: DEFROST_WINDOW_MS / 3_600_000 };
  if (count > DEFROSTS_PER_WINDOW) return { hit: true, ok: false, values };
  return { hit: counted ? false : null, ok: counted ? count <= DEFROSTS_PER_WINDOW / 2 : null, values };
}

function backupHeater(sample: HealthSample, settings: HealthSettings): Verdict {
  const { backupHeater: running, outdoor } = sample;
  if (running === null || running === undefined) return { hit: null, ok: null, values: {} };
  if (!running) return { hit: false, ok: true, values: {} };
  if (outdoor === null || outdoor === undefined) return { hit: null, ok: null, values: {} };
  return {
    hit: outdoor >= settings.backupOutdoorMin,
    ok: outdoor < settings.backupOutdoorMin - 2,
    values: { outdoor, min: settings.backupOutdoorMin, minutes: HEALTH_DELAY_MS.backup_heater / 60_000 },
  };
}

/** A trend's verdict, or nothing when the sample carries no history. */
function trend(sample: HealthSample, judge: (history: readonly DaySummary[], today: string) => Verdict): Verdict {
  if (!sample.history || !sample.today) return { hit: null, ok: null, values: {} };
  return judge(sample.history, sample.today);
}

/** Remember this poll's pressure and compressor state; forget what is too old. */
function remember(state: HealthState, sample: HealthSample): HealthState {
  const pressures = state.pressures.filter((item) => sample.time - item.time <= PRESSURE_WINDOW_MS && item.time < sample.time);
  if (sample.pressure !== null) pressures.push({ time: sample.time, pressure: sample.pressure, waterIn: sample.waterIn });

  // a silent unit sends old values: they say nothing about its cycles
  const cycles = recordCycle(state.cycles, {
    time: sample.time,
    running: state.active.unit_silent ? null : compressorState(sample.compressorRunning, sample.compressorFrequency ?? null),
    excluded: sample.defrosting === true || sample.dhw === true,
    maxGapMs: sample.maxGapMs,
  });

  // a run without a stop or a defrost, for the refrigerant signs
  const making = heating(sample);
  let runningSince: number | null = null;
  if (making === true) runningSince = state.runningSince ?? sample.time;
  else if (making === null && sample.defrosting !== true) runningSince = state.runningSince ?? null;

  const previous = state.defrosts ?? [];
  let defrosts = previous.filter((item) => item.end === null
    || sample.time - item.end < Math.max(DEFROST_WINDOW_MS, DEFROST_CLEAR_MS));
  if (sample.defrosting === true && !defrosts.some((item) => item.end === null)) {
    // a defrost seen at the first poll may have started earlier: counted, not timed from here
    defrosts = [...defrosts, { start: sample.time, end: null }];
  } else if (sample.defrosting === false) {
    defrosts = defrosts.map((item) => (item.end === null ? { ...item, end: sample.time } : item));
  }
  const defrostKnown = sample.defrosting !== null;
  return {
    ...state,
    pressures,
    cycles,
    runningSince,
    defrosts,
    defrostCountingSince: defrostKnown ? state.defrostCountingSince ?? sample.time : null,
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
  verdicts.dhw_cold = dhwCold(sample);
  verdicts.short_cycling = shortCycling(state, sample, settings);
  verdicts.discharge_high = dischargeHigh(sample, settings);
  verdicts.refrigerant = refrigerant(previous, sample);
  verdicts.defrost_long = defrostLong(state, sample);
  verdicts.defrost_frequent = defrostFrequent(state, sample);
  verdicts.backup_heater = backupHeater(sample, settings);
  verdicts.pressure_trend = trend(sample, (history, today) => pressureTrend(history, today, settings.pressureMin));
  verdicts.flow_trend = trend(sample, flowTrend);
  verdicts.cop_trend = trend(sample, copTrend);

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
  const compressor = flag('health_compressor');
  const trends = flag('health_trends');
  return {
    pressureMin: number('health_pressure_min', DEFAULT_HEALTH_SETTINGS.pressureMin, 0.1, 3),
    pressureMax: number('health_pressure_max', DEFAULT_HEALTH_SETTINGS.pressureMax, 1, 4),
    pressureDrop: number('health_pressure_drop', DEFAULT_HEALTH_SETTINGS.pressureDrop, 0.05, 2),
    flowMin: number('health_flow_min', DEFAULT_HEALTH_SETTINGS.flowMin, 0, 100),
    startsPerHour: number('health_starts_per_hour', DEFAULT_HEALTH_SETTINGS.startsPerHour, 1, 60),
    dischargeMax: number('health_discharge_max', DEFAULT_HEALTH_SETTINGS.dischargeMax, 60, 130),
    backupOutdoorMin: number('health_backup_outdoor', DEFAULT_HEALTH_SETTINGS.backupOutdoorMin, -20, 20),
    enabled: {
      unit_silent: flag('health_unit_silent'),
      pressure_low: pressure,
      pressure_drop: pressure,
      pressure_high: pressure,
      circulation: flag('health_circulation'),
      no_heat: heat,
      slow_heating: heat,
      short_cycling: flag('health_short_cycling'),
      dhw_cold: flag('health_dhw_cold'),
      discharge_high: compressor,
      defrost_long: compressor,
      defrost_frequent: compressor,
      // experimental: off unless asked for
      refrigerant: settings.health_refrigerant === true,
      backup_heater: flag('health_backup_heater'),
      pressure_trend: trends && pressure,
      flow_trend: trends && flag('health_circulation'),
      cop_trend: trends,
    },
  };
}
