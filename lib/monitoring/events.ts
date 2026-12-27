/*
 * The history of what was found on each heat pump: the monitoring's problems and
 * observations, and the alarms the unit raised itself, with when, how long, how often,
 * what was measured, and what was done about it.
 *
 * One record per unit and code while it is open, or closed less than a week ago: it
 * comes back as a further episode. A problem whose data stopped is inconclusive, never
 * resolved by that; readings that come back and show it over resolve it. Everything is bounded: episodes, measured values, comments, records, age.
 *
 * Everything here is pure: the caller gives the store and gets the new one back.
 */

import { decodeCode, displayCode } from '../alarm.js';
import {
  levelOf, type HealthCheck, type HealthIssue, type HealthResult,
} from '../health.js';
import { ALARM_CATALOG } from '../manufacturer/alarmCatalog.js';
import type { Confidence, RuleOrigin } from '../manufacturer/types.js';
import { median } from '../trends.js';

export const EVENT_STATES = ['CANDIDATE', 'ACTIVE', 'ACKNOWLEDGED', 'RESOLVED', 'INCONCLUSIVE'] as const;
export type EventState = typeof EVENT_STATES[number];
export type EventLevel = 1 | 2 | 3 | 4;

/** Why a record was closed. */
export const EVENT_RESOLUTIONS = [
  'recovered', 'stabilised', 'quiet', 'alarm_cleared', 'manual', 'data_loss', 'disabled',
] as const;
export type EventResolution = typeof EVENT_RESOLUTIONS[number];

/** Closed records older than this are dropped. */
export const EVENT_MAX_AGE_MS = 400 * 86_400_000;
export const MAX_EVENTS_PER_UNIT = 300;
export const MAX_EPISODES = 20;
export const MAX_EVENT_SAMPLES = 100;
export const MAX_COMMENT = 500;
/** A closed record comes back when the same thing happens again within this. */
export const REOPEN_MS = 7 * 86_400_000;
/** Without a fresh reading this long, an open record cannot be followed any more. */
export const DATA_LOSS_MS = 6 * 3_600_000;
/** What comes back within this of the last notice is not notified again. */
export const RENOTIFY_MS = 24 * 3_600_000;
/** An end is told once the record has stayed closed this long: a flapping one tells nothing. */
export const RESOLVED_QUIET_MS = 15 * 60_000;
/** Back after its end was told, and lasting this long: told again, whatever RENOTIFY_MS. */
export const PERSISTENT_MS = 3_600_000;
/** Two readings further apart than this do not add to the observed duration. */
const DEFAULT_GAP_MS = 95_000;

export interface EventEpisode {
  start: number;
  end: number | null;
  /** The worst value read during it. */
  extreme: number | null;
}

export type EventContext = Record<string, string | number | boolean | null>;

export interface MonitoringEvent {
  id: string;
  unit: number;
  /** A health check id, or 'alarm:<code>'. */
  code: string;
  /** The unit's own code, kept as received. */
  nativeCode: number | null;
  state: EventState;
  level: EventLevel;
  confidence: Confidence;
  origin: RuleOrigin;
  reference: string | null;
  variant: string | null;
  firstSeen: number;
  lastSeen: number;
  /** Time covered by readings that met the condition; the calendar duration is longer. */
  observedMs: number;
  /** Whether the latest reading met it (absent: it did). */
  lastMet?: boolean;
  occurrences: number;
  episodes: EventEpisode[];
  /** Whether the worst value is the lowest or the highest; null: nothing measured. */
  extremum: 'min' | 'max' | null;
  extreme: number | null;
  /** Values of the readings that met the condition, thinned out when full, for the median. */
  samples: number[];
  context: EventContext;
  /** Translation keys. */
  cause: string | null;
  checks: string[];
  resolvedAt: number | null;
  resolution: EventResolution | null;
  comment: string | null;
  interventions: string[];
  /** The level the user was last notified of, or null when never. */
  notifiedLevel: EventLevel | null;
  /** When that notice was, and when its end was last told. */
  notifiedAt: number | null;
  resolvedToldAt: number | null;
}

export interface EventStore {
  version: 1;
  events: MonitoringEvent[];
}

export function emptyEventStore(): EventStore {
  return { version: 1, events: [] };
}

/** One reading of something seen. */
export interface Observation {
  unit: number;
  code: string;
  time: number;
  level: EventLevel;
  confidence: Confidence;
  origin: RuleOrigin;
  reference?: string | null;
  variant?: string | null;
  nativeCode?: number | null;
  /** Not confirmed yet. */
  candidate?: boolean;
  /**
   * false: the record stays open but this reading does not meet the condition, so it
   * counts neither in the observed duration nor in the values.
   */
  met?: boolean;
  /** Health says it is worse than what it held, though the record may already be at that level. */
  worse?: boolean;
  value?: number | null;
  extremum?: 'min' | 'max' | null;
  context?: EventContext;
  cause?: string | null;
  checks?: string[];
  maxGapMs?: number;
}

export type EventChange = 'opened' | 'updated' | 'aggravated' | 'resolved' | 'inconclusive' | 'none';

export interface EventUpdate {
  store: EventStore;
  change: EventChange;
  event: MonitoringEvent | null;
}

export function isOpen(event: MonitoringEvent): boolean {
  return event.state === 'CANDIDATE' || event.state === 'ACTIVE' || event.state === 'ACKNOWLEDGED';
}

/** Observed: readings actually seen. Calendar: from the first sight to the end, or the last sight. */
export function eventDurations(event: MonitoringEvent): { observedMs: number; calendarMs: number } {
  return { observedMs: event.observedMs, calendarMs: (event.resolvedAt ?? event.lastSeen) - event.firstSeen };
}

export function eventMedian(event: MonitoringEvent): number | null {
  return median(event.samples);
}

/** Whether the user was told it is over, and nothing since. */
export function endTold(event: MonitoringEvent): boolean {
  return event.notifiedAt !== null && event.resolvedToldAt !== null && event.resolvedToldAt >= event.notifiedAt;
}

/** A unit's latest record of a code, when it stopped being followed for lack of readings. */
export function lostEvent(store: EventStore, unit: number, code: string): MonitoringEvent | null {
  const latest = store.events.filter((event) => event.unit === unit && event.code === code)
    .sort((a, b) => b.lastSeen - a.lastSeen)[0];
  return latest && latest.state === 'INCONCLUSIVE' && latest.resolution === 'data_loss' ? latest : null;
}

/** The open record of a unit's code, if any. */
export function openEvent(store: EventStore, unit: number, code: string): MonitoringEvent | null {
  return store.events.find((event) => event.unit === unit && event.code === code && isOpen(event)) ?? null;
}

const worst = (extremum: 'min' | 'max' | null, a: number | null, b: number | null) => {
  if (a === null) return b;
  if (b === null || extremum === null) return a;
  return extremum === 'min' ? Math.min(a, b) : Math.max(a, b);
};

function addSample(samples: number[], value: number): number[] {
  const next = [...samples, value];
  return next.length > MAX_EVENT_SAMPLES ? next.filter((_, index) => index % 2 === 0) : next;
}

const replace = (store: EventStore, event: MonitoringEvent): EventStore => (
  { version: 1, events: [...store.events.filter((item) => item.id !== event.id), event] });

/** A record that comes back takes over what its candidate had read, and what was written on it. */
function withCandidate(event: MonitoringEvent, candidate: MonitoringEvent): MonitoringEvent {
  const episode = event.episodes[event.episodes.length - 1]!;
  const extreme = worst(event.extremum, candidate.extreme, episode.extreme);
  return {
    ...event,
    observedMs: event.observedMs + candidate.observedMs,
    episodes: [...event.episodes.slice(0, -1), { ...episode, start: candidate.firstSeen, extreme }],
    extreme: worst(event.extremum, event.extreme, candidate.extreme),
    samples: candidate.samples.reduce(addSample, event.samples),
    comment: event.comment ?? candidate.comment,
    interventions: [...new Set([...event.interventions, ...candidate.interventions])].slice(-MAX_EPISODES),
  };
}

/** Take one reading of something seen into its record. */
export function observeEvent(store: EventStore, observation: Observation): EventUpdate {
  const {
    unit, code, time, level,
  } = observation;
  const met = observation.met !== false;
  const value = met ? observation.value ?? null : null;
  const extremum = observation.extremum ?? null;
  const reopened = store.events
    .filter((event) => event.unit === unit && event.code === code && !isOpen(event) && time - (event.resolvedAt ?? event.lastSeen) < REOPEN_MS)
    .sort((a, b) => b.lastSeen - a.lastSeen)[0] ?? null;
  let base = store;
  let open = openEvent(store, unit, code);
  let merged: MonitoringEvent | null = null;
  // confirmed, and it was here lately: it comes back to that record, not to the candidate
  if (open?.state === 'CANDIDATE' && !observation.candidate && reopened) {
    merged = open;
    base = { version: 1, events: store.events.filter((event) => event.id !== merged!.id) };
    open = null;
  }
  // a candidate never touches a closed record, nor one already confirmed
  if (observation.candidate && open && open.state !== 'CANDIDATE') return { store, change: 'none', event: open };
  const found = open ?? (observation.candidate ? null : reopened);

  if (!found) {
    const event: MonitoringEvent = {
      id: `${unit}:${code}:${time}`,
      unit,
      code,
      nativeCode: observation.nativeCode ?? null,
      state: observation.candidate ? 'CANDIDATE' : 'ACTIVE',
      level,
      confidence: observation.confidence,
      origin: observation.origin,
      reference: observation.reference ?? null,
      variant: observation.variant ?? null,
      firstSeen: time,
      lastSeen: time,
      observedMs: 0,
      lastMet: met,
      occurrences: 1,
      episodes: [{ start: time, end: null, extreme: value }],
      extremum,
      extreme: value,
      samples: value === null ? [] : [value],
      context: observation.context ?? {},
      cause: observation.cause ?? null,
      checks: observation.checks ?? [],
      resolvedAt: null,
      resolution: null,
      comment: null,
      interventions: [],
      notifiedLevel: null,
      notifiedAt: null,
      resolvedToldAt: null,
    };
    return { store: replace(base, event), change: 'opened', event };
  }
  if (time < found.lastSeen) return { store, change: 'none', event: found };

  // back after a hole in the data, it is the same occurrence going on
  const resumed = !isOpen(found) && found.resolution === 'data_loss';
  const again = !isOpen(found) && !resumed;
  const step = time - found.lastSeen;
  const last = found.episodes[found.episodes.length - 1];
  const episodes = again || resumed || !last
    ? [...found.episodes, { start: time, end: null, extreme: value }].slice(-MAX_EPISODES)
    : [...found.episodes.slice(0, -1), { ...last, extreme: worst(found.extremum ?? extremum, last.extreme, value) }];
  const aggravated = !again && level < found.level;
  // back soon after the last notice, it stays notified; a protection stop said over is news
  const renotify = again && (found.notifiedAt === null || time - found.notifiedAt >= RENOTIFY_MS || (level === 1 && endTold(found)));
  // worse than the repetition it had fallen to (kept for the next visit), at a level already
  // told a day ago or more: a new episode, to tell again
  const escalated = !again && observation.worse === true && found.notifiedLevel !== null && level >= found.notifiedLevel
    && found.notifiedAt !== null && time - found.notifiedAt >= RENOTIFY_MS;
  let { state } = found;
  if (again || resumed || state === 'CANDIDATE') state = observation.candidate ? 'CANDIDATE' : 'ACTIVE';
  // a worse level wants to be seen again
  else if (aggravated) state = 'ACTIVE';
  const event: MonitoringEvent = {
    ...found,
    state,
    level,
    confidence: observation.confidence,
    origin: observation.origin,
    reference: observation.reference ?? found.reference,
    variant: observation.variant ?? found.variant,
    lastSeen: time,
    observedMs: found.observedMs + (met && found.lastMet !== false && !again && !resumed
      && step <= (observation.maxGapMs ?? DEFAULT_GAP_MS) ? step : 0),
    lastMet: met,
    occurrences: found.occurrences + (again ? 1 : 0),
    episodes,
    extremum: found.extremum ?? extremum,
    extreme: worst(found.extremum ?? extremum, found.extreme, value),
    samples: value === null || step === 0 ? found.samples : addSample(found.samples, value),
    context: { ...found.context, ...observation.context },
    cause: observation.cause ?? found.cause,
    checks: observation.checks ?? found.checks,
    resolvedAt: null,
    resolution: null,
    notifiedLevel: renotify || escalated ? null : found.notifiedLevel,
  };
  const kept = merged ? withCandidate(event, merged) : event;
  let change: EventChange = 'updated';
  if (again || (found.state === 'CANDIDATE' && !observation.candidate)) change = 'opened';
  else if (aggravated || escalated) change = 'aggravated';
  return { store: replace(base, kept), change, event: kept };
}

function close(
  store: EventStore,
  event: MonitoringEvent,
  time: number,
  state: 'RESOLVED' | 'INCONCLUSIVE',
  resolution: EventResolution,
): EventUpdate {
  const closed: MonitoringEvent = {
    ...event,
    state,
    resolution,
    resolvedAt: state === 'RESOLVED' ? time : null,
    episodes: event.episodes.map((episode) => (episode.end === null ? { ...episode, end: time } : episode)),
  };
  return { store: replace(store, closed), change: state === 'RESOLVED' ? 'resolved' : 'inconclusive', event: closed };
}

/**
 * End the open record of a code; a candidate never confirmed is simply dropped. A record
 * lost for lack of readings, and now read as over, is resolved too.
 */
export function resolveEvent(store: EventStore, unit: number, code: string, time: number, resolution: EventResolution): EventUpdate {
  const event = openEvent(store, unit, code);
  if (!event) {
    const lost = lostEvent(store, unit, code);
    return lost && time - lost.lastSeen < REOPEN_MS
      ? close(store, lost, time, 'RESOLVED', resolution) : { store, change: 'none', event: null };
  }
  if (event.state === 'CANDIDATE') {
    return { store: { version: 1, events: store.events.filter((item) => item.id !== event.id) }, change: 'none', event: null };
  }
  return close(store, event, time, 'RESOLVED', resolution);
}

/**
 * After a long stretch without fresh readings (since `lastData`), the open records become
 * inconclusive: nothing says they are over. Those about the data itself stay open.
 */
export function markDataLoss(
  store: EventStore,
  unit: number,
  time: number,
  lastData: number,
): { store: EventStore; changed: MonitoringEvent[] } {
  let next = store;
  const changed: MonitoringEvent[] = [];
  if (time - lastData < DATA_LOSS_MS) return { store, changed };
  for (const event of store.events) {
    if (event.unit !== unit || !isOpen(event) || event.origin === 'DATA_QUALITY') continue;
    if (event.state === 'CANDIDATE') {
      next = { version: 1, events: next.events.filter((item) => item.id !== event.id) };
      continue;
    }
    const update = close(next, event, lastData, 'INCONCLUSIVE', 'data_loss');
    next = update.store;
    changed.push(update.event!);
  }
  return { store: next, changed };
}

/** Which value of each check says how bad it was. */
const MEASURES: Readonly<Partial<Record<HealthCheck, readonly [string, 'min' | 'max']>>> = {
  unit_silent: ['minutes', 'max'],
  pressure_low: ['pressure', 'min'],
  pressure_drop: ['pressure', 'min'],
  pressure_high: ['pressure', 'max'],
  circulation: ['flow', 'min'],
  no_heat: ['delta', 'min'],
  slow_heating: ['temperature', 'min'],
  dhw_cold: ['temperature', 'min'],
  short_cycling: ['starts', 'max'],
  discharge_high: ['temperature', 'max'],
  refrigerant: ['dischargeGap', 'max'],
  defrost_long: ['minutes', 'max'],
  defrost_frequent: ['count', 'max'],
  backup_heater: ['outdoor', 'max'],
  pressure_trend: ['pressure', 'min'],
  flow_trend: ['flow', 'min'],
  cop_trend: ['cop', 'min'],
};

/** How many recommended checks each health check has in the locales. */
const CHECK_COUNTS: Readonly<Record<HealthCheck, number>> = {
  unit_silent: 2,
  pressure_low: 3,
  pressure_drop: 3,
  pressure_high: 2,
  circulation: 3,
  no_heat: 2,
  slow_heating: 2,
  dhw_cold: 2,
  short_cycling: 2,
  discharge_high: 2,
  refrigerant: 1,
  defrost_long: 2,
  defrost_frequent: 2,
  backup_heater: 2,
  pressure_trend: 3,
  flow_trend: 3,
  cop_trend: 2,
};

/** The translation keys of a check's possible cause and recommended checks. */
export function eventTexts(check: HealthCheck, variant?: string | null): { cause: string; checks: string[] } {
  return {
    cause: `monitoring.cause.${variant === 'flow_high' ? 'flow_high' : check}`,
    checks: Array.from({ length: CHECK_COUNTS[check] }, (_, index) => `monitoring.check.${check}.${index + 1}`),
  };
}

function fromIssue(unit: number, time: number, issue: HealthIssue, context: EventContext, maxGapMs: number | undefined): Observation {
  const [key, lowest] = MEASURES[issue.check] ?? [];
  const extremum = issue.variant === 'flow_high' ? 'max' : lowest ?? null;
  return {
    unit,
    code: issue.check,
    time,
    level: levelOf(issue),
    confidence: issue.confidence ?? 'medium',
    origin: issue.origin ?? 'APPLICATION_HEURISTIC',
    reference: issue.reference ?? null,
    variant: issue.variant ?? null,
    value: key === undefined ? null : issue.values[key] ?? null,
    extremum,
    context,
    maxGapMs,
    ...eventTexts(issue.check, issue.variant),
  };
}

export interface HealthUpdate {
  store: EventStore;
  /** What opened, got worse or ended, to decide the notifications. */
  changes: { change: 'opened' | 'aggravated' | 'resolved' | 'inconclusive'; event: MonitoringEvent }[];
}

/**
 * Take one result of checkHealth into the history. Readings that are not fresh add
 * nothing; after a long stretch of them the open records become inconclusive. `enabled`:
 * the checks turned on, to close the records of the others.
 */
export function applyHealth(
  store: EventStore,
  unit: number,
  time: number,
  result: HealthResult,
  options: { context?: EventContext; maxGapMs?: number; enabled?: Readonly<Record<HealthCheck, boolean>> } = {},
): HealthUpdate {
  let next = store;
  const changes: HealthUpdate['changes'] = [];
  const note = (update: EventUpdate) => {
    next = update.store;
    if (update.event && (update.change === 'opened' || update.change === 'aggravated'
      || update.change === 'resolved' || update.change === 'inconclusive')) {
      changes.push({ change: update.change, event: update.event });
    }
  };

  // a condition that did not last its confirmation delay leaves nothing; while its timer runs
  // (a defrost or a missing value pauses it), its candidate stays
  const pending = new Set<string>([...result.pending, ...result.candidates.map((issue) => issue.check)]);
  next = {
    version: 1,
    events: next.events.filter((event) => event.unit !== unit || event.state !== 'CANDIDATE' || pending.has(event.code)
      || Boolean(result.state.active[event.code as HealthCheck] ?? result.state.observations[event.code as HealthCheck])),
  };

  for (const issue of [...result.resolved, ...result.observationsEnded]) {
    // an observation that ends under a problem still raised ends nothing
    if (result.state.active[issue.check] || result.state.observations[issue.check]) continue;
    note(resolveEvent(next, unit, issue.check, time, issue.resolution ?? 'recovered'));
  }
  if (options.enabled) {
    for (const event of next.events) {
      if (event.unit === unit && isOpen(event) && options.enabled[event.code as HealthCheck] === false) {
        note(close(next, event, time, 'INCONCLUSIVE', 'disabled'));
      }
    }
  }
  // only what had a reading this poll is seen again: an old value is never counted twice
  const seen = new Set<HealthCheck>([
    ...result.measured, ...[...result.raised, ...result.aggravated, ...result.observed].map((issue) => issue.check),
  ]);
  for (const check of seen) {
    const active = result.state.active[check];
    const observation = result.state.observations[check];
    const latest = observation ?? active;
    if (!latest) continue;
    const level = Math.min(...[active, observation].flatMap((issue) => (issue ? [levelOf(issue)] : []))) as EventLevel;
    note(observeEvent(next, {
      ...fromIssue(unit, time, { ...latest, level }, options.context ?? {}, options.maxGapMs),
      met: result.met.includes(check),
      worse: result.aggravated.some((issue) => issue.check === check),
    }));
  }
  // not noted as a change: nothing is told, and nothing needs saving before it is confirmed
  for (const issue of result.candidates) {
    next = observeEvent(next, { ...fromIssue(unit, time, issue, options.context ?? {}, options.maxGapMs), candidate: true }).store;
  }
  if (!result.fresh) {
    const lastData = Math.max(0, ...next.events
      .filter((event) => event.unit === unit && isOpen(event) && event.origin !== 'DATA_QUALITY')
      .map((event) => event.lastSeen));
    if (lastData > 0) {
      const lost = markDataLoss(next, unit, time, lastData);
      next = lost.store;
      for (const event of lost.changed) changes.push({ change: 'inconclusive', event });
    }
  }
  return { store: next, changes };
}

/** The code CSNet records when the IoT module lost the cloud: about the data, not the unit. */
const CLOUD_LOST_CODE = -1;
/**
 * The alarms of level 1 (as decoded values): every code the catalogue says stops
 * everything, and the two frost protections.
 */
export const PROTECTION_STOP_CODES: ReadonlySet<number> = new Set([
  75, 76, ...ALARM_CATALOG.filter((entry) => entry.severity === 'critical').map((entry) => entry.code),
]);

/**
 * Take the unit's own alarm code into the history. 0: the unit reports none, which alone
 * ends an alarm, whatever the readings look like. null: not known, nothing changes.
 */
export function applyAlarm(
  store: EventStore,
  unit: number,
  time: number,
  code: number | null,
  options: { description?: string | null; protectionStop?: boolean; context?: EventContext; maxGapMs?: number } = {},
): HealthUpdate {
  if (code === null || !Number.isInteger(code)) return { store, changes: [] };
  let next = store;
  const changes: HealthUpdate['changes'] = [];
  const current = code === 0 ? null : `alarm:${code}`;
  // without the cloud the unit's alarms are not known: none of them is over
  const gone = new Set(code === CLOUD_LOST_CODE ? [] : store.events
    .filter((event) => event.unit === unit && event.code.startsWith('alarm:') && event.code !== current
      && (isOpen(event) || lostEvent(store, unit, event.code) !== null))
    .map((event) => event.code));
  for (const lost of gone) {
    const update = resolveEvent(next, unit, lost, time, 'alarm_cleared');
    next = update.store;
    if (update.event) changes.push({ change: 'resolved', event: update.event });
  }
  if (current !== null) {
    const stop = options.protectionStop ?? PROTECTION_STOP_CODES.has(decodeCode(code).value);
    const cloud = code === CLOUD_LOST_CODE;
    let level: EventLevel = stop ? 1 : 2;
    if (cloud) level = 4;
    const update = observeEvent(next, {
      unit,
      code: current,
      nativeCode: code,
      time,
      level,
      confidence: 'high',
      origin: cloud ? 'DATA_QUALITY' : 'MANUFACTURER_ALARM',
      context: {
        display: displayCode(code),
        ...(options.description ? { description: options.description.slice(0, MAX_COMMENT) } : {}),
        ...options.context,
      },
      maxGapMs: options.maxGapMs,
    });
    next = update.store;
    if (update.event && (update.change === 'opened' || update.change === 'aggravated')) {
      changes.push({ change: update.change, event: update.event });
    }
  }
  return { store: next, changes };
}

/** Levels 1 and 2 are always notified, level 3 only when asked, level 4 never. */
export function notifiable(level: EventLevel, options: { maintenance?: boolean } = {}): boolean {
  return level <= 2 || (level === 3 && options.maintenance === true);
}

/**
 * Whether to notify a change: by level (notifiable), candidates never; an end only when
 * the problem was notified. What is still marked notified is not told as new.
 */
export function notificationFor(
  change: EventChange,
  event: MonitoringEvent,
  options: { maintenance?: boolean } = {},
): 'opened' | 'aggravated' | 'resolved' | null {
  if (change === 'resolved') return event.notifiedLevel === null ? null : 'resolved';
  if (change !== 'opened' && change !== 'aggravated') return null;
  if (event.state === 'CANDIDATE' || !notifiable(event.level, options)) return null;
  // the same thing again at the same level is not news (see RENOTIFY_MS)
  if (event.notifiedLevel === null) return change;
  return event.level < event.notifiedLevel ? 'aggravated' : null;
}

function update(store: EventStore, id: string, apply: (event: MonitoringEvent) => MonitoringEvent): EventStore {
  const event = store.events.find((item) => item.id === id);
  return event ? replace(store, apply(event)) : store;
}

export function markNotified(store: EventStore, id: string, time?: number): EventStore {
  return update(store, id, (event) => ({ ...event, notifiedLevel: event.level, notifiedAt: time ?? event.lastSeen }));
}

export function markEndTold(store: EventStore, id: string, time: number): EventStore {
  return update(store, id, (event) => ({ ...event, resolvedToldAt: time }));
}

export function acknowledgeEvent(store: EventStore, id: string): EventStore {
  return update(store, id, (event) => (event.state === 'ACTIVE' ? { ...event, state: 'ACKNOWLEDGED' } : event));
}

/**
 * A user's text: no control or direction characters, bounded; null when nothing is left.
 * '<' and '>' are kept ("< 1 bar"): every output escapes what it writes.
 */
export function sanitizeText(value: unknown, max = MAX_COMMENT): string | null {
  if (typeof value !== 'string') return null;
  const text = value
    // eslint-disable-next-line no-control-regex -- that is the point
    .replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2066-\u2069]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max)
    .trim();
  return text === '' ? null : text;
}

export function commentEvent(store: EventStore, id: string, comment: unknown): EventStore {
  return update(store, id, (event) => ({ ...event, comment: sanitizeText(comment) }));
}

export function linkIntervention(store: EventStore, id: string, interventionId: string): EventStore {
  return update(store, id, (event) => (event.interventions.includes(interventionId)
    ? event
    : { ...event, interventions: [...event.interventions, interventionId].slice(-MAX_EPISODES) }));
}

/** Drop closed records too old, then the oldest closed ones of a unit that has too many. */
export function pruneEvents(store: EventStore, time: number): EventStore {
  const recent = store.events.filter((event) => isOpen(event) || time - event.lastSeen <= EVENT_MAX_AGE_MS);
  const kept = new Map<number, number>();
  const events = [...recent]
    .sort((a, b) => Number(isOpen(b)) - Number(isOpen(a)) || b.lastSeen - a.lastSeen)
    .filter((event) => {
      const count = (kept.get(event.unit) ?? 0) + 1;
      kept.set(event.unit, count);
      return count <= MAX_EVENTS_PER_UNIT;
    })
    .sort((a, b) => a.firstSeen - b.firstSeen);
  return { version: 1, events };
}

const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);
const record = (value: unknown): Record<string, unknown> => (
  typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : {});
const string = (value: unknown, max = 200) => (typeof value === 'string' ? value.slice(0, max) : null);
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
const level = (value: unknown): EventLevel | null => (value === 1 || value === 2 || value === 3 || value === 4 ? value : null);

const ORIGINS: readonly RuleOrigin[] = ['MANUFACTURER_ALARM', 'MANUFACTURER_PROTECTION', 'MANUFACTURER_OPERATING_RANGE',
  'INSTALLER_SETTING', 'APPLICATION_HEURISTIC', 'STATISTICAL_DEVIATION', 'DATA_QUALITY'];

function storedEvent(value: unknown): MonitoringEvent | null {
  const item = record(value);
  const {
    unit, firstSeen, lastSeen, confidence, origin, state, extremum,
  } = item;
  const id = string(item.id);
  const code = string(item.code);
  const stored = level(item.level);
  if (!id || !code || stored === null || !finite(unit) || !finite(firstSeen) || !finite(lastSeen)) return null;
  if (!EVENT_STATES.includes(state as EventState) || !ORIGINS.includes(origin as RuleOrigin)) return null;
  const number = (entry: unknown) => (finite(entry) ? entry : null);
  return {
    id,
    unit,
    code,
    nativeCode: number(item.nativeCode),
    state: state as EventState,
    level: stored,
    confidence: confidence === 'high' || confidence === 'low' ? confidence : 'medium',
    origin: origin as RuleOrigin,
    reference: string(item.reference),
    variant: string(item.variant),
    firstSeen,
    lastSeen,
    observedMs: Math.max(0, number(item.observedMs) ?? 0),
    lastMet: item.lastMet !== false,
    occurrences: Math.max(1, number(item.occurrences) ?? 1),
    episodes: list(item.episodes).map(record).flatMap((episode): EventEpisode[] => (finite(episode.start)
      ? [{ start: episode.start, end: number(episode.end), extreme: number(episode.extreme) }] : [])).slice(-MAX_EPISODES),
    extremum: extremum === 'min' || extremum === 'max' ? extremum : null,
    extreme: number(item.extreme),
    samples: list(item.samples).filter(finite).slice(-MAX_EVENT_SAMPLES),
    context: Object.fromEntries(Object.entries(record(item.context)).slice(0, 30)
      .filter(([, entry]) => entry === null || ['string', 'boolean'].includes(typeof entry) || finite(entry))) as EventContext,
    cause: string(item.cause),
    checks: list(item.checks).filter((entry): entry is string => typeof entry === 'string').slice(0, 10),
    resolvedAt: number(item.resolvedAt),
    resolution: EVENT_RESOLUTIONS.includes(item.resolution as EventResolution) ? item.resolution as EventResolution : null,
    comment: sanitizeText(item.comment),
    interventions: list(item.interventions).filter((entry): entry is string => typeof entry === 'string').slice(-MAX_EPISODES),
    notifiedLevel: level(item.notifiedLevel),
    notifiedAt: number(item.notifiedAt),
    resolvedToldAt: number(item.resolvedToldAt),
  };
}

/** The history read back, from an object or its JSON; anything malformed is left out. */
export function storedEvents(value: unknown): EventStore {
  let data = value;
  if (typeof value === 'string') {
    try {
      data = JSON.parse(value);
    } catch {
      return emptyEventStore();
    }
  }
  return { version: 1, events: list(record(data).events).map(storedEvent).filter((event): event is MonitoringEvent => event !== null) };
}
