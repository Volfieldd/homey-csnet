/*
 * Slow trends of the heat pump, day by day: what a single poll cannot show. Each day is
 * summed up (lowest water pressure, flow at each pump speed, COP, outdoor temperature,
 * running time, defrosts, backup heater) and the last weeks are compared to tell a
 * fault coming: a pressure that goes down a little every day (a slow leak), a flow that
 * falls at the same pump speed (a filter clogging up), a COP that drops at the same
 * outdoor temperature. The flow is never taken as proportional to the pump speed: only
 * readings of the same speed step are set against each other.
 *
 * Everything here is pure: the device gives a sample and the state, and keeps the state
 * in its store.
 */

/** Days of history kept. */
export const TREND_DAYS = 45;
/** A poll stands for this long at most (the app was stopped, or CSNet was unreachable). */
export const MAX_SAMPLE_MS = 15 * 60_000;
/** Samples of a day kept for its percentiles; enough for a poll a minute. */
export const MAX_DAY_SAMPLES = 1_500;
/** The pump must run at least this fast for the flow to say something about the circuit (%). */
export const MIN_PUMP_SPEED = 20;
/** The width of a pump speed step (points of %): flows are compared within one step. */
export const SPEED_STEP = 5;
/** A day says something about a speed step from this many readings. */
export const MIN_STEP_READINGS = 10;
/** A day counts for the COP when the heat pump used at least this much electricity (kWh). */
export const MIN_COP_ELECTRICITY = 2;
/**
 * A day counts for the COP trend when the house needed at least this much heating (kWh):
 * under it, the standby and the records' whole kWh weigh too much on the COP.
 */
export const MIN_COP_HEAT = 10;
/** History older than this does not tell about now (days). */
export const STALE_AFTER_DAYS = 3;

/**
 * Pressure trend: days looked at, days needed, and when it is raised. Only days whose water
 * was as warm (±sameWater, K) are compared: water that cools down shrinks, and the end of a
 * cold spell or of the heating season would read as a leak.
 */
export const PRESSURE_TREND = {
  sameWater: 3, days: 14, minDays: 5, slope: -0.01, okSlope: -0.005, minFall: 0.1, horizonDays: 60,
} as const;
/**
 * Flow trend, at one speed step: the last days that used it against the earlier ones,
 * none older than `withinDays`.
 */
export const FLOW_TREND = {
  recentDays: 2, baselineDays: 7, minBaseline: 4, withinDays: 30, drop: 0.2, okDrop: 0.1,
} as const;
/**
 * COP trend: the last days against earlier days at a comparable outdoor temperature (±°C)
 * and with a similar heating need (at most this many times more or less).
 */
export const COP_TREND = {
  recentDays: 3, minRecent: 2, sameOutdoor: 3, sameHeat: 1.5, minBaseline: 4, drop: 0.2, okDrop: 0.1,
} as const;

/** The flow of a day at one pump speed step. */
export interface StepFlow {
  /** The step (%), a multiple of SPEED_STEP. */
  speed: number;
  /** L/min, the median of the readings. */
  flow: number;
  readings: number;
}

/** One day, summed up. null: nothing measured that day. */
export interface DaySummary {
  /** YYYY-MM-DD, Homey's time zone. */
  day: string;
  /** bar: the 10th percentile, near the coldest water (pressure follows temperature). */
  pressureLow: number | null;
  /** °C: the return water when the pressure was that low, to compare days alike. */
  pressureWater: number | null;
  /** The flow at each pump speed step held long enough, slowest first. */
  flows: StepFlow[];
  /** °C, time-weighted. */
  outdoor: number | null;
  compressorMinutes: number;
  starts: number;
  defrosts: number;
  defrostMinutes: number;
  backupMinutes: number;
  /** kWh of the day for space heating alone, as CSNet records them. */
  heatingHeat: number | null;
  heatingElectricity: number | null;
}

/** The day in progress. */
export interface DayAccumulator {
  day: string;
  pressures: number[];
  /** The return water temperature at each of them. */
  waters: (number | null)[];
  /** By speed step. */
  flows: Record<string, number[]>;
  outdoorSum: number;
  outdoorMinutes: number;
  compressorMinutes: number;
  starts: number;
  defrosts: number;
  defrostMinutes: number;
  backupMinutes: number;
  heatingHeat: number | null;
  heatingElectricity: number | null;
  /** The previous sample, for the time it stands for. */
  last: { time: number; compressor: boolean | null; defrosting: boolean | null; backup: boolean | null; outdoor: number | null } | null;
}

export interface TrendState {
  current: DayAccumulator | null;
  /** Oldest first. */
  history: DaySummary[];
}

/** One poll, as the trends need it. null: the unit does not report it. */
export interface TrendSample {
  time: number;
  /** YYYY-MM-DD of `time` in Homey's time zone. */
  day: string;
  pressure: number | null;
  /** °C, return water. */
  waterIn: number | null;
  flow: number | null;
  pumpSpeed: number | null;
  pumpRunning: boolean | null;
  /** Hot water or cooling: another hydraulic path, whose flow is not compared. */
  dhw?: boolean;
  cooling?: boolean;
  outdoor: number | null;
  compressorRunning: boolean | null;
  defrosting: boolean | null;
  backupHeater: boolean | null;
  /** kWh of the day so far for space heating alone (CSNet's energy records). */
  heatingHeatToday: number | null;
  heatingElectricityToday: number | null;
}

/** What a trend says: as a health check's verdict. */
export interface TrendVerdict {
  hit: boolean | null;
  ok: boolean | null;
  values: Record<string, number>;
  /** 'quiet': over because it can no longer be judged, not because it was seen to recover. */
  resolution?: 'quiet';
}

const NONE: TrendVerdict = { hit: null, ok: null, values: {} };

export function emptyTrendState(): TrendState {
  return { current: null, history: [] };
}

const round = (value: number, decimals = 2) => Math.round(value * 10 ** decimals) / 10 ** decimals;

/** The p-th percentile (0 to 1) of numbers, or null. */
export function percentile(values: readonly number[], p: number): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const index = (sorted.length - 1) * p;
  const low = Math.floor(index);
  const high = Math.ceil(index);
  return sorted[low]! + (sorted[high]! - sorted[low]!) * (index - low);
}

export const median = (values: readonly number[]) => percentile(values, 0.5);

function newDay(day: string): DayAccumulator {
  return {
    day,
    pressures: [],
    waters: [],
    flows: {},
    outdoorSum: 0,
    outdoorMinutes: 0,
    compressorMinutes: 0,
    starts: 0,
    defrosts: 0,
    defrostMinutes: 0,
    backupMinutes: 0,
    heatingHeat: null,
    heatingElectricity: null,
    last: null,
  };
}

/** Keep at most `max` samples, dropping every other one when full (the day stays covered). */
function keep<T>(values: readonly T[], value: T, max = MAX_DAY_SAMPLES): T[] {
  const next = [...values, value];
  return next.length > max ? next.filter((_, index) => index % 2 === 0) : next;
}

/** The return water temperature of the readings at or under a pressure, or null. */
function waterAt(day: DayAccumulator, pressure: number | null): number | null {
  if (pressure === null) return null;
  const waters = day.waters.filter((water, index): water is number => water !== null && day.pressures[index]! <= pressure);
  const water = median(waters);
  return water === null ? null : round(water, 1);
}

/** The summary of a finished day. */
export function summarize(day: DayAccumulator): DaySummary {
  const pressureLow = percentile(day.pressures, 0.1);
  const flows = Object.entries(day.flows)
    .filter(([, values]) => values.length >= MIN_STEP_READINGS)
    .map(([speed, values]): StepFlow => ({ speed: Number(speed), flow: round(median(values)!, 1), readings: values.length }))
    .sort((a, b) => a.speed - b.speed);
  return {
    day: day.day,
    pressureLow: pressureLow === null ? null : round(pressureLow),
    pressureWater: waterAt(day, pressureLow),
    flows,
    outdoor: day.outdoorMinutes > 0 ? round(day.outdoorSum / day.outdoorMinutes, 1) : null,
    compressorMinutes: Math.round(day.compressorMinutes),
    starts: day.starts,
    defrosts: day.defrosts,
    defrostMinutes: Math.round(day.defrostMinutes),
    backupMinutes: Math.round(day.backupMinutes),
    heatingHeat: day.heatingHeat,
    heatingElectricity: day.heatingElectricity,
  };
}

/**
 * Take one poll into account. A new day closes the previous one into the history. The
 * time since the previous poll is counted with the previous poll's state.
 */
export function recordTrend(state: TrendState, sample: TrendSample): TrendState {
  let { current } = state;
  let { history } = state;
  if (current && current.day !== sample.day) {
    if (current.day < sample.day) {
      history = [...history.filter((item) => item.day !== current!.day), summarize(current)].slice(-TREND_DAYS);
    }
    current = null;
  }
  const day = current ?? newDay(sample.day);
  const next: DayAccumulator = { ...day };

  const { last } = day;
  if (last && sample.time > last.time) {
    const minutes = Math.min(sample.time - last.time, MAX_SAMPLE_MS) / 60_000;
    if (last.compressor) next.compressorMinutes += minutes;
    if (last.defrosting) next.defrostMinutes += minutes;
    if (last.backup) next.backupMinutes += minutes;
    if (last.outdoor !== null) {
      next.outdoorSum += last.outdoor * minutes;
      next.outdoorMinutes += minutes;
    }
  }
  if (last?.compressor === false && sample.compressorRunning === true) next.starts += 1;
  if (last?.defrosting === false && sample.defrosting === true) next.defrosts += 1;

  if (sample.pressure !== null) {
    // both lists grow and thin out together
    next.pressures = keep(day.pressures, sample.pressure);
    next.waters = keep(day.waters, sample.waterIn);
  }
  // space heating only: hot water, cooling and a defrost have flows of their own at the same speed
  const spaceHeating = !sample.dhw && !sample.cooling && sample.defrosting !== true;
  if (spaceHeating && sample.flow !== null && sample.pumpRunning !== false && sample.pumpSpeed !== null && sample.pumpSpeed >= MIN_PUMP_SPEED) {
    const step = Math.round(sample.pumpSpeed / SPEED_STEP) * SPEED_STEP;
    next.flows = { ...day.flows, [step]: keep(day.flows[step] ?? [], sample.flow) };
  }
  // the last figures of the day are its totals
  if (sample.heatingHeatToday !== null) next.heatingHeat = sample.heatingHeatToday;
  if (sample.heatingElectricityToday !== null) next.heatingElectricity = sample.heatingElectricityToday;
  next.last = {
    time: sample.time,
    compressor: sample.compressorRunning,
    defrosting: sample.defrosting,
    backup: sample.backupHeater,
    outdoor: sample.outdoor,
  };
  return { current: next, history };
}

/** Whole days between two YYYY-MM-DD dates. */
export function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
}

/** The history, when its last day is recent enough to tell about today. */
function recent(history: readonly DaySummary[], today: string): readonly DaySummary[] {
  const last = history[history.length - 1];
  return last && daysBetween(last.day, today) <= STALE_AFTER_DAYS ? history : [];
}

/** Least-squares line through points: slope and value at the last x. */
export function linearFit(points: readonly { x: number; y: number }[]): { slope: number; last: number } | null {
  if (points.length < 2) return null;
  const n = points.length;
  const meanX = points.reduce((sum, point) => sum + point.x, 0) / n;
  const meanY = points.reduce((sum, point) => sum + point.y, 0) / n;
  const sxx = points.reduce((sum, point) => sum + (point.x - meanX) ** 2, 0);
  if (sxx === 0) return null;
  const slope = points.reduce((sum, point) => sum + (point.x - meanX) * (point.y - meanY), 0) / sxx;
  const lastX = points[n - 1]!.x;
  return { slope, last: meanY + slope * (lastX - meanX) };
}

/**
 * The water pressure goes down a little every day: a slow leak, a dripping safety valve
 * or an expansion vessel losing its charge. Raised when the lowest daily pressure falls
 * steadily and would reach the minimum within the horizon, on days with the water as warm
 * as on the last one. `days`: when it gets there.
 */
export function pressureTrend(history: readonly DaySummary[], today: string, pressureMin: number): TrendVerdict {
  const measured = recent(history, today)
    .filter((item) => item.pressureLow !== null && daysBetween(item.day, today) <= PRESSURE_TREND.days);
  const water = measured[measured.length - 1]?.pressureWater ?? null;
  // a unit without a return temperature has none on both sides
  const days = measured.filter((item) => (water === null || item.pressureWater === null
    ? item.pressureWater === water : Math.abs(item.pressureWater - water) <= PRESSURE_TREND.sameWater));
  if (days.length < PRESSURE_TREND.minDays) return NONE;
  const first = days[0]!;
  const span = daysBetween(first.day, days[days.length - 1]!.day);
  if (span < PRESSURE_TREND.minDays - 1) return NONE;
  const fit = linearFit(days.map((item) => ({ x: daysBetween(first.day, item.day), y: item.pressureLow! })));
  if (!fit) return NONE;
  const fall = -fit.slope * span;
  const until = fit.slope < 0 ? Math.max(0, (fit.last - pressureMin) / -fit.slope) : Infinity;
  const values = {
    perWeek: round(-fit.slope * 7), pressure: round(fit.last), min: pressureMin, days: Number.isFinite(until) ? Math.round(until) : 999,
  };
  return {
    hit: fit.slope <= PRESSURE_TREND.slope && fall >= PRESSURE_TREND.minFall && until <= PRESSURE_TREND.horizonDays,
    ok: fit.slope > PRESSURE_TREND.okSlope,
    values,
  };
}

/** The last days and the earlier ones at one speed step, or null when they cannot tell. */
function atStep(days: readonly DaySummary[], today: string, speed: number, frozen: number | undefined) {
  const seen = days.flatMap((item) => {
    const found = item.flows.find((entry) => entry.speed === speed);
    return found ? [{ day: item.day, ...found }] : [];
  });
  const last = seen.slice(-FLOW_TREND.recentDays);
  if (last.length < FLOW_TREND.recentDays) return null;
  if (daysBetween(last[last.length - 1]!.day, today) > STALE_AFTER_DAYS
    || daysBetween(last[0]!.day, today) > STALE_AFTER_DAYS + FLOW_TREND.recentDays) return null;
  const before = seen.slice(-FLOW_TREND.recentDays - FLOW_TREND.baselineDays, -FLOW_TREND.recentDays)
    .filter((item) => daysBetween(item.day, today) <= FLOW_TREND.withinDays);
  if (frozen === undefined && before.length < FLOW_TREND.minBaseline) return null;
  const reference = frozen ?? median(before.map((item) => item.flow))!;
  if (reference <= 0) return null;
  return {
    speed, reference, now: median(last.map((item) => item.flow))!, readings: last.reduce((sum, item) => sum + item.readings, 0),
  };
}

/**
 * The circuit lets less water through than on earlier days at the same pump speed step: a
 * filter or a strainer clogging up, air, sludge. Judged at the step most used lately among
 * those with enough earlier days; without one, nothing is said.
 *
 * `frozen`: the reference and speed step of a problem already raised. It is compared with
 * instead of the earlier days, which would otherwise absorb the fault and end the warning
 * by itself. While that step is not used, it cannot tell; once `baselineDays` days with a
 * flow have passed without it, the problem is closed as quiet: the pump runs otherwise now.
 */
export function flowTrend(history: readonly DaySummary[], today: string, frozen?: { reference: number; speed: number }): TrendVerdict {
  const days = recent(history, today);
  const steps = frozen ? [frozen.speed] : [...new Set(days.flatMap((item) => item.flows.map((entry) => entry.speed)))];
  const [best] = steps
    .flatMap((speed) => atStep(days, today, speed, frozen?.reference) ?? [])
    .sort((a, b) => b.readings - a.readings || b.speed - a.speed);
  if (!best) {
    if (!frozen) return NONE;
    const heated = days.filter((item) => item.flows.length > 0);
    const used = heated.map((item) => item.flows.some((entry) => entry.speed === frozen.speed)).lastIndexOf(true);
    return heated.length - used - 1 >= FLOW_TREND.baselineDays
      ? {
        hit: false, ok: true, values: {}, resolution: 'quiet',
      } : NONE;
  }
  const drop = 1 - best.now / best.reference;
  return {
    hit: drop >= FLOW_TREND.drop,
    ok: drop < FLOW_TREND.okDrop,
    values: {
      flow: round(best.now, 1), reference: round(best.reference, 1), drop: Math.round(drop * 100), speed: best.speed,
    },
  };
}

/** COP of a day's space heating, or null when the day had too little of it to tell. */
export function dayCop(day: DaySummary): number | null {
  const { heatingHeat, heatingElectricity } = day;
  if (heatingHeat === null || heatingElectricity === null) return null;
  if (heatingHeat < MIN_COP_HEAT || heatingElectricity < MIN_COP_ELECTRICITY) return null;
  return heatingHeat / heatingElectricity;
}

/**
 * The heat pump heats the house with less heat per kWh than on earlier days at a comparable
 * outdoor temperature and with a similar heating need: dirty outdoor coil, refrigerant
 * short, a fan or a valve failing, or new settings (a higher water temperature). Hot water,
 * cooling and the pool have their own COP: counted in, the end of the heating season would
 * read as a fault.
 *
 * `frozen`: the reference and outdoor temperature of a problem already raised, so that the
 * low days never become the reference. Away from that temperature it cannot tell.
 */
export function copTrend(history: readonly DaySummary[], today: string, frozen?: { reference: number; outdoor: number }): TrendVerdict {
  const days = recent(history, today).filter((item) => dayCop(item) !== null && item.outdoor !== null);
  const last = days.slice(-COP_TREND.recentDays)
    .filter((item) => daysBetween(item.day, today) <= COP_TREND.recentDays + 1);
  if (last.length < COP_TREND.minRecent) return NONE;
  const outdoor = last.reduce((sum, item) => sum + item.outdoor!, 0) / last.length;
  const cop = last.reduce((sum, item) => sum + dayCop(item)!, 0) / last.length;
  const need = last.reduce((sum, item) => sum + item.heatingHeat!, 0) / last.length;
  const lastDays = new Set(last.map((item) => item.day));
  let reference: number;
  if (frozen) {
    if (Math.abs(frozen.outdoor - outdoor) > COP_TREND.sameOutdoor) return NONE;
    reference = frozen.reference;
  } else {
    // the standby weighs more when there is little to heat: compare like with like
    const comparable = days.filter((item) => !lastDays.has(item.day)
      && Math.abs(item.outdoor! - outdoor) <= COP_TREND.sameOutdoor
      && item.heatingHeat! >= need / COP_TREND.sameHeat && item.heatingHeat! <= need * COP_TREND.sameHeat);
    if (comparable.length < COP_TREND.minBaseline) return NONE;
    reference = median(comparable.map((item) => dayCop(item)!))!;
  }
  if (reference <= 0) return NONE;
  const drop = 1 - cop / reference;
  return {
    hit: drop >= COP_TREND.drop,
    ok: drop < COP_TREND.okDrop,
    values: {
      cop: round(cop, 1), reference: round(reference, 1), drop: Math.round(drop * 100), outdoor: round(frozen?.outdoor ?? outdoor, 0),
    },
  };
}

const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);
const numberOrNull = (value: unknown) => (finite(value) ? value : null);
const count = (value: unknown) => (finite(value) && value >= 0 ? value : 0);

/** Whether stored trends date from when a day's COP counted every use, hot water included. */
export function countedEveryUse(value: unknown): boolean {
  const history = typeof value === 'object' && value !== null ? (value as Record<string, unknown>).history : null;
  return Array.isArray(history) && history.some((day) => typeof day === 'object' && day !== null && 'heat' in day);
}

/** The trends read back from the device store; anything malformed is left out. */
export function storedTrends(value: unknown): TrendState {
  if (typeof value !== 'object' || value === null) return emptyTrendState();
  const { current, history } = value as Record<string, unknown>;
  const isDay = (day: unknown): day is string => typeof day === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(day);
  const days = Array.isArray(history) ? history.flatMap((item): DaySummary[] => {
    if (typeof item !== 'object' || item === null || !isDay((item as Record<string, unknown>).day)) return [];
    const record = item as Record<string, unknown>;
    return [{
      day: record.day as string,
      pressureLow: numberOrNull(record.pressureLow),
      pressureWater: numberOrNull(record.pressureWater),
      // days of an earlier version hold a flow brought to full speed: not comparable, left out
      flows: (Array.isArray(record.flows) ? record.flows : []).flatMap((entry): StepFlow[] => {
        const { speed, flow, readings } = (typeof entry === 'object' && entry !== null ? entry : {}) as Record<string, unknown>;
        return finite(speed) && finite(flow) && finite(readings) ? [{ speed, flow, readings }] : [];
      }),
      outdoor: numberOrNull(record.outdoor),
      compressorMinutes: count(record.compressorMinutes),
      starts: count(record.starts),
      defrosts: count(record.defrosts),
      defrostMinutes: count(record.defrostMinutes),
      backupMinutes: count(record.backupMinutes),
      heatingHeat: numberOrNull(record.heatingHeat),
      heatingElectricity: numberOrNull(record.heatingElectricity),
    }];
  }).sort((a, b) => a.day.localeCompare(b.day)).slice(-TREND_DAYS) : [];

  let day: DayAccumulator | null = null;
  if (typeof current === 'object' && current !== null && isDay((current as Record<string, unknown>).day)) {
    const record = current as Record<string, unknown>;
    const numbers = (list: unknown) => (Array.isArray(list) ? list.filter(finite).slice(-MAX_DAY_SAMPLES) : []);
    const pressures = numbers(record.pressures);
    // stored by an earlier version, or malformed: the temperatures are not known
    const waters = Array.isArray(record.waters) && record.waters.length === pressures.length
      ? record.waters.map(numberOrNull) : pressures.map(() => null);
    day = {
      ...newDay(record.day as string),
      pressures,
      waters,
      flows: Object.fromEntries(Object.entries(
        typeof record.flows === 'object' && record.flows !== null && !Array.isArray(record.flows) ? record.flows : {},
      ).filter(([step]) => Number(step) >= MIN_PUMP_SPEED && Number(step) <= 100).map(([step, values]) => [step, numbers(values)])),
      outdoorSum: numberOrNull(record.outdoorSum) ?? 0,
      outdoorMinutes: count(record.outdoorMinutes),
      compressorMinutes: count(record.compressorMinutes),
      starts: count(record.starts),
      defrosts: count(record.defrosts),
      defrostMinutes: count(record.defrostMinutes),
      backupMinutes: count(record.backupMinutes),
      heatingHeat: numberOrNull(record.heatingHeat),
      heatingElectricity: numberOrNull(record.heatingElectricity),
      // the time between the save and the restart is not counted
      last: null,
    };
  }
  return { current: day, history: days };
}
