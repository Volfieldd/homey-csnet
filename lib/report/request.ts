/*
 * What the settings page asks of the report, what the report asks of the app, and the
 * routes between them. Days are local (Homey's time zone), YYYY-MM-DD, both included.
 *
 * Routes (app Web API, signed-in users only; none is public, nothing is written where
 * Homey serves files without signing in):
 *
 *   GET    /maintenance                      -> MaintenanceState
 *   PUT    /maintenance/profile              { unit, profile: UnitProfile } -> UnitProfile
 *   GET    /report/availability?unit&from&to -> Availability
 *   POST   /report                           ReportRequest -> { job }
 *   GET    /report/status?job                -> JobStatus
 *   GET    /report/preview?job               -> { html }
 *   GET    /report/file?job&format           -> ReportFile (format: FileFormat)
 *   DELETE /report?job                       -> true   (cancel or forget)
 *   GET    /events?unit                      -> EventView[]
 *   POST   /events/acknowledge               { unit, id } -> true
 *   POST   /events/comment                   { unit, id, comment } -> true
 *   GET    /interventions?unit               -> Intervention[]
 *   POST   /interventions                    Intervention input (without id to create) -> Intervention
 *   DELETE /interventions?unit&id            -> true
 *   DELETE /data                             -> true   (journal, history, events, interventions)
 *
 * Errors are thrown with a message already in the user's language.
 */
import type { Sample, QuarterBucket } from '../history/types.js';
import type { ModelProfile, UnitProfile } from '../manufacturer/types.js';
import type { MonitoringEvent } from '../monitoring/events.js';
import type { Intervention, ObservedChange } from '../monitoring/interventions.js';
import type { Units } from '../units.js';
import type { KeyValue } from './model.js';

export type ReportKind = 'summary' | 'detailed';

/** The sections a detailed report may hold, in order. */
export const REPORT_SECTIONS = [
  'priorities', 'hydraulic', 'compressor', 'thermal', 'energy', 'dhw_defrost',
  'refrigerant', 'events', 'comparison', 'checklist',
] as const;
export type ReportSection = typeof REPORT_SECTIONS[number];

export interface Period {
  from: string;
  to: string;
}

export type ComparisonRequest =
  | { mode: 'periods'; before: Period; after: Period }
  | { mode: 'intervention'; interventionId: string; days: number }
  | { mode: 'pump_speed'; first: number; second: number };

export interface ReportRequest {
  unit: number;
  period: Period;
  kind: ReportKind;
  /** Empty: all of them. */
  sections: ReportSection[];
  note: string;
  technicianNote: string;
  comparison: ComparisonRequest | null;
}

/** Longest period of one report (days). */
export const MAX_PERIOD_DAYS = 400;
export const MAX_NOTE = 2000;

export interface Availability {
  requested: Period;
  /** First and last day with anything, within the request. */
  available: Period | null;
  rows: number;
  /** 0..1 of the readings expected over the requested period, or null. */
  coverage: number | null;
  usableDays: number;
  events: number;
  /** Names of the metrics never seen over the period, translated. */
  unavailable: string[];
  resolution: 'minute' | 'quarter' | 'mixed' | 'none';
  journalEnabled: boolean;
  /** Translated limitations. */
  notes: string[];
  /** Each measure seen, with its quality in a word, both translated. */
  quality: { metric: string; rating: string }[];
  /** Pump speeds held for a while outside hot water, to compare. */
  speeds: number[];
}

export interface JobStatus {
  state: 'running' | 'done' | 'failed' | 'cancelled';
  /** 0..1 */
  progress: number;
  error: string | null;
}

export type FileFormat = 'pdf' | 'html' | 'events_csv' | 'data_csv';

export interface ReportFile {
  filename: string;
  mime: string;
  base64: string;
}

/** An event as the settings page lists it: translated, nothing to compute. */
export interface EventView {
  id: string;
  code: string;
  title: string;
  level: 1 | 2 | 3 | 4;
  state: MonitoringEvent['state'];
  stateLabel: string;
  firstSeen: number;
  lastSeen: number;
  occurrences: number;
  comment: string | null;
  /** Everything else recorded, translated, a line each. */
  details?: KeyValue[];
  /** Ids of the interventions linked. */
  interventions?: string[];
}

export interface MaintenanceUnit {
  id: number;
  name: string;
  profile: UnitProfile;
  /** What CSNet's readings suggest, translated, for the user to confirm; or null. */
  suggestion: { profileId: string | null; label: string } | null;
}

export interface MaintenanceState {
  units: MaintenanceUnit[];
  profiles: Pick<ModelProfile, 'id' | 'name'>[];
  journalEnabled: boolean;
  /** interventionDays null: declared interventions are kept for good. */
  retention: { journalDays: number; historyDays: number; interventionDays: number | null };
  /** Bytes used on Homey now, and the estimate at these settings. */
  storage: { used: number; estimated: number; capped?: boolean };
  /** Today, in Homey's time zone. */
  today: string;
}

/** What a report is built from: the app gives it, tests fake it. All for one unit. */
export interface ReportSources {
  unit: number;
  unitName: string;
  appVersion: string;
  language: string;
  timeZone: string;
  units: Units;
  /** Translate a key of locales/*.json, with __name__ values. */
  t(key: string, values?: Record<string, string | number>): string;
  now(): number;
  journalEnabled: boolean;
  pollIntervalMs: number;
  unitProfile: UnitProfile;
  /** The short cycle limits the user set; the defaults without. */
  shortCycling?: { startsPerHour: number; medianRunMinutes: number };
  /** Days with minute readings, newest first. */
  journalDays(): Promise<string[]>;
  /** The minute readings of this unit for one day, oldest first; [] without any. */
  readDay(day: string): Promise<Sample[]>;
  /** 15 minute buckets, one day at a time, oldest first. */
  quarterDays(from: string, to: string): AsyncIterable<{ day: string; buckets: QuarterBucket[] }>;
  /** The stored summary of a day (JSON), so that days past the journal stay in reports. */
  readDigest(day: string): Promise<string | null>;
  writeDigest(day: string, json: string): Promise<void>;
  digestDays(): Promise<string[]>;
  events(): MonitoringEvent[];
  interventions(): Intervention[];
  /** The settings changes the app noted as they happened, kept longer than the journal. */
  observedChanges?(): ObservedChange[];
}

/** The report jobs of the app: one build at a time, results kept in memory a few minutes. */
export interface ReportService {
  availability(unit: number, period: Period): Promise<Availability>;
  start(request: ReportRequest): { job: string };
  status(job: string): JobStatus;
  preview(job: string): { html: string };
  file(job: string, format: FileFormat): ReportFile;
  cancel(job: string): void;
}
