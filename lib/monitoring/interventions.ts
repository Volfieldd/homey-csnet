/*
 * What was done to the installation, as the user tells it (a refill, a filter cleaned, a
 * part changed), and the settings changes the readings show by themselves. The second
 * are observations: CSNet does not give the configured settings.
 *
 * Nothing here is ever deleted on its own, except by a retention the caller asks for.
 *
 * Everything here is pure: the caller keeps the list and the state.
 */

import { median } from '../trends.js';
import { sanitizeText } from './events.js';

export const INTERVENTION_TYPES = [
  'refill', 'bleed', 'expansion_vessel', 'filter_cleaning', 'pump_speed_change', 'water_law_change', 'balancing',
  'radiator_change', 'annual_maintenance', 'part_replacement', 'power_cut', 'hydraulic_incident', 'other',
] as const;
export type InterventionType = typeof INTERVENTION_TYPES[number];

export const MAX_INTERVENTIONS = 1000;
/** The days a retention of the interventions can be set to; without one they are kept. */
export const INTERVENTION_RETENTION_DAYS = { min: 400, max: 3650 } as const;
const MAX_DESCRIPTION = 500;
const MAX_VALUE = 80;
const MAX_LINKS = 20;
const EARLIEST = Date.UTC(2000, 0, 1);

export interface Intervention {
  id: string;
  unit: number;
  type: InterventionType;
  /** When it was done (ms). */
  time: number;
  description: string | null;
  oldValue: string | null;
  newValue: string | null;
  comment: string | null;
  /** Ids of the events it answers. */
  events: string[];
  /** When it was written down (ms). */
  createdAt: number;
}

export type ParsedIntervention =
  | { ok: true; intervention: Intervention }
  | { ok: false; errors: string[] };

const record = (value: unknown): Record<string, unknown> => (
  typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : {});
const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);

/** When each of the monitoring's references starts over: the instant and the local day. */
export type ReferenceRestarts = Partial<Record<'pressure' | 'flow' | 'cop', { time: number; day: string }>>;

/** Which references an intervention makes obsolete; a free one or a power cut: none. */
const RESTARTS: Readonly<Partial<Record<InterventionType, readonly (keyof ReferenceRestarts)[]>>> = {
  refill: ['pressure'],
  bleed: ['pressure', 'flow'],
  expansion_vessel: ['pressure'],
  hydraulic_incident: ['pressure', 'flow'],
  filter_cleaning: ['flow'],
  balancing: ['flow', 'cop'],
  radiator_change: ['pressure', 'flow', 'cop'],
  pump_speed_change: ['flow', 'cop'],
  water_law_change: ['cop'],
  annual_maintenance: ['pressure', 'flow', 'cop'],
  part_replacement: ['pressure', 'flow', 'cop'],
};

/** The latest intervention, among those done by `now`, for each reference. */
export function referenceRestarts(list: readonly Intervention[], now: number, dayOf: (time: number) => string): ReferenceRestarts {
  const restarts: ReferenceRestarts = {};
  for (const { type, time } of list) {
    if (time > now) continue;
    for (const group of RESTARTS[type] ?? []) {
      if (time > (restarts[group]?.time ?? 0)) restarts[group] = { time, day: dayOf(time) };
    }
  }
  return restarts;
}

/** 'YYYY-MM-DD' at noon UTC (the same day anywhere in Europe), or null when no such date. */
function dayTime(date: unknown): number | null {
  if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
  const time = Date.parse(`${date}T12:00:00Z`);
  return Number.isNaN(time) || new Date(time).toISOString().slice(0, 10) !== date ? null : time;
}

/** A value typed or read: text or number, bounded. */
const shortValue = (value: unknown) => sanitizeText(finite(value) ? String(value) : value, MAX_VALUE);

/**
 * Read what the API was given. `date` (YYYY-MM-DD) or `time` (ms) says when. The errors
 * are translation keys.
 */
export function parseIntervention(input: unknown, now: number, id: string): ParsedIntervention {
  const data = record(input);
  const errors: string[] = [];
  const unit = typeof data.unit === 'string' && data.unit.trim() !== '' ? Number(data.unit) : data.unit;
  if (!finite(unit) || !Number.isInteger(unit)) errors.push('interventions.error.unit');
  if (!INTERVENTION_TYPES.includes(data.type as InterventionType)) errors.push('interventions.error.type');
  const time = data.date === undefined ? data.time : dayTime(data.date);
  // a day of slack: today, typed east of Greenwich
  if (!finite(time) || time < EARLIEST || time > now + 86_400_000) errors.push('interventions.error.date');
  if (errors.length) return { ok: false, errors };
  return {
    ok: true,
    intervention: {
      id,
      unit: unit as number,
      type: data.type as InterventionType,
      time: time as number,
      description: sanitizeText(data.description, MAX_DESCRIPTION),
      oldValue: shortValue(data.oldValue),
      newValue: shortValue(data.newValue),
      comment: sanitizeText(data.comment),
      events: (Array.isArray(data.events) ? data.events : [])
        .flatMap((item) => sanitizeText(item, 100) ?? []).slice(0, MAX_LINKS),
      createdAt: now,
    },
  };
}

/** Add one, or replace the one with the same id; null when the list is full. */
export function saveIntervention(list: readonly Intervention[], intervention: Intervention): Intervention[] | null {
  const others = list.filter((item) => item.id !== intervention.id);
  if (others.length >= MAX_INTERVENTIONS) return null;
  return [...others, intervention].sort((a, b) => a.time - b.time);
}

/** At the user's request only. */
export function removeIntervention(list: readonly Intervention[], id: string): Intervention[] {
  return list.filter((item) => item.id !== id);
}

/** Drop what is older than the configured retention; without one (null), everything stays. */
export function pruneInterventions(list: readonly Intervention[], now: number, retentionDays: number | null): Intervention[] {
  if (retentionDays === null || !(retentionDays > 0)) return [...list];
  return list.filter((item) => now - item.time <= retentionDays * 86_400_000);
}

/** The list read back; anything malformed is left out. */
export function storedInterventions(value: unknown): Intervention[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item): Intervention[] => {
    const data = record(item);
    if (typeof data.id !== 'string' || !finite(data.createdAt)) return [];
    // the date was checked when it was written
    const parsed = parseIntervention({ ...data, date: undefined }, Math.max(data.createdAt, finite(data.time) ? data.time : 0), data.id);
    return parsed.ok ? [{ ...parsed.intervention, createdAt: data.createdAt }] : [];
  }).sort((a, b) => a.time - b.time);
}

/** A pump speed held this long, within this many points, is a level worth noting. */
export const SPEED_PLATEAU_MS = 30 * 60_000;
export const SPEED_PLATEAU_BAND = 3;
/** Two levels this far apart are a change (points of %). */
export const SPEED_CHANGE = 10;
const SPEED_GAP_MS = 15 * 60_000;

export interface ObservedChange {
  kind: 'pump_speed' | 'heating_curve' | 'app_threshold';
  /** The curve's capability or the app setting; null for the pump. */
  key: string | null;
  from: string | number;
  to: string | number;
  time: number;
  /** Seen in the readings or the app: never a setting read from the heat pump. */
  source: 'observed';
}

export interface ObservedState {
  /** Speeds of the stretch in progress. */
  speeds: { time: number; speed: number }[];
  /** The last level held, or null. */
  plateau: number | null;
  curves: Record<string, string>;
  thresholds: Record<string, number>;
}

export function emptyObservedState(): ObservedState {
  return {
    speeds: [], plateau: null, curves: {}, thresholds: {},
  };
}

export interface ObservedSample {
  time: number;
  pumpSpeed: number | null;
  pumpRunning: boolean | null;
  /** The heating curve texts, by circuit. */
  curves?: Record<string, string | null>;
  /** The app's own monitoring thresholds. */
  thresholds?: Record<string, number>;
}

/** Note what changed since the previous readings. An unknown value changes nothing. */
export function detectChanges(state: ObservedState, sample: ObservedSample): { state: ObservedState; changes: ObservedChange[] } {
  const { time, pumpSpeed } = sample;
  const changes: ObservedChange[] = [];
  const changed = (kind: ObservedChange['kind'], key: string | null, from: string | number, to: string | number) => {
    changes.push({
      kind, key, from, to, time, source: 'observed',
    });
  };

  let { speeds, plateau } = state;
  if (sample.pumpRunning === false || pumpSpeed === null || pumpSpeed <= 0) {
    speeds = [];
  } else {
    const previous = speeds[speeds.length - 1];
    const next = { time, speed: pumpSpeed };
    const all = [...speeds, next];
    const steady = previous !== undefined && time - previous.time <= SPEED_GAP_MS
      && Math.max(...all.map((item) => item.speed)) - Math.min(...all.map((item) => item.speed)) <= SPEED_PLATEAU_BAND;
    // only the readings needed to span the plateau are kept
    speeds = steady ? all.filter((item, index) => index === all.length - 1 || time - all[index + 1]!.time < SPEED_PLATEAU_MS) : [next];
    if (time - speeds[0]!.time >= SPEED_PLATEAU_MS) {
      const level = Math.round(median(speeds.map((item) => item.speed))!);
      if (plateau === null) {
        plateau = level;
      } else if (Math.abs(level - plateau) >= SPEED_CHANGE) {
        changed('pump_speed', null, plateau, level);
        plateau = level;
      }
    }
  }

  const curves = { ...state.curves };
  for (const [key, text] of Object.entries(sample.curves ?? {})) {
    if (text === null) continue;
    if (curves[key] !== undefined && curves[key] !== text) changed('heating_curve', key, curves[key]!, text);
    curves[key] = text;
  }
  const thresholds = { ...state.thresholds };
  for (const [key, value] of Object.entries(sample.thresholds ?? {})) {
    if (thresholds[key] !== undefined && thresholds[key] !== value) changed('app_threshold', key, thresholds[key]!, value);
    thresholds[key] = value;
  }
  return {
    state: {
      speeds, plateau, curves, thresholds,
    },
    changes,
  };
}
