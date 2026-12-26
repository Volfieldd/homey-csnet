/*
 * The shared shapes of the history: one normalised reading, and the 15 minute summary
 * kept longer than the minute journal. Canonical units everywhere: °C, bar, L/min, Hz,
 * A, %, kW, kWh, and milliseconds since 1970 for times.
 *
 * null always means "not known": never 0, never the previous value.
 */

/** What the unit is doing, as far as the readings tell. */
export type Phase =
  | 'heating' | 'cooling' | 'dhw' | 'dhw_boost' | 'legionella' | 'defrost'
  | 'standby' | 'transition' | 'unknown' | 'offline';

/*
 * Every reading here comes from the app's own journal of CSNet. Homey Insights was looked
 * at and is not imported: an app's SDK only reaches the Insights logs it created itself,
 * not those Homey keeps of the devices' capabilities, and reading them would ask for full
 * access to the Homey (homey:manager:api) and another dependency.
 */

/** The status of a zone, as lib/mapping.ts names operation statuses. */
export type ZoneStatus = string;

export interface CircuitSample {
  status: ZoneStatus | null;
  temperature: number | null;
  target: number | null;
}

/** One reading of one indoor unit. */
export interface Sample {
  time: number;
  /** The indoor unit's id. */
  unit: number;
  /** When CSNet Manager last heard from the unit (the only source timestamp there is). */
  lastContact: number | null;
  /** When the unit's readings were fetched; earlier than `time` when carried over. */
  acquiredAt: number | null;
  /** 'ok', 'carried_over' (an earlier answer stands in) or 'silent'; null in old rows. */
  dataQuality: 'ok' | 'carried_over' | 'silent' | null;

  compressorRunning: boolean | null;
  compressorHz: number | null;
  compressorA: number | null;
  waterOut: number | null;
  waterIn: number | null;
  waterTarget: number | null;
  exchangerOut: number | null;
  flow: number | null;
  /** The speed the unit reports; not the configured speed, which CSNet does not give. */
  pumpSpeed: number | null;
  pumpRunning: boolean | null;
  pressure: number | null;
  outdoor: number | null;
  outdoorAverage: number | null;
  defrost: boolean | null;
  cooling: boolean | null;
  heatKw: number | null;
  electricKw: number | null;
  backupHeater: boolean | null;
  dhwHeater: boolean | null;
  discharge: number | null;
  evaporator: number | null;
  gas: number | null;
  liquid: number | null;
  dischargePressure: number | null;
  suctionPressure: number | null;

  c1: CircuitSample | null;
  c2: CircuitSample | null;
  dhw: CircuitSample | null;
  dhwBoost: boolean | null;
  dhwTop: number | null;
  dhwBottom: number | null;
  antiLegionella: boolean | null;

  /** Records of CSNet's server, whole kWh. */
  electricityTotal: number | null;
  heatTotal: number | null;
  electricityToday: number | null;
  heatToday: number | null;
  electricityMonth: number | null;
  heatMonth: number | null;
  copMonth: number | null;
  copYear: number | null;

  alarmCode: number | null;
  alarmText: string | null;
  heatingCurve: string | null;
  /** 'cool' | 'heat' | 'auto' */
  operatingMode: string | null;
}

/** [minimum, mean, maximum] of the readings of a bucket, or null without any. */
export type Spread = [number, number, number] | null;

/** The metrics summed up in the 15 minute buckets. */
export const QUARTER_METRICS = [
  'pressure', 'flow', 'pumpSpeed', 'compressorHz', 'waterOut', 'waterIn', 'waterTarget', 'exchangerOut',
  'outdoor', 'roomTemperature', 'roomTarget', 'dhwTemperature', 'dhwTarget', 'dhwTop', 'dhwBottom',
  'heatKw', 'electricKw', 'discharge', 'evaporator', 'gas', 'liquid', 'dischargePressure',
  'suctionPressure', 'compressorA',
] as const;
export type QuarterMetric = typeof QUARTER_METRICS[number];

export const QUARTER_MS = 15 * 60_000;

/** Fifteen minutes of readings, for charts over long periods. */
export interface QuarterBucket {
  /** Start of the bucket (ms, UTC quarter hour). */
  time: number;
  /** Readings in the bucket. */
  n: number;
  metrics: Partial<Record<QuarterMetric, Spread>>;
  /** Fractions 0..1 of the readings. */
  compressorOn: number | null;
  defrost: number | null;
  dhw: number | null;
}
