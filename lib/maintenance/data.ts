/*
 * What the app remembers of the maintenance besides the readings: the event log, the
 * interventions, the model of each unit and the settings changes seen. Kept in the app's
 * settings (for signed-in users only, not in /userdata) and bounded in size.
 */
import { levelOf, type HealthCheck, type HealthResult } from '../health.js';
import { parseUnitProfile } from '../manufacturer/profiles.js';
import { GENERIC_PROFILE_ID, type UnitProfile } from '../manufacturer/types.js';
import {
  acknowledgeEvent, applyAlarm, applyHealth, commentEvent, DATA_LOSS_MS, emptyEventStore, endTold, isOpen, lostEvent,
  markDataLoss, markEndTold, markNotified, notifiable, notificationFor, openEvent, PERSISTENT_MS, pruneEvents,
  RESOLVED_QUIET_MS, storedEvents, type EventContext, type EventStore, type MonitoringEvent,
} from '../monitoring/events.js';
import {
  detectChanges, emptyObservedState, pruneInterventions, removeIntervention, saveIntervention, storedInterventions, type Intervention,
  type ObservedChange, type ObservedSample, type ObservedState,
} from '../monitoring/interventions.js';

/** The app settings used. */
export interface SettingsStore {
  get(key: string): unknown;
  set(key: string, value: unknown): unknown;
  unset(key: string): unknown;
}

export const DATA_KEYS = {
  events: 'maintenance_events',
  interventions: 'maintenance_interventions',
  profiles: 'maintenance_profiles',
  observed: 'maintenance_observed',
  lastData: 'maintenance_last_data',
} as const;

/** Changes are written at once; what only grows with time, this often, and only if it changed. */
export const SAVE_EVERY_MS = 10 * 60_000;
/** The time of the last reading only matters to tell a gap of hours. */
const SAVE_LAST_DATA_MS = 3_600_000;
/** Past this, the oldest closed events go. */
export const MAX_EVENTS_BYTES = 1024 * 1024;
/** Observed settings changes are kept this long, within a count that only guards the size. */
export const OBSERVED_CHANGE_AGE_MS = 400 * 86_400_000;
export const MAX_OBSERVED_CHANGES = 1000;

/** Something to tell the user. */
export interface Notice {
  kind: 'opened' | 'aggravated' | 'resolved';
  event: MonitoringEvent;
}

export interface PollOptions {
  context?: EventContext;
  maxGapMs?: number;
  enabled?: Readonly<Record<HealthCheck, boolean>>;
  /** The unit's own alarm code as CSNet gives it (rawAlarmCode), and what it says. */
  alarm?: { code: number | null; description: string | null };
  /** Notify level 3 too. */
  maintenance?: boolean;
}

interface Observed {
  state: ObservedState;
  changes: ObservedChange[];
}

const record = (value: unknown): Record<string, unknown> => (
  typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : {});
const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);

function storedObserved(value: unknown): Observed {
  const { state, changes } = record(value);
  const {
    speeds, plateau, curves, thresholds,
  } = record(state);
  const entries = <T>(object: unknown, valid: (item: unknown) => item is T) => Object.fromEntries(
    Object.entries(record(object)).filter((entry): entry is [string, T] => valid(entry[1])),
  );
  return {
    state: {
      speeds: (Array.isArray(speeds) ? speeds.map(record) : [])
        .flatMap((item) => (finite(item.time) && finite(item.speed) ? [{ time: item.time, speed: item.speed }] : [])),
      plateau: finite(plateau) ? plateau : null,
      curves: entries(curves, (item): item is string => typeof item === 'string'),
      thresholds: entries(thresholds, finite),
    },
    changes: (Array.isArray(changes) ? changes : []).filter((item): item is ObservedChange => finite(record(item).time))
      .slice(-MAX_OBSERVED_CHANGES),
  };
}

export class MaintenanceData {

  private events: EventStore;
  private list: Intervention[];
  private profiles: Record<string, UnitProfile> = {};
  private observed: Record<string, Observed> = {};
  /** When each unit's last fresh reading was. */
  private lastData: Record<string, number> = {};
  private eventsSavedAt = 0;
  private lastDataSavedAt = 0;
  /** What the settings hold, not to write the same again. */
  private savedEvents: string;
  private savedObserved: string;

  constructor(private readonly settings: SettingsStore, private readonly now: () => number) {
    this.events = storedEvents(settings.get(DATA_KEYS.events));
    this.list = storedInterventions(settings.get(DATA_KEYS.interventions));
    for (const [unit, value] of Object.entries(record(settings.get(DATA_KEYS.profiles)))) {
      const profile = parseUnitProfile(value);
      if (profile) this.profiles[unit] = profile;
    }
    for (const [unit, value] of Object.entries(record(settings.get(DATA_KEYS.observed)))) {
      this.observed[unit] = storedObserved(value);
    }
    for (const [unit, time] of Object.entries(record(settings.get(DATA_KEYS.lastData)))) {
      if (finite(time)) this.lastData[unit] = time;
    }
    this.savedEvents = JSON.stringify(this.events);
    this.savedObserved = this.observedKey();
  }

  /** Take one poll of a unit into the event log; what to notify. */
  healthPoll(unit: number, time: number, result: HealthResult, options: PollOptions = {}): Notice[] {
    const {
      context, maxGapMs, enabled, alarm,
    } = options;
    let lost = false;
    if (result.fresh) {
      // back after a long stop of the app: what was open could not be followed meanwhile
      lost = this.loseData(unit, time);
      this.lastData[unit] = time;
    }
    const health = applyHealth(this.events, unit, time, result, { context, maxGapMs, enabled });
    let next = health.store;
    let code = alarm?.code ?? null;
    // old readings add nothing, but never hide an alarm not yet logged
    if (code !== null && !result.fresh
      && (code <= 0 || openEvent(next, unit, `alarm:${code}`) || lostEvent(next, unit, `alarm:${code}`))) code = null;
    const native = applyAlarm(next, unit, time, code, { description: alarm?.description, context, maxGapMs });
    next = native.store;
    this.events = next;

    const changes = [...health.changes, ...native.changes];
    const news = new Set<string>([...result.raised, ...result.aggravated].map((issue) => issue.check));
    const notices: Notice[] = [];
    for (const { change, event } of changes) {
      // an end is told later, once it has lasted (below)
      if (change === 'inconclusive' || change === 'resolved') continue;
      if (!event.code.startsWith('alarm:') && !news.has(event.code)) {
        // a problem already there before the log knew it (update of the app, log deleted): told
        // then. An earlier version stored no level, and notified all of them.
        const issue = result.state.active[event.code as HealthCheck];
        if (change === 'opened' && issue && (issue.level === undefined || levelOf(issue) <= 2)) {
          this.events = markNotified(this.events, event.id, time);
        }
        continue;
      }
      const kind = notificationFor(change, event, { maintenance: options.maintenance });
      if (kind) notices.push({ kind: kind === 'aggravated' && event.notifiedLevel === null ? 'opened' : kind, event });
    }
    const late = this.lateNotices(unit, time, result.fresh, options.maintenance);
    notices.push(...late);
    if (lost || changes.length > 0 || late.length > 0 || time - this.eventsSavedAt >= SAVE_EVERY_MS) this.saveEvents(time);
    if (result.fresh && time - this.lastDataSavedAt >= SAVE_LAST_DATA_MS) this.saveLastData(time);
    return notices;
  }

  /**
   * The ends that have lasted RESOLVED_QUIET_MS, and what came back after its end was told
   * and has lasted PERSISTENT_MS. Marked here: each is given once.
   */
  private lateNotices(unit: number, time: number, fresh: boolean, maintenance?: boolean): Notice[] {
    const notices: Notice[] = [];
    for (const event of this.eventsOf(unit)) {
      if (event.state === 'RESOLVED') {
        if (event.resolution !== 'manual' && event.notifiedAt !== null && !endTold(event)
          && time - (event.resolvedAt ?? event.lastSeen) >= RESOLVED_QUIET_MS && notificationFor('resolved', event)) {
          this.events = markEndTold(this.events, event.id, time);
          notices.push({ kind: 'resolved', event });
        }
      } else if (fresh && isOpen(event) && event.state !== 'CANDIDATE' && endTold(event)
        && notifiable(event.level, { maintenance })
        && time - (event.episodes[event.episodes.length - 1]?.start ?? time) >= PERSISTENT_MS) {
        this.events = markNotified(this.events, event.id, time);
        notices.push({ kind: 'opened', event });
      }
    }
    return notices;
  }

  /** A poll without readings: after DATA_LOSS_MS, what was open becomes inconclusive. */
  dataLoss(unit: number, time: number): void {
    if (this.loseData(unit, time)) this.saveEvents(time);
  }

  private loseData(unit: number, time: number): boolean {
    const last = this.lastData[unit];
    if (last === undefined || time - last < DATA_LOSS_MS) return false;
    const { store, changed } = markDataLoss(this.events, unit, time, last);
    this.events = store;
    return changed.length > 0;
  }

  eventsOf(unit: number): MonitoringEvent[] {
    return this.events.events.filter((event) => event.unit === unit);
  }

  event(unit: number, id: string): MonitoringEvent | null {
    return this.events.events.find((event) => event.unit === unit && event.id === id) ?? null;
  }

  notified(id: string): void {
    this.events = markNotified(this.events, id, this.now());
    this.saveEvents(this.now());
  }

  acknowledge(id: string): void {
    this.events = acknowledgeEvent(this.events, id);
    this.saveEvents(this.now());
  }

  comment(id: string, comment: string): void {
    this.events = commentEvent(this.events, id, comment);
    this.saveEvents(this.now());
  }

  interventionsOf(unit: number): Intervention[] {
    return this.list.filter((item) => item.unit === unit);
  }

  intervention(unit: number, id: string): Intervention | null {
    return this.list.find((item) => item.unit === unit && item.id === id) ?? null;
  }

  /** Add or replace one, and link it to its events; false when the list is full. */
  saveIntervention(intervention: Intervention): boolean {
    const next = saveIntervention(this.list, intervention);
    if (!next) return false;
    this.list = next;
    this.settings.set(DATA_KEYS.interventions, this.list);
    this.link(intervention.id, intervention.events);
    return true;
  }

  removeIntervention(id: string): void {
    this.list = removeIntervention(this.list, id);
    this.settings.set(DATA_KEYS.interventions, this.list);
    this.link(id, []);
  }

  /** Delete the interventions older than the retention chosen; null: none. */
  pruneInterventions(days: number | null): void {
    const kept = new Set(pruneInterventions(this.list, this.now(), days).map((item) => item.id));
    for (const { id } of this.list) if (!kept.has(id)) this.removeIntervention(id);
  }

  /** Make the events `ids`, and only them, refer to an intervention. */
  private link(intervention: string, ids: readonly string[]): void {
    this.events = {
      version: 1,
      events: this.events.events.map((event) => {
        const wanted = ids.includes(event.id);
        if (wanted === event.interventions.includes(intervention)) return event;
        const others = event.interventions.filter((item) => item !== intervention);
        return { ...event, interventions: wanted ? [...others, intervention] : others };
      }),
    };
    this.saveEvents(this.now());
  }

  /** The unit's model as declared; the generic one until then. */
  profileOf(unit: number): UnitProfile {
    return this.profiles[unit] ?? {
      profileId: GENERIC_PROFILE_ID, status: 'detected', indoorRef: null, outdoorRef: null, lastMaintenance: null,
    };
  }

  setProfile(unit: number, profile: UnitProfile): void {
    this.profiles = { ...this.profiles, [unit]: profile };
    this.settings.set(DATA_KEYS.profiles, this.profiles);
  }

  /** Note a change of settings the readings show (never read from the heat pump). */
  observe(unit: number, sample: ObservedSample): ObservedChange[] {
    const before = this.observed[unit] ?? { state: emptyObservedState(), changes: [] };
    const { state, changes } = detectChanges(before.state, sample);
    const kept = [...before.changes, ...changes].filter((change) => sample.time - change.time <= OBSERVED_CHANGE_AGE_MS);
    this.observed[unit] = { state, changes: kept.slice(-MAX_OBSERVED_CHANGES) };
    this.saveObserved();
    return changes;
  }

  observedChanges(unit: number): ObservedChange[] {
    return this.observed[unit]?.changes ?? [];
  }

  /** Delete the events, the interventions and what was seen; the units' models stay. */
  clear(): void {
    this.events = emptyEventStore();
    this.list = [];
    this.observed = {};
    this.lastData = {};
    this.lastDataSavedAt = 0;
    this.savedEvents = JSON.stringify(this.events);
    this.savedObserved = this.observedKey();
    for (const key of [DATA_KEYS.events, DATA_KEYS.interventions, DATA_KEYS.observed, DATA_KEYS.lastData]) this.settings.unset(key);
  }

  /** Write what is only in memory: before the app stops. */
  flush(): void {
    this.saveEvents(this.now());
    this.saveObserved();
    if (Object.keys(this.lastData).length > 0) this.saveLastData(this.now());
  }

  /** What was observed, without the readings of the speed stretch in progress. */
  private observedKey(): string {
    return JSON.stringify(Object.entries(this.observed).map(([unit, { state, changes }]) => (
      [unit, state.plateau, state.curves, state.thresholds, changes])));
  }

  private saveObserved(): void {
    const key = this.observedKey();
    if (key === this.savedObserved) return;
    this.savedObserved = key;
    this.settings.set(DATA_KEYS.observed, this.observed);
  }

  private saveLastData(time: number): void {
    this.lastDataSavedAt = time;
    this.settings.set(DATA_KEYS.lastData, this.lastData);
  }

  private saveEvents(time: number): void {
    this.eventsSavedAt = time;
    let { events } = pruneEvents(this.events, time);
    let bytes = JSON.stringify(events).length;
    if (bytes > MAX_EVENTS_BYTES) {
      const gone = new Set<string>();
      for (const event of events.filter((item) => !isOpen(item)).sort((a, b) => a.lastSeen - b.lastSeen)) {
        if (bytes <= MAX_EVENTS_BYTES) break;
        gone.add(event.id);
        bytes -= JSON.stringify(event).length + 1;
      }
      events = events.filter((event) => !gone.has(event.id));
    }
    this.events = { version: 1, events };
    const text = JSON.stringify(this.events);
    if (text === this.savedEvents) return;
    this.savedEvents = text;
    this.settings.set(DATA_KEYS.events, this.events);
  }

}
