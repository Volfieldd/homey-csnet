/*
 * Watching the heat pump for signs of trouble, from one poll to the next: pressure,
 * circulation, heat production, short cycling, a unit that stops reporting, the
 * refrigerant circuit (discharge temperature, signs of a refrigerant shortage), defrosts,
 * the backup heater; and over the days (see trends.ts), the slow drifts that announce a
 * fault: pressure, flow and COP going down.
 *
 * Levels: 1 intervention soon (native alarms only, see monitoring/events.ts), 2 anomaly to
 * check, 3 for the next maintenance visit, 4 observation. Levels 1 to 3 are active
 * problems (`active`); level 4 is kept apart (`observations`), for the history only.
 *
 * Nothing is judged on missing, stale or carried-over readings, no timer survives a hole
 * in the readings, and nothing raised ends because the data stopped.
 *
 * Everything here is pure: the device gives a sample and the state, and gets back the
 * new state with the problems raised and resolved. The texts are the device's job.
 */

import {
  compressorState, cycleStats, DEFAULT_MAX_GAP_MS, emptyCycleState, recordCycle, type CycleState,
} from './cycles.js';
import type {
  Confidence, IdentificationStatus, ModelProfile, RuleOrigin,
} from './manufacturer/types.js';
import type { ReferenceRestarts } from './monitoring/interventions.js';
import {
  copTrend, flowTrend, median, pressureTrend, type DaySummary,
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
  circulation: { flow: 'flow', min: 'flow', max: 'flow' },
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

/** How long an anomaly must last before it is raised (ms); observations: see each check. */
export const HEALTH_DELAY_MS: Readonly<Record<HealthCheck, number>> = {
  unit_silent: 0,
  // two readings at least a minute apart
  pressure_low: 60_000,
  // measured on the median of the last 10 minutes
  pressure_drop: 0,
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

/** The unit is silent (an observation) when CSNet has not heard from it for this long. */
export const SILENT_AFTER_MS = 30 * 60_000;
/** A silence this long is a confirmed loss of the service: the readings of a whole period are gone. */
export const SILENT_LOSS_MS = 2 * 3_600_000;
/** Older than this, what CSNet gives is not a fresh reading: nothing is judged on it. */
export const STALE_CONTACT_MS = 10 * 60_000;

/** Pressure readings kept to find a drop. */
export const PRESSURE_WINDOW_MS = 3 * 3_600_000;
/** The last minutes, whose median is compared with the earlier readings. */
export const PRESSURE_RECENT_MS = 10 * 60_000;
/** A drop is only looked for once the usable readings cover this long. */
export const PRESSURE_MIN_COVERAGE_MS = 60 * 60_000;
/** Pressures are compared at water temperatures this close (K): water expands as it warms. */
export const PRESSURE_SAME_TEMPERATURE = 3;
/** And at pump speeds this close (points of %). */
export const PRESSURE_SAME_PUMP_SPEED = 15;
/** A reading this far from the median of the others is left out (bar). */
export const PRESSURE_OUTLIER = 0.3;
/** After a change of mode, pump state or a defrost, readings are left out this long. */
export const TRANSITION_MS = 5 * 60_000;
/** A fall this large within PRESSURE_FALL_WITHIN_MS is an anomaly to check now (bar). */
export const PRESSURE_FALL = 0.5;
export const PRESSURE_FALL_WITHIN_MS = 60 * 60_000;
/** A stretch this far above the usual pressure is a brief rise, not where a fall starts (bar). */
export const PRESSURE_BRIEF_RISE = 0.2;
/** A pressure that moved no more than this for this long has stabilised. */
export const PRESSURE_STABLE_AMPLITUDE = 0.1;
export const PRESSURE_STABLE_MS = 60 * 60_000;
/** The safety valve of a heating circuit opens near this pressure (bar). */
export const PRESSURE_SIGNAL_BAR = 3;
export const PRESSURE_HYSTERESIS = 0.05;

/** Heating is established after this long with the pump and the compressor on. */
export const ESTABLISHED_MS = 5 * 60_000;

/** Repeated episodes of a check within this window make a level 3 problem. */
export const EPISODE_WINDOW_MS = 7 * 86_400_000;
/** An episode that starts sooner than this after the last one ended continues it. */
export const EPISODE_GAP_MS = 60 * 60_000;
export const RECURRENCE: Readonly<Partial<Record<HealthCheck, number>>> = {
  pressure_drop: 2, circulation: 3, discharge_high: 3, defrost_long: 3, defrost_frequent: 3,
};

/** Compressor starts are counted over this long. */
export const STARTS_WINDOW_MS = 60 * 60_000;
/** Under the limit, short cycling is over only with this much of the window counted. */
export const STARTS_COUNTED_MS = 45 * 60_000;
/** And only once the count has stayed two thirds of the limit or less for this long. */
export const STARTS_CLEAR_MS = 15 * 60_000;
/**
 * Short runs, many starts, two hours in a row. Defaults: the starts per hour, the median
 * run and the days are settings of the device.
 */
export const SHORT_CYCLES = {
  startsPerHour: 4, hours: 2, countedMs: 50 * 60_000, medianRunMinutes: 10, runs: 6, days: 3, withinDays: 14,
} as const;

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
/** A defrost does not stop the timers of the heat checks, up to this long. */
const DEFROST_PAUSE_MS = 20 * 60_000;

/**
 * The reference (lib/manufacturer/references.ts) behind each check without a model figure:
 * rules of the application, not requirements of Hitachi.
 */
export const RULE_REFERENCES: Readonly<Record<HealthCheck, string>> = {
  unit_silent: 'app.unit_silent.minutes',
  pressure_low: 'app.pressure_low.min',
  pressure_drop: 'app.pressure_drop.drop',
  pressure_high: 'app.pressure_high.max',
  circulation: 'app.circulation.flow_min',
  no_heat: 'app.no_heat.delta',
  slow_heating: 'app.slow_heating.gap',
  dhw_cold: 'app.dhw_cold.gap',
  short_cycling: 'app.short_cycling.starts',
  discharge_high: 'app.discharge_high.max',
  refrigerant: 'app.refrigerant.discharge_gap',
  defrost_long: 'app.defrost_long.minutes',
  defrost_frequent: 'app.defrost_frequent.count',
  backup_heater: 'app.backup_heater.outdoor',
  pressure_trend: 'app.pressure_trend.slope',
  flow_trend: 'app.flow_trend.drop',
  cop_trend: 'app.cop_trend.drop',
};

export interface HealthSettings {
  /** bar */
  pressureMin: number;
  /** bar */
  pressureMax: number;
  /** bar */
  pressureDrop: number;
  /** L/min */
  flowMin: number;
  startsPerHour: number;
  /** Short cycling over two hours: starts in each of them, median run (min), and days of it in 14 for a warning. */
  shortRunStarts?: number;
  shortRunMinutes?: number;
  shortRunDays?: number;
  /** °C */
  dischargeMax: number;
  /** °C: above it, the backup heater should not be needed. */
  backupOutdoorMin: number;
  /** Which checks run; a check turned off is dropped without a "resolved" event. */
  enabled: Readonly<Record<HealthCheck, boolean>>;
  /** The model's figures; used only with `identification` 'confirmed'. */
  profile?: ModelProfile | null;
  identification?: IdentificationStatus | null;
}

export const DEFAULT_HEALTH_SETTINGS: HealthSettings = {
  pressureMin: 1,
  pressureMax: 2.5,
  pressureDrop: 0.2,
  flowMin: 5,
  startsPerHour: 6,
  shortRunStarts: SHORT_CYCLES.startsPerHour,
  shortRunMinutes: SHORT_CYCLES.medianRunMinutes,
  shortRunDays: SHORT_CYCLES.days,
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
  /** 'carried_over' or 'silent': the readings are not of this poll. */
  dataQuality?: 'ok' | 'carried_over' | 'silent' | null;
  /** bar */
  pressure: number | null;
  /** L/min */
  flow: number | null;
  pumpRunning: boolean | null;
  /** %, as the unit reports it. */
  pumpSpeed?: number | null;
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
  /** Longest time between two polls of one series (ms); a longer hole restarts the timers. */
  maxGapMs?: number;
  /** The reading interval (ms); worked out from maxGapMs when absent. */
  pollMs?: number;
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
  /** As in the settings; the sample's wins. */
  profile?: ModelProfile | null;
  identification?: IdentificationStatus | null;
  /** Interventions declared, after which references are built anew. */
  restarts?: ReferenceRestarts;
}

export type HealthLevel = 1 | 2 | 3 | 4;

/** How an episode ended. */
export type HealthResolution = 'recovered' | 'stabilised' | 'quiet' | 'manual';

/** A problem or an observation, with the values its text shows. */
export interface HealthIssue {
  check: HealthCheck;
  severity: HealthSeverity;
  /** When it was raised (ms). */
  since: number;
  values: Record<string, number>;
  level?: HealthLevel;
  origin?: RuleOrigin;
  confidence?: Confidence;
  /** A Reference id: of the model's profile, or 'app.<check>'. */
  reference?: string;
  /** 'flow_below_min', 'flow_high', 'zero_flow', 'flow_protection', 'starts_limit', 'short_runs', 'short_cycle_days'. */
  variant?: string;
  /** Set on what is resolved or ended. */
  resolution?: HealthResolution;
}

/** One stretch during which a condition held. */
export interface Episode {
  start: number;
  /** null while it lasts. */
  end: number | null;
  /** pressure_drop: the pressure before the fall. */
  reference?: number;
}

export interface PressureReading {
  time: number;
  pressure: number;
  waterIn: number | null;
  mode?: 'space' | 'dhw' | 'cooling';
  pump?: boolean | null;
  speed?: number | null;
  /** Just after a change, or during a defrost: not compared. */
  transition?: boolean;
}

interface Timer {
  since: number;
  last: number;
}

export interface HealthState {
  /** Problems (levels 1 to 3) raised and not resolved yet; kept in the device store. */
  active: Partial<Record<HealthCheck, HealthIssue>>;
  /** Level 4: for the history only. */
  observations: Partial<Record<HealthCheck, HealthIssue>>;
  /** Confirmation and return timers. */
  timers: Record<string, Timer>;
  /** Recent pressures with what they are compared on. */
  pressures: PressureReading[];
  /** Compressor starts and runs; kept in the device store. */
  cycles: CycleState;
  /** Since when the compressor runs without a stop or a defrost (ms), or null. */
  runningSince?: number | null;
  /** Recent defrosts: start and end (null while it runs), ms. */
  defrosts?: { start: number; end: number | null }[];
  /** Since when defrosts are counted (ms). */
  defrostCountingSince?: number | null;
  /** The episodes of the last EPISODE_WINDOW_MS. */
  episodes: Partial<Record<HealthCheck, Episode[]>>;
  /** Days (YYYY-MM-DD) on which short runs were seen. */
  cycleDays: string[];
  /** Pressures before this are not a reference any more. */
  referenceFrom: number | null;
  /** The previous poll (ms). */
  lastTime: number | null;
  /** The last mode and pump state, and when they changed. */
  operation: { mode: string; pump: boolean | null; defrost: boolean; changedAt: number | null } | null;
  /** Since when heating runs with the pump on (ms). */
  establishedSince: number | null;
}

export function emptyHealthState(): HealthState {
  return {
    active: {},
    observations: {},
    timers: {},
    pressures: [],
    cycles: emptyCycleState(),
    runningSince: null,
    defrosts: [],
    defrostCountingSince: null,
    episodes: {},
    cycleDays: [],
    referenceFrom: null,
    lastTime: null,
    operation: null,
    establishedSince: null,
  };
}

export interface HealthResult {
  state: HealthState;
  /** New problems (levels 1 to 3). */
  raised: HealthIssue[];
  resolved: HealthIssue[];
  /** Problems already active whose level rose (3 to 2). */
  aggravated: HealthIssue[];
  /** New observations (level 4): for the history only. */
  observed: HealthIssue[];
  observationsEnded: HealthIssue[];
  /** The checks whose problem or observation had a reading this poll. */
  measured: HealthCheck[];
  /**
   * The checks whose condition this reading met: not a clear delay, a hysteresis, or a
   * problem held for its repetition over several days.
   */
  met: HealthCheck[];
  /** Conditions met and still in their confirmation delay: not raised, not observed. */
  candidates: HealthIssue[];
  /** The checks whose confirmation delay runs, this poll or paused. */
  pending: HealthCheck[];
  /** false: this poll carried no fresh reading of the unit. */
  fresh: boolean;
}

/** The level of a problem, also for one stored before levels existed. */
export function levelOf(issue: HealthIssue): HealthLevel {
  return issue.level ?? (issue.severity === 'problem' ? 2 : 3);
}

const severityOf = (level: HealthLevel): HealthSeverity => (level <= 2 ? 'problem' : 'warning');

/** What a tier of a check says about this poll. `hit`, `ok`: null when it cannot tell. */
interface Tier {
  hit: boolean | null;
  ok: boolean | null;
  values: Record<string, number>;
  level?: HealthLevel;
  /** How long `hit` must hold; `ok` likewise with `clear`. */
  delay?: number;
  clear?: number;
  origin?: RuleOrigin;
  confidence?: Confidence;
  reference?: string;
  variant?: string;
  resolution?: HealthResolution;
  /** Whether this reading met the condition, when `hit` holds for longer than it. */
  met?: boolean;
}

/** `issue`: the problem (levels 1 to 3); `watch`: the observation (level 4). */
interface Verdict {
  issue?: Tier;
  watch?: Tier;
}

const round = (value: number, decimals = 2) => Math.round(value * 10 ** decimals) / 10 ** decimals;
/** Differences of pressures and flows carry floating point noise. */
const clean = (value: number) => round(value, 6);
const atLeast = (value: number, limit: number) => clean(value - limit) >= 0;
const under = (value: number, limit: number) => clean(value - limit) < 0;
const over = (value: number, limit: number) => clean(value - limit) > 0;

const UNKNOWN: Tier = { hit: null, ok: null, values: {} };

/** The model's figures, only once the model is confirmed. */
function confirmedProfile(sample: HealthSample, settings: HealthSettings): ModelProfile | null {
  const profile = sample.profile ?? settings.profile;
  const identification = sample.identification ?? settings.identification;
  return profile && !profile.generic && identification === 'confirmed' ? profile : null;
}

/** Whether the readings of this poll are not of the unit as it is now. */
function stale(sample: HealthSample): boolean {
  if (sample.dataQuality === 'carried_over' || sample.dataQuality === 'silent') return true;
  return sample.lastContact !== null && sample.time - sample.lastContact > STALE_CONTACT_MS;
}

const maxGap = (sample: HealthSample) => sample.maxGapMs ?? DEFAULT_MAX_GAP_MS;

function pollInterval(sample: HealthSample): number {
  if (sample.pollMs) return sample.pollMs;
  const gap = maxGap(sample);
  // the device allows one and a half intervals and 5 s between two polls of a series
  return gap > DEFAULT_MAX_GAP_MS ? (gap - 5_000) / 1.5 : 60_000;
}

function unitSilent(sample: HealthSample): Verdict {
  if (sample.lastContact === null) return { issue: UNKNOWN, watch: UNKNOWN };
  const age = sample.time - sample.lastContact;
  const values = { minutes: Math.max(0, Math.round(age / 60_000)) };
  const tier: Omit<Tier, 'hit' | 'ok'> = {
    values, origin: 'DATA_QUALITY', confidence: 'high', reference: RULE_REFERENCES.unit_silent,
  };
  const ok = age <= SILENT_AFTER_MS;
  return {
    issue: {
      ...tier, hit: age >= SILENT_LOSS_MS, ok, level: 2, reference: 'app.unit_silent.loss',
    },
    watch: { ...tier, hit: age > SILENT_AFTER_MS, ok },
  };
}

function pressureLow({ pressure }: HealthSample, settings: HealthSettings): Verdict {
  if (pressure === null) return { issue: UNKNOWN };
  return {
    issue: {
      hit: under(pressure, settings.pressureMin),
      ok: atLeast(pressure, settings.pressureMin + PRESSURE_HYSTERESIS),
      values: { pressure, min: settings.pressureMin },
      level: 2,
      clear: 5 * 60_000,
      origin: 'APPLICATION_HEURISTIC',
      confidence: 'high',
      reference: RULE_REFERENCES.pressure_low,
    },
  };
}

function pressureHigh(state: HealthState, sample: HealthSample, settings: HealthSettings): Verdict {
  const { pressure, time } = sample;
  if (pressure === null) return { issue: UNKNOWN, watch: UNKNOWN };
  const profile = confirmedProfile(sample, settings);
  const valve = profile?.limits.safetyValveBar ?? null;
  const signal = valve ?? PRESSURE_SIGNAL_BAR;
  const raised = state.active.pressure_high;
  // a warning stored before levels existed was about the maximum of the settings
  const limit = raised && raised.level === undefined ? settings.pressureMax : signal;
  const hit = atLeast(pressure, signal);
  const confirmed = hit && raised !== undefined && time - raised.since >= 60_000;
  return {
    issue: {
      // signalled at once; confirmed by a second reading a minute later
      hit,
      ok: clean(pressure - (limit - PRESSURE_HYSTERESIS)) <= 0,
      values: hit ? { pressure, max: signal, confirmed: confirmed || raised?.values.confirmed ? 1 : 0 } : { pressure },
      level: 2,
      delay: 0,
      clear: PRESSURE_RECENT_MS,
      origin: valve === null ? 'APPLICATION_HEURISTIC' : 'MANUFACTURER_OPERATING_RANGE',
      confidence: confirmed || raised?.values.confirmed ? 'high' : 'medium',
      reference: (valve === null ? undefined : profile?.references.safetyValveBar) ?? 'app.pressure_high.signal',
    },
    watch: {
      hit: over(pressure, settings.pressureMax),
      ok: clean(pressure - (settings.pressureMax - PRESSURE_HYSTERESIS)) <= 0,
      values: { pressure, max: settings.pressureMax },
      delay: HEALTH_DELAY_MS.pressure_high,
      clear: PRESSURE_RECENT_MS,
      origin: 'APPLICATION_HEURISTIC',
      confidence: 'high',
      reference: RULE_REFERENCES.pressure_high,
    },
  };
}

const modeOf = (sample: HealthSample): 'space' | 'dhw' | 'cooling' => {
  if (sample.dhw) return 'dhw';
  return sample.cooling ? 'cooling' : 'space';
};

/** Whether an earlier pressure was read in the same circumstances as this poll. */
function comparable(item: PressureReading, sample: HealthSample): boolean {
  if (item.transition) return false;
  if (item.mode !== undefined && item.mode !== modeOf(sample)) return false;
  if (item.pump !== undefined && item.pump !== sample.pumpRunning) return false;
  if (typeof item.speed === 'number' && typeof sample.pumpSpeed === 'number'
    && Math.abs(item.speed - sample.pumpSpeed) > PRESSURE_SAME_PUMP_SPEED) return false;
  // a unit without a return temperature has none on both sides
  if (item.waterIn === null || sample.waterIn === null) return item.waterIn === sample.waterIn;
  return Math.abs(item.waterIn - sample.waterIn) <= PRESSURE_SAME_TEMPERATURE;
}

/** The time usable readings stand for: the intervals between them, holes left out. */
function coverage(readings: readonly PressureReading[], gap: number): number {
  return readings.reduce((sum, item, index) => {
    const step = index ? item.time - readings[index - 1]!.time : 0;
    return step <= gap ? sum + step : sum;
  }, 0);
}

/** The median without the outliers. */
function steadyMedian(values: readonly number[]): number | null {
  const middle = median(values);
  if (middle === null) return null;
  const kept = values.filter((value) => Math.abs(value - middle) <= PRESSURE_OUTLIER);
  return clean(median(kept.length ? kept : values)!);
}

/**
 * The median of the comparable readings before the last 10 minutes, or null when they do
 * not cover long enough to tell.
 */
export function pressureReference(state: HealthState, sample: HealthSample): number | null {
  const usable = state.pressures.filter((item) => sample.time - item.time > PRESSURE_RECENT_MS
    && sample.time - item.time <= PRESSURE_WINDOW_MS
    && item.time >= (state.referenceFrom ?? 0)
    && comparable(item, sample));
  if (coverage(usable, maxGap(sample)) < PRESSURE_MIN_COVERAGE_MS) return null;
  return steadyMedian(usable.map((item) => item.pressure));
}

/** The median of the last 10 minutes, on readings spanning 5 minutes at least. */
function recentPressure(state: HealthState, sample: HealthSample): number | null {
  if (state.pressures[state.pressures.length - 1]?.transition) return null;
  const recent = state.pressures.filter((item) => sample.time - item.time <= PRESSURE_RECENT_MS && comparable(item, sample));
  if (recent.length < 2 || recent[recent.length - 1]!.time - recent[0]!.time < PRESSURE_RECENT_MS / 2) return null;
  return clean(median(recent.map((item) => item.pressure))!);
}

/**
 * Whether the pressure was still PRESSURE_FALL higher within the last hour: the median of
 * a 10 minute stretch, not above the usual level (a brief rise is not a fall).
 */
function fellWithinAnHour(state: HealthState, sample: HealthSample, recent: number, reference: number, fall: number): boolean {
  const earlier = state.pressures.filter((item) => sample.time - item.time > PRESSURE_RECENT_MS
    && sample.time - item.time <= PRESSURE_FALL_WITHIN_MS + PRESSURE_RECENT_MS
    && item.time >= (state.referenceFrom ?? 0)
    && comparable(item, sample));
  return earlier.some((end) => {
    const block = earlier.filter((item) => item.time <= end.time && end.time - item.time <= PRESSURE_RECENT_MS);
    if (block.length < 2) return false;
    const level = median(block.map((item) => item.pressure))!;
    return atLeast(level - recent, fall) && atLeast(reference + PRESSURE_BRIEF_RISE, level);
  });
}

/** Whether the pressure has stayed in its range and nearly still for an hour. */
function stabilised(state: HealthState, sample: HealthSample, settings: HealthSettings): boolean {
  const last = state.pressures.filter((item) => sample.time - item.time <= PRESSURE_STABLE_MS);
  if (coverage(last, maxGap(sample)) < PRESSURE_STABLE_MS) return false;
  const values = last.map((item) => item.pressure);
  const low = Math.min(...values);
  const high = Math.max(...values);
  return atLeast(PRESSURE_STABLE_AMPLITUDE, high - low) && atLeast(low, settings.pressureMin) && atLeast(settings.pressureMax, high);
}

/** A fall of the water pressure: nothing tells here whether water is lost. */
function pressureDrop(state: HealthState, sample: HealthSample, settings: HealthSettings): Verdict {
  if (sample.pressure === null) return { issue: UNKNOWN, watch: UNKNOWN };
  const episodes = state.episodes.pressure_drop ?? [];
  const last = episodes[episodes.length - 1];
  const open = last && last.end === null ? last.reference : undefined;
  const recent = recentPressure(state, sample);
  const reference = open ?? pressureReference(state, sample);
  const tier: Omit<Tier, 'hit' | 'ok' | 'values'> = {
    origin: 'STATISTICAL_DEVIATION',
    confidence: sample.waterIn === null ? 'low' : 'medium',
    reference: RULE_REFERENCES.pressure_drop,
    delay: 0,
    clear: 0,
  };
  // stillness can be told whatever the pump and the water do
  const still = open !== undefined && stabilised(state, sample, settings);
  let resolution: HealthResolution | undefined;
  if (open !== undefined && recent !== null && atLeast(recent, open - settings.pressureDrop / 2)) resolution = 'recovered';
  else if (still) resolution = 'stabilised';
  if (recent === null || reference === null) {
    const unknown: Tier = {
      ...tier, hit: null, ok: resolution ? true : null, values: {}, resolution,
    };
    return { issue: { ...unknown, level: 2 }, watch: unknown };
  }
  const drop = round(reference - recent);
  const values = { pressure: round(recent), reference: round(reference), drop };
  const limit = Math.max(PRESSURE_FALL, settings.pressureDrop);
  const sudden = resolution === undefined && atLeast(drop, limit) && fellWithinAnHour(state, sample, recent, reference, limit);
  const common = {
    ...tier, ok: resolution !== undefined, values, resolution,
  };
  return {
    issue: {
      ...common, hit: sudden, level: 2, reference: 'app.pressure_fall.drop',
    },
    watch: { ...common, hit: resolution === undefined && atLeast(drop, settings.pressureDrop) },
  };
}

/**
 * The water flow while circulation is asked for. Without a confirmed model: under the
 * minimum of the settings. With one, in established space heating: its own minimum,
 * maximum and protection figures. The unit's alarms are never worked out here.
 */
function circulation(state: HealthState, sample: HealthSample, settings: HealthSettings): Verdict {
  const running = sample.pumpRunning ?? sample.compressorRunning;
  const { flow } = sample;
  if (running === null || flow === null) return { issue: UNKNOWN, watch: UNKNOWN };
  const profile = confirmedProfile(sample, settings);
  const established = state.establishedSince !== null && sample.time - state.establishedSince >= ESTABLISHED_MS;
  const protection = established ? profile?.limits.flowProtectionLpm ?? null : null;
  const threshold = protection !== null && protection > settings.flowMin ? protection : settings.flowMin;
  const byProtection = threshold !== settings.flowMin;
  // a problem raised on the protection figure ends above that figure, not above the setting
  const raised = state.active.circulation;
  const min = raised?.variant === 'flow_protection' ? Math.max(threshold, raised.values.min ?? 0) : threshold;
  const zero = profile !== null && running && flow === 0 && sample.dhw !== true && sample.defrosting !== true;
  const issue: Tier = {
    hit: running ? under(flow, threshold) || zero : false,
    ok: running ? atLeast(flow, min) && flow > 0 : null,
    values: { flow, min },
    level: 2,
    delay: HEALTH_DELAY_MS.circulation,
    origin: byProtection ? 'MANUFACTURER_PROTECTION' : 'APPLICATION_HEURISTIC',
    confidence: 'high',
    reference: (byProtection ? profile?.references.flowProtectionLpm : undefined) ?? RULE_REFERENCES.circulation,
    variant: byProtection ? 'flow_protection' : undefined,
  };
  // zero with the pump asked to run: confirmed by the next reading
  if (zero) {
    issue.delay = 1;
    issue.variant = 'zero_flow';
  }
  if (profile === null) return { issue };

  const { flowMinLpm: technical, flowMaxLpm: max } = profile.limits;
  const watch: Tier = {
    hit: false, ok: null, values: { flow }, delay: HEALTH_DELAY_MS.circulation, origin: 'MANUFACTURER_OPERATING_RANGE', confidence: 'high',
  };
  if (zero) {
    return {
      issue,
      watch: {
        ...watch, hit: true, ok: false, values: { flow, min: technical ?? threshold }, delay: 0, variant: 'zero_flow', reference: RULE_REFERENCES.circulation,
      },
    };
  }
  if (!established) return { issue, watch };
  const low = technical !== null && under(flow, technical);
  const high = max !== null && over(flow, max);
  watch.hit = low || high;
  watch.ok = (technical === null || atLeast(flow, technical)) && (max === null || atLeast(max, flow));
  if (high) {
    watch.values = { flow, max: max! };
    watch.variant = 'flow_high';
    watch.reference = profile.references.flowMaxLpm;
  } else if (low) {
    watch.values = { flow, min: technical! };
    watch.variant = 'flow_below_min';
    watch.reference = profile.references.flowMinLpm;
  }
  return { issue, watch };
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

/** A plain application rule, raised as a problem of `level`. */
function rule(check: HealthCheck, level: HealthLevel, tier: Pick<Tier, 'hit' | 'ok' | 'values'> & Partial<Tier>): Tier {
  return {
    level, delay: HEALTH_DELAY_MS[check], origin: 'APPLICATION_HEURISTIC', confidence: 'medium', reference: RULE_REFERENCES[check], ...tier,
  };
}

function noHeat(sample: HealthSample): Verdict {
  const { waterOut, waterIn } = sample;
  const making = heatingHouse(sample);
  if (making === false) return { issue: { hit: false, ok: null, values: {} } };
  if (making === null || waterOut === null || waterIn === null) return { issue: UNKNOWN };
  const delta = round(waterOut - waterIn, 1);
  return {
    issue: rule('no_heat', 2, {
      hit: delta < NO_HEAT_DELTA, ok: delta >= NO_HEAT_DELTA * 2, values: { delta, minutes: HEALTH_DELAY_MS.no_heat / 60_000 },
    }),
  };
}

function slowHeating(sample: HealthSample): Verdict {
  const { waterOut, waterTarget } = sample;
  const making = heatingHouse(sample);
  if (making === false) return { issue: { hit: false, ok: null, values: {} } };
  if (making === null || waterOut === null || waterTarget === null) return { issue: UNKNOWN };
  return {
    issue: rule('slow_heating', 3, {
      hit: waterOut < waterTarget - SLOW_HEATING_GAP,
      ok: waterOut >= waterTarget - 2,
      values: { temperature: waterOut, target: waterTarget, hours: HEALTH_DELAY_MS.slow_heating / 3_600_000 },
    }),
  };
}

/** The most starts an hour that can be seen: each takes a reading off and a reading on. */
export function observableStartsPerHour(pollMs: number): number {
  return Math.floor(3_600_000 / (2 * pollMs));
}

const shortRunLimits = (settings: HealthSettings) => {
  const starts = settings.shortRunStarts ?? SHORT_CYCLES.startsPerHour;
  return {
    starts,
    minutes: settings.shortRunMinutes ?? SHORT_CYCLES.medianRunMinutes,
    days: settings.shortRunDays ?? SHORT_CYCLES.days,
    // complete runs needed in the two hours: 6 at 4 starts an hour
    runs: Math.round((starts * SHORT_CYCLES.runs) / SHORT_CYCLES.startsPerHour),
  };
};

/** Short runs and many starts two hours in a row; null: it cannot tell. */
function shortRuns(state: HealthState, sample: HealthSample, settings: HealthSettings): Tier {
  const limits = shortRunLimits(settings);
  const poll = pollInterval(sample);
  if (observableStartsPerHour(poll) < limits.starts) return UNKNOWN;
  const span = SHORT_CYCLES.hours * STARTS_WINDOW_MS;
  const recent = cycleStats(state.cycles, sample.time, STARTS_WINDOW_MS);
  const both = cycleStats(state.cycles, sample.time, span);
  if (recent.countedMs < SHORT_CYCLES.countedMs || both.countedMs - recent.countedMs < SHORT_CYCLES.countedMs) return UNKNOWN;
  const minutes = state.cycles.runs.filter((run) => run.end > sample.time - span).map((run) => run.minutes);
  const middle = median(minutes);
  const hit = recent.starts >= limits.starts && both.starts - recent.starts >= limits.starts
    && minutes.length >= limits.runs && middle !== null && middle <= limits.minutes;
  return {
    hit,
    ok: !hit,
    values: {
      starts: recent.starts, limit: limits.starts, runs: minutes.length, ...(middle === null ? {} : { minutes: round(middle, 1) }),
    },
    delay: 0,
    clear: STARTS_CLEAR_MS,
    origin: 'APPLICATION_HEURISTIC',
    // runs shorter than the interval between readings go unseen
    confidence: poll >= 5 * 60_000 ? 'low' : 'medium',
    reference: 'app.short_cycling.repeated_starts',
    variant: 'short_runs',
  };
}

function shortCycling(state: HealthState, sample: HealthSample, settings: HealthSettings, days: number): Verdict {
  const { starts, countedMs } = cycleStats(state.cycles, sample.time, STARTS_WINDOW_MS);
  const counted = countedMs >= STARTS_COUNTED_MS;
  const limit = settings.startsPerHour;
  // with readings this far apart, the limit itself can never be seen to be passed
  const observable = observableStartsPerHour(pollInterval(sample)) > limit;
  const byDays = days >= shortRunLimits(settings).days;
  const raised = state.active.short_cycling;
  const fromDays = raised?.variant === 'short_cycle_days';
  const calm = counted && (observable ? starts <= Math.floor((limit * 2) / 3) : fromDays);
  const tier: Partial<Tier> = {
    delay: 0, clear: STARTS_CLEAR_MS, confidence: 'medium',
  };
  let hit: boolean | null = counted && observable ? false : null;
  let values: Record<string, number> = {};
  let variant: string | undefined;
  if (starts > limit) {
    hit = true;
    values = { starts, limit };
    variant = 'starts_limit';
  } else if (byDays) {
    hit = true;
    values = { starts, limit: shortRunLimits(settings).starts, days };
    variant = 'short_cycle_days';
  }
  const reference = variant === 'short_cycle_days' ? 'app.short_cycling.repeated_starts' : RULE_REFERENCES.short_cycling;
  // under the limit, the problem keeps the count that raised it: a lower count (after a
  // restart or a long hot water run) would read "1 start, limit 6"
  let ok: boolean | null = null;
  if (starts > limit || byDays) ok = false;
  else if (counted) ok = calm;
  const watch = shortRuns(state, sample, settings);
  return {
    issue: rule('short_cycling', 3, {
      ...tier, hit, ok, values, reference, ...(variant ? { variant } : {}), met: starts > limit || watch.hit === true,
    }),
    watch,
  };
}

function dhwCold({ tank }: HealthSample): Verdict {
  if (!tank) return { issue: UNKNOWN };
  // switched off, or heated at set hours only: a cold tank is expected
  if (!tank.on || tank.scheduled) return { issue: { hit: false, ok: true, values: {} } };
  const { temperature, target } = tank;
  if (temperature === null || target === null) return { issue: UNKNOWN };
  return {
    issue: rule('dhw_cold', 3, {
      hit: target - temperature >= DHW_COLD_GAP,
      ok: target - temperature <= DHW_RECOVERED_GAP,
      values: { temperature, target, hours: HEALTH_DELAY_MS.dhw_cold / 3_600_000 },
    }),
  };
}

function dischargeHigh({ discharge }: HealthSample, settings: HealthSettings): Verdict {
  if (discharge === null || discharge === undefined) return { watch: UNKNOWN };
  return {
    watch: rule('discharge_high', 4, {
      hit: discharge > settings.dischargeMax,
      ok: discharge <= settings.dischargeMax - DISCHARGE_HYSTERESIS,
      values: { temperature: discharge, max: settings.dischargeMax },
    }),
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
    return { issue: { hit: making === false ? false : null, ok: null, values: {} } };
  }
  const dischargeGap = round(discharge - waterOut, 0);
  const evaporatorGap = round(outdoor - evaporator, 0);
  return {
    issue: rule('refrigerant', 3, {
      hit: dischargeGap >= REFRIGERANT.dischargeGap && evaporatorGap >= REFRIGERANT.evaporatorGap,
      ok: dischargeGap < REFRIGERANT.okDischargeGap || evaporatorGap < REFRIGERANT.okEvaporatorGap,
      values: {
        discharge, water: waterOut, dischargeGap, evaporator, outdoor, evaporatorGap,
      },
      confidence: 'low',
    }),
  };
}

function defrostLong(state: HealthState, sample: HealthSample): Verdict {
  const defrosts = state.defrosts ?? [];
  const current = defrosts.find((item) => item.end === null);
  if (sample.defrosting === null) return { watch: UNKNOWN };
  const longest = defrosts
    .filter((item) => sample.time - (item.end ?? sample.time) < DEFROST_CLEAR_MS)
    .reduce((max, item) => Math.max(max, (item.end ?? sample.time) - item.start), 0);
  if (sample.defrosting && current) {
    const running = sample.time - current.start;
    return {
      watch: rule('defrost_long', 4, {
        hit: running > DEFROST_LONG_MS, ok: false, values: { minutes: Math.round(running / 60_000), limit: DEFROST_LONG_MS / 60_000 },
      }),
    };
  }
  // "no long defrost" only counts once defrosts have been watched that long
  const watched = state.defrostCountingSince != null && sample.time - state.defrostCountingSince >= DEFROST_CLEAR_MS;
  return {
    watch: rule('defrost_long', 4, {
      hit: false,
      ok: watched ? longest <= DEFROST_LONG_MS : null,
      values: { minutes: Math.round(longest / 60_000), limit: DEFROST_LONG_MS / 60_000 },
    }),
  };
}

function defrostFrequent(state: HealthState, sample: HealthSample): Verdict {
  if (sample.defrosting === null) return { watch: UNKNOWN };
  const count = (state.defrosts ?? []).filter((item) => sample.time - item.start < DEFROST_WINDOW_MS).length;
  const counted = state.defrostCountingSince != null && sample.time - state.defrostCountingSince >= DEFROST_WINDOW_MS;
  const values = { count, limit: DEFROSTS_PER_WINDOW, hours: DEFROST_WINDOW_MS / 3_600_000 };
  if (count > DEFROSTS_PER_WINDOW) return { watch: rule('defrost_frequent', 4, { hit: true, ok: false, values }) };
  return {
    watch: rule('defrost_frequent', 4, {
      hit: counted ? false : null, ok: counted ? count <= DEFROSTS_PER_WINDOW / 2 : null, values,
    }),
  };
}

function backupHeater(sample: HealthSample, settings: HealthSettings): Verdict {
  const { backupHeater: running, outdoor } = sample;
  if (running === null || running === undefined) return { issue: UNKNOWN };
  if (!running) return { issue: { hit: false, ok: true, values: {} } };
  if (outdoor === null || outdoor === undefined) return { issue: UNKNOWN };
  return {
    issue: rule('backup_heater', 3, {
      hit: outdoor >= settings.backupOutdoorMin,
      ok: outdoor < settings.backupOutdoorMin - 2,
      values: { outdoor, min: settings.backupOutdoorMin, minutes: HEALTH_DELAY_MS.backup_heater / 60_000 },
    }),
  };
}

/** The checks that compare with a reference of the past, and which one. */
const REFERENCE_OF: Readonly<Partial<Record<HealthCheck, keyof ReferenceRestarts>>> = {
  pressure_drop: 'pressure', pressure_trend: 'pressure', circulation: 'flow', flow_trend: 'flow', cop_trend: 'cop',
};

/** A trend's verdict, or nothing when the sample carries no history. */
function trend(check: HealthCheck, sample: HealthSample, judge: (history: readonly DaySummary[], today: string) => Tier): Verdict {
  if (!sample.history || !sample.today) return { issue: UNKNOWN };
  // only the days after the last intervention that changes what is compared
  const since = sample.restarts?.[REFERENCE_OF[check]!]?.day;
  const history = since === undefined ? sample.history : sample.history.filter((item) => item.day > since);
  return {
    issue: rule(check, 3, {
      ...judge(history, sample.today),
      origin: 'STATISTICAL_DEVIATION',
      confidence: check === 'cop_trend' ? 'low' : 'medium',
    }),
  };
}

/** Remember this poll; forget what is too old. */
function remember(state: HealthState, sample: HealthSample, fresh: boolean, gap: boolean): HealthState {
  const { time } = sample;
  const pressures = state.pressures.filter((item) => time - item.time <= PRESSURE_WINDOW_MS && item.time < time);

  const mode = modeOf(sample);
  const defrost = sample.defrosting === true;
  const before = gap ? null : state.operation;
  let { operation } = state;
  if (fresh) {
    const changed = before !== null && (before.mode !== mode || before.pump !== sample.pumpRunning || (before.defrost && !defrost));
    operation = {
      mode, pump: sample.pumpRunning, defrost, changedAt: changed ? time : before?.changedAt ?? null,
    };
    if (sample.pressure !== null) {
      pressures.push({
        time,
        pressure: sample.pressure,
        waterIn: sample.waterIn,
        mode,
        pump: sample.pumpRunning,
        speed: sample.pumpSpeed ?? null,
        transition: defrost || (operation.changedAt !== null && time - operation.changedAt < TRANSITION_MS),
      });
    }
  }

  // old values say nothing about the compressor's cycles
  const frequency = sample.compressorFrequency ?? null;
  const running = fresh ? compressorState(sample.compressorRunning, frequency) : null;
  const cycles = recordCycle(state.cycles, {
    time,
    running,
    // the flag and the frequency apart: starting or stopping
    unsettled: fresh && running === null && sample.compressorRunning !== null && frequency !== null,
    excluded: defrost || sample.dhw === true || sample.cooling === true,
    maxGapMs: sample.maxGapMs,
  });

  // a run without a stop or a defrost, for the refrigerant signs
  const making = fresh ? heating(sample) : null;
  let runningSince: number | null = null;
  if (making === true) runningSince = (gap ? null : state.runningSince) ?? time;
  else if (fresh && !gap && making === null && !defrost) runningSince = state.runningSince ?? null;

  const established = fresh && sample.pumpRunning === true && sample.compressorRunning === true
    && !sample.cooling && sample.defrosting !== true && sample.dhw !== true;
  const establishedSince = established ? (gap ? null : state.establishedSince) ?? time : null;

  let defrosts = (state.defrosts ?? []).filter((item) => (item.end === null
    // over a hole, a defrost in progress cannot be timed any more
    ? !gap : time - item.end < Math.max(DEFROST_WINDOW_MS, DEFROST_CLEAR_MS)));
  if (fresh && defrost && !defrosts.some((item) => item.end === null)) {
    // a defrost seen at the first poll may have started earlier: counted, not timed from here
    defrosts = [...defrosts, { start: time, end: null }];
  } else if (fresh && sample.defrosting === false) {
    defrosts = defrosts.map((item) => (item.end === null ? { ...item, end: time } : item));
  }
  let defrostCountingSince = gap ? null : state.defrostCountingSince ?? null;
  if (fresh) defrostCountingSince = sample.defrosting === null ? null : defrostCountingSince ?? time;

  return {
    ...state,
    pressures,
    cycles,
    runningSince,
    defrosts,
    defrostCountingSince,
    operation,
    establishedSince,
    lastTime: time,
    referenceFrom: state.referenceFrom,
  };
}

/** Whether CSNet has lost the unit, observed or confirmed: its values are old. */
export function isUnitSilent(state: HealthState): boolean {
  return Boolean(state.active.unit_silent || state.observations.unit_silent);
}

/** Take one poll into account. */
export function checkHealth(previous: HealthState, sample: HealthSample, settings: HealthSettings): HealthResult {
  const { time } = sample;
  const base = { ...emptyHealthState(), ...previous };
  // without maxGapMs the caller does not say how far apart its polls are
  const gap = base.lastTime !== null && sample.maxGapMs !== undefined && time - base.lastTime > sample.maxGapMs;
  const silent = sample.lastContact !== null && time - sample.lastContact > SILENT_AFTER_MS;
  const fresh = !stale(sample);
  const state = remember(base, sample, fresh, gap);
  const active = { ...state.active };
  const observations = { ...state.observations };
  const timers: Record<string, Timer> = gap ? {} : { ...state.timers };
  const episodes = { ...state.episodes };
  let { referenceFrom } = state;
  const raised: HealthIssue[] = [];
  const resolved: HealthIssue[] = [];
  const aggravated: HealthIssue[] = [];
  const observed: HealthIssue[] = [];
  const observationsEnded: HealthIssue[] = [];
  const measured: HealthCheck[] = [];
  const met: HealthCheck[] = [];
  const candidates: HealthIssue[] = [];

  // 0.3.0 took the flow as proportional to the pump speed: its verdict is closed, once
  if (settings.enabled.flow_trend && active.flow_trend && active.flow_trend.values.speed === undefined) {
    resolved.push({ ...active.flow_trend, resolution: 'quiet' });
    delete active.flow_trend;
  }

  // a fall raised before the episodes were kept goes on as one
  const stored = active.pressure_drop;
  const drops = episodes.pressure_drop ?? [];
  if (stored && stored.values.recurrence === undefined && drops[drops.length - 1]?.end !== null && stored.values.reference !== undefined) {
    episodes.pressure_drop = [...drops.filter((item) => item.end !== null), { start: stored.since, end: null, reference: stored.values.reference }];
  }

  // short runs seen today count towards the days rule
  const today = sample.today ?? new Date(time).toISOString().slice(0, 10);
  const oldestDay = new Date(Date.parse(`${today}T00:00:00Z`) - (SHORT_CYCLES.withinDays - 1) * 86_400_000).toISOString().slice(0, 10);
  let cycleDays = state.cycleDays.filter((day) => day >= oldestDay);
  if (fresh && shortRuns(state, sample, settings).hit === true && !cycleDays.includes(today)) cycleDays = [...cycleDays, today];

  // an intervention on what a reference is about ends what was judged against it
  for (const [check, group] of Object.entries(REFERENCE_OF) as [HealthCheck, keyof ReferenceRestarts][]) {
    const at = sample.restarts?.[group]?.time;
    if (at === undefined || at > time) continue;
    // circulation compares with a fixed minimum: only its count of repetitions is a memory
    const remembered = (item: HealthIssue | undefined) => item !== undefined && item.since < at
      && (check !== 'circulation' || item.values.recurrence !== undefined);
    const item = active[check];
    const observation = observations[check];
    if (remembered(item)) {
      delete active[check];
      delete timers[`ok:${check}`];
      resolved.push({ ...item!, resolution: 'manual' });
    }
    if (check === 'pressure_drop' && remembered(observation)) {
      delete observations[check];
      delete timers[`watch-ok:${check}`];
      observationsEnded.push({ ...observation!, resolution: 'manual' });
    }
    const list = (episodes[check] ?? []).filter((episode) => episode.start >= at || (check === 'circulation' && episode.end === null));
    if (list.length) episodes[check] = list;
    else delete episodes[check];
    if (check === 'pressure_drop') referenceFrom = Math.max(referenceFrom ?? 0, at);
  }

  const evaluated = {
    ...state, active, episodes, referenceFrom,
  };
  const judges: Record<HealthCheck, () => Verdict> = {
    unit_silent: () => unitSilent(sample),
    pressure_low: () => pressureLow(sample, settings),
    pressure_drop: () => pressureDrop(evaluated, sample, settings),
    pressure_high: () => pressureHigh(evaluated, sample, settings),
    circulation: () => circulation(evaluated, sample, settings),
    no_heat: () => noHeat(sample),
    slow_heating: () => slowHeating(sample),
    dhw_cold: () => dhwCold(sample),
    short_cycling: () => shortCycling(evaluated, sample, settings, cycleDays.length),
    discharge_high: () => dischargeHigh(sample, settings),
    refrigerant: () => refrigerant(evaluated, sample),
    defrost_long: () => defrostLong(state, sample),
    defrost_frequent: () => defrostFrequent(state, sample),
    backup_heater: () => backupHeater(sample, settings),
    pressure_trend: () => trend('pressure_trend', sample, (history, day) => pressureTrend(history, day, settings.pressureMin)),
    flow_trend: () => trend('flow_trend', sample, (history, day) => {
      const { reference, speed } = active.flow_trend?.values ?? {};
      return flowTrend(history, day, reference === undefined || speed === undefined ? undefined : { reference, speed });
    }),
    cop_trend: () => trend('cop_trend', sample, (history, day) => {
      const { reference, outdoor } = active.cop_trend?.values ?? {};
      return copTrend(history, day, reference === undefined || outdoor === undefined ? undefined : { reference, outdoor });
    }),
  };

  /** Whether `value` has held for `delay`; an unknown keeps the timer for a short while only. */
  const lasts = (key: string, value: boolean | null, delay: number, pause: boolean): boolean => {
    const timer = timers[key];
    if (value !== true) {
      const limit = pause ? Math.max(DEFROST_PAUSE_MS, maxGap(sample)) : maxGap(sample);
      if (value === false || (timer && time - timer.last > limit)) delete timers[key];
      return false;
    }
    const since = timer?.since ?? time;
    if (time - since >= delay) {
      delete timers[key];
      return true;
    }
    timers[key] = { since, last: time };
    return false;
  };

  const issueFrom = (check: HealthCheck, tier: Tier, level: HealthLevel): HealthIssue => ({
    check,
    severity: severityOf(level),
    since: time,
    values: tier.values,
    level,
    origin: tier.origin,
    confidence: tier.confidence,
    reference: tier.reference,
    ...(tier.variant ? { variant: tier.variant } : {}),
  });

  /** The values of this poll on an item already there. */
  const refresh = (item: HealthIssue, tier: Tier): HealthIssue => {
    if (!Object.keys(tier.values).length) return item;
    return {
      ...item,
      values: { ...item.values, ...tier.values },
      ...(tier.hit === true && tier.confidence ? { confidence: tier.confidence } : {}),
    };
  };

  for (const check of HEALTH_CHECKS) {
    if (!settings.enabled[check]) {
      delete active[check];
      delete observations[check];
      delete episodes[check];
      delete timers[check];
      delete timers[`ok:${check}`];
      delete timers[`watch:${check}`];
      delete timers[`watch-ok:${check}`];
      continue;
    }
    // old values are not judged, and no timer runs over them
    if (check !== 'unit_silent' && (silent || !fresh)) {
      delete timers[check];
      delete timers[`ok:${check}`];
      delete timers[`watch:${check}`];
      delete timers[`watch-ok:${check}`];
      continue;
    }
    const verdict = judges[check]();
    const pause = sample.defrosting === true && ['no_heat', 'slow_heating', 'refrigerant'].includes(check);
    const needed = RECURRENCE[check];
    const oldest = time - EPISODE_WINDOW_MS;
    let list = (episodes[check] ?? []).filter((item) => item.end === null || item.start > oldest);
    const recent = () => list.filter((item) => item.start > oldest);
    const until = () => (recent()[recent().length - 1]?.start ?? time) + EPISODE_WINDOW_MS;
    const recurring = () => active[check]?.values.recurrence !== undefined;

    const item = active[check];
    // a problem raised by an earlier version may be on a check that now only observes
    const tier = verdict.issue ?? (item && !recurring() ? verdict.watch : undefined);
    if (item && !recurring()) {
      if (tier && lasts(`ok:${check}`, tier.ok, tier.clear ?? 0, pause)) {
        const ended: HealthIssue = {
          ...item, values: { ...item.values, ...tier.values }, resolution: tier.resolution ?? 'recovered',
        };
        if (check === 'pressure_drop' && tier.resolution === 'stabilised') referenceFrom = time - PRESSURE_STABLE_MS;
        if (needed !== undefined && recent().length >= needed) {
          // the condition is over, its repetition is not
          active[check] = {
            ...item, level: 3, severity: 'warning', values: { ...item.values, recurrence: recent().length, until: until() },
          };
        } else {
          delete active[check];
          resolved.push(ended);
        }
        list = list.map((episode) => (episode.end === null ? { ...episode, end: time } : episode));
      } else if (tier) {
        let next = refresh(item, tier);
        if (tier.hit === true && tier.level !== undefined && tier.level < levelOf(item)) {
          next = {
            ...next, level: tier.level, severity: severityOf(tier.level), origin: tier.origin, reference: tier.reference,
          };
          aggravated.push(next);
        }
        active[check] = next;
      }
    } else if (tier && lasts(check, tier.hit, tier.delay ?? HEALTH_DELAY_MS[check], pause) && tier.level !== undefined) {
      const next = issueFrom(check, tier, tier.level);
      (item ? aggravated : raised).push(next);
      active[check] = next;
      delete observations[check];
      delete timers[`ok:${check}`];
    }
    const confirming = !active[check] && !observations[check] && timers[check]?.last === time && tier?.level !== undefined
      ? issueFrom(check, tier, tier.level) : null;

    const { watch } = verdict;
    const observation = observations[check];
    if (watch && !(active[check] && !recurring())) {
      if (observation) {
        if (lasts(`watch-ok:${check}`, watch.ok, watch.clear ?? 0, pause)) {
          delete observations[check];
          observationsEnded.push({
            ...observation, values: { ...observation.values, ...watch.values }, resolution: watch.resolution ?? 'recovered',
          });
          if (check === 'pressure_drop' && watch.resolution === 'stabilised') referenceFrom = time - PRESSURE_STABLE_MS;
        } else if (watch.hit === true) {
          observations[check] = { ...refresh(observation, watch), ...(watch.variant ? { variant: watch.variant } : {}) };
        } else {
          observations[check] = refresh(observation, watch);
        }
      } else if (lasts(`watch:${check}`, watch.hit, watch.delay ?? HEALTH_DELAY_MS[check], pause)) {
        const next = issueFrom(check, watch, 4);
        observations[check] = next;
        observed.push(next);
        delete timers[`watch-ok:${check}`];
      }
    }

    if (confirming && !observations[check]) candidates.push(confirming);
    else if (watch && !active[check] && !observations[check] && timers[`watch:${check}`]?.last === time) {
      candidates.push(issueFrom(check, watch, 4));
    }

    const open = observations[check] ?? (recurring() ? undefined : active[check]);
    if (open && [verdict.issue, verdict.watch].some((part) => part && Object.keys(part.values).length > 0)) measured.push(check);
    const meets = (part: Tier | undefined) => part !== undefined && (part.met ?? part.hit === true);
    // an open problem is met by its own tier; a fall is still one once no longer sudden. One
    // without a level (an earlier version) or a tier of its own is judged by the watch.
    const own = verdict.issue !== undefined && active[check]?.level !== undefined && !recurring()
      && !observations[check] && check !== 'pressure_drop';
    if (meets(verdict.issue) || (!own && meets(watch))) met.push(check);

    if (needed === undefined) continue;
    // an episode lasts while the condition does; for the flow, only the stretches under the
    // model's technical minimum count
    let holding = observations[check] ?? (recurring() ? undefined : active[check]);
    if (check === 'circulation' && holding?.variant !== 'flow_below_min') holding = undefined;
    const last = list[list.length - 1];
    if (holding) {
      if (!last || last.end !== null) {
        const reference = check === 'pressure_drop' ? holding.values.reference : undefined;
        const fallen = reference === undefined ? {} : { reference };
        list = last && last.end !== null && time - last.end < EPISODE_GAP_MS
          ? [...list.slice(0, -1), { ...last, end: null, ...fallen }]
          : [...list, { start: time, end: null, ...fallen }].slice(-20);
      }
    } else if (last && last.end === null) {
      list = [...list.slice(0, -1), { ...last, end: time }];
    }
    if (list.length) episodes[check] = list;
    else delete episodes[check];

    const count = recent().length;
    const current = active[check];
    if (!current && count >= needed && holding) {
      const next: HealthIssue = {
        ...holding, since: time, level: 3, severity: 'warning', values: { ...holding.values, recurrence: count, until: until() },
      };
      active[check] = next;
      raised.push(next);
    } else if (current && recurring()) {
      const known = [verdict.issue, verdict.watch].some((part) => part && (part.hit !== null || part.ok !== null));
      if (count >= needed) {
        active[check] = { ...current, values: { ...current.values, recurrence: count, until: Math.max(until(), current.values.until ?? 0) } };
      } else if (known && !observations[check] && time >= (current.values.until ?? time)) {
        delete active[check];
        resolved.push({ ...current, resolution: 'quiet' });
      }
    }
  }

  return {
    state: {
      ...state, active, observations, timers, episodes, cycleDays, referenceFrom,
    },
    raised,
    resolved,
    aggravated,
    observed,
    observationsEnded,
    measured,
    met,
    candidates,
    pending: HEALTH_CHECKS.filter((check) => timers[check] !== undefined || timers[`watch:${check}`] !== undefined),
    fresh,
  };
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
  return issues.sort((a, b) => levelOf(a) - levelOf(b));
}

const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);
const record = (value: unknown): Record<string, unknown> => (
  typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : {});

const ORIGINS: readonly RuleOrigin[] = ['MANUFACTURER_ALARM', 'MANUFACTURER_PROTECTION', 'MANUFACTURER_OPERATING_RANGE',
  'INSTALLER_SETTING', 'APPLICATION_HEURISTIC', 'STATISTICAL_DEVIATION', 'DATA_QUALITY'];

/** Problems read back from the device store; anything malformed is left out. */
export function storedIssues(value: unknown): HealthState['active'] {
  const active: HealthState['active'] = {};
  for (const check of HEALTH_CHECKS) {
    const item = record(record(value)[check]);
    const {
      since, values, level, origin, confidence, reference, variant,
    } = item;
    if (!finite(since)) continue;
    const kept = Object.fromEntries(Object.entries(record(values)).filter(([, number]) => finite(number))) as Record<string, number>;
    const known = level === 1 || level === 2 || level === 3 || level === 4;
    active[check] = {
      check,
      severity: known ? severityOf(level) : HEALTH_SEVERITY[check],
      since,
      values: kept,
      ...(known ? { level } : {}),
      ...(ORIGINS.includes(origin as RuleOrigin) ? { origin: origin as RuleOrigin } : {}),
      ...(confidence === 'high' || confidence === 'medium' || confidence === 'low' ? { confidence } : {}),
      ...(typeof reference === 'string' ? { reference } : {}),
      ...(typeof variant === 'string' ? { variant } : {}),
    };
  }
  return active;
}

/** What the monitoring must keep besides `active` and `cycles` to go on after a restart. */
export type HealthMemory = Pick<HealthState,
'observations' | 'episodes' | 'cycleDays' | 'referenceFrom' | 'pressures' | 'defrosts' | 'defrostCountingSince' | 'lastTime'>;

export function healthMemory(state: HealthState): HealthMemory {
  const {
    observations, episodes, cycleDays, referenceFrom, pressures, defrosts, defrostCountingSince, lastTime,
  } = state;
  return {
    observations, episodes, cycleDays, referenceFrom, pressures, defrosts, defrostCountingSince, lastTime,
  };
}

/** The memory read back from the store; anything malformed is left out. */
export function storedHealthMemory(value: unknown): HealthMemory {
  const stored = record(value);
  const list = (items: unknown) => (Array.isArray(items) ? items.map(record) : []);
  const time = (item: unknown) => (finite(item) ? item : null);
  const episodes: HealthState['episodes'] = {};
  for (const check of HEALTH_CHECKS) {
    const items = list(record(stored.episodes)[check]).flatMap((item): Episode[] => (finite(item.start)
      ? [{ start: item.start, end: time(item.end), ...(finite(item.reference) ? { reference: item.reference } : {}) }] : []));
    if (items.length) episodes[check] = items.slice(-20);
  }
  return {
    observations: storedIssues(stored.observations),
    episodes,
    cycleDays: (Array.isArray(stored.cycleDays) ? stored.cycleDays : [])
      .filter((day): day is string => typeof day === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(day)).slice(-SHORT_CYCLES.withinDays),
    referenceFrom: time(stored.referenceFrom),
    pressures: list(stored.pressures).flatMap((item): PressureReading[] => {
      if (!finite(item.time) || !finite(item.pressure)) return [];
      const { mode, pump } = item;
      return [{
        time: item.time,
        pressure: item.pressure,
        waterIn: time(item.waterIn),
        ...(mode === 'space' || mode === 'dhw' || mode === 'cooling' ? { mode } : {}),
        ...(pump === null || typeof pump === 'boolean' ? { pump } : {}),
        speed: time(item.speed),
        transition: item.transition === true,
      }];
    }).slice(-1000),
    defrosts: list(stored.defrosts).flatMap((item) => (finite(item.start) ? [{ start: item.start, end: time(item.end) }] : [])),
    defrostCountingSince: time(stored.defrostCountingSince),
    lastTime: time(stored.lastTime),
  };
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
    shortRunStarts: number('health_cycles_starts', SHORT_CYCLES.startsPerHour, 2, 20),
    shortRunMinutes: number('health_cycles_minutes', SHORT_CYCLES.medianRunMinutes, 1, 60),
    shortRunDays: number('health_cycles_days', SHORT_CYCLES.days, 1, SHORT_CYCLES.withinDays),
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
