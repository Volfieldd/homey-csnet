/*
 * The app's maintenance side: what is kept (journal, history, event log, interventions)
 * and what the settings page asks, by the routes of lib/report/request.ts.
 */
import { randomUUID } from 'node:crypto';
import { sampleFromRow, parseCsv } from '../history/schema.js';
import { buildQuarters } from '../history/quarters.js';
import { estimateSize, resolveRetention, type Retention } from '../history/retention.js';
import type { HistoryStore } from '../history/store.js';
import type { Journal, JournalRow } from '../journal.js';
import {
  parseUnitProfile, profileById, PROFILES, suggestProfile,
} from '../manufacturer/profiles.js';
import type { UnitProfile } from '../manufacturer/types.js';
import { isOpen } from '../monitoring/events.js';
import { parseIntervention, type Intervention } from '../monitoring/interventions.js';
import type {
  Availability, EventView, JobStatus, MaintenanceState, ReportFile, ReportService, ReportSources,
} from '../report/request.js';
import type { Units } from '../units.js';
import { MaintenanceData, type SettingsStore } from './data.js';
import { localDay } from './days.js';
import {
  readFormat, readId, readPeriod, readReportRequest, readUnit, record, type InputContext,
} from './input.js';
import { createSources } from './sources.js';
import { eventTitle, type Translate } from './texts.js';

/** App settings, set by the settings page. */
export const SETTING_JOURNAL = 'journal';
export const SETTING_JOURNAL_DAYS = 'retention_journal_days';
export const SETTING_HISTORY_DAYS = 'retention_history_days';
/** The journal of an earlier version has been summed up into the history. */
const SETTING_IMPORTED = 'history_imported';
/** Report jobs remembered, to cancel them when the data is deleted. */
const MAX_JOBS = 50;

/** A heat pump of this app. */
export interface UnitInfo {
  id: number;
  name: string;
  /** heatingStatus of CSNet, when read. */
  unitModel: number | null;
  ouCapacityCode: number | null;
}

/** What the app gives. */
export interface MaintenanceHost {
  settings: SettingsStore;
  units(): UnitInfo[];
  t: Translate;
  language(): string;
  timeZone(): string;
  appVersion(): string;
  displayUnits(): Units;
  now(): number;
  pollIntervalMs(): number;
  error(message: string, err: unknown): void;
}

export interface MaintenanceOptions {
  host: MaintenanceHost;
  journal: Journal;
  history: HistoryStore;
  createReports(sourcesFor: (unit: number) => ReportSources): ReportService;
}

export class Maintenance {

  readonly data: MaintenanceData;
  private readonly host: MaintenanceHost;
  private readonly journal: Journal;
  private readonly history: HistoryStore;
  private readonly reports: ReportService;
  private readonly jobs = new Set<string>();
  /** Raised when data is deleted, so that nothing running writes it back. */
  private generation = 0;

  constructor({
    host, journal, history, createReports,
  }: MaintenanceOptions) {
    this.host = host;
    this.journal = journal;
    this.history = history;
    this.data = new MaintenanceData(host.settings, () => host.now());
    this.reports = createReports((unit) => this.sources(unit));
  }

  get journalEnabled(): boolean {
    return this.host.settings.get(SETTING_JOURNAL) === true;
  }

  get retention(): Retention {
    const history = this.host.settings.get(SETTING_HISTORY_DAYS);
    return resolveRetention({
      journalDays: this.host.settings.get(SETTING_JOURNAL_DAYS), quarterDays: history, digestDays: history,
    });
  }

  private get today(): string {
    return localDay(this.host.now(), this.host.timeZone());
  }

  /** Apply the retention chosen, then drop what is past it (also with the journal off). */
  async applyRetention(): Promise<void> {
    const { retention } = this;
    this.journal.configure({ days: retention.journalDays, maxBytes: retention.journalMaxBytes });
    this.history.configure(retention);
    await this.journal.purge(this.today).catch((err) => this.host.error('Could not purge the journal', err));
    await this.history.purge(this.today);
  }

  /**
   * Keep a reading, when the journal is on; off, nothing of the readings is kept. A full
   * disk must not stop the monitoring.
   */
  async record(row: JournalRow): Promise<void> {
    if (!this.journalEnabled) return;
    await this.journal.append(this.today, row).catch((err) => this.host.error('Could not write the journal', err));
    const sample = sampleFromRow(row);
    if (sample) await this.history.record(sample);
  }

  /** Once: sum up into the history what the journal held before there was one. */
  async importJournal(): Promise<void> {
    if (!this.journalEnabled || this.host.settings.get(SETTING_IMPORTED) === true) return;
    const { generation } = this;
    // a day at a time: the journal is large
    for (const day of (await this.journal.days()).reverse()) {
      const csv = await this.journal.read(day);
      if (csv === null) continue;
      const samples = parseCsv(csv);
      for (const unit of new Set(samples.map((sample) => sample.unit))) {
        if (generation !== this.generation) return;
        if (!await this.history.saveQuarters(unit, buildQuarters(samples, unit))) return;
      }
    }
    this.host.settings.set(SETTING_IMPORTED, true);
  }

  async flush(): Promise<void> {
    this.data.flush();
    await this.history.flush();
  }

  /** Delete the recorded readings: the journal and the history. */
  async clearReadings(): Promise<void> {
    this.generation++;
    for (const job of this.jobs) this.cancel(job);
    this.jobs.clear();
    await this.journal.clear();
    await this.history.clear();
  }

  /** Delete the readings, the events and the interventions. */
  async clearData(): Promise<true> {
    await this.clearReadings();
    this.data.clear();
    return true;
  }

  private cancel(job: string): void {
    try {
      this.reports.cancel(job);
    } catch {
      // already forgotten
    }
  }

  private sources(unit: number): ReportSources {
    // the routes check the unit; the report service also asks for unit 0, for its words
    const info = this.host.units().find((item) => item.id === unit);
    const { generation } = this;
    return createSources({
      unit,
      unitName: info?.name ?? '',
      appVersion: this.host.appVersion(),
      language: this.host.language(),
      timeZone: this.host.timeZone(),
      units: this.host.displayUnits(),
      t: (key, values) => this.host.t(key, values),
      now: () => this.host.now(),
      journalEnabled: this.journalEnabled,
      pollIntervalMs: this.host.pollIntervalMs(),
      unitProfile: this.data.profileOf(unit),
      journal: this.journal,
      history: this.history,
      data: this.data,
      keep: () => generation === this.generation,
    });
  }

  private input(): InputContext {
    return { t: this.host.t, units: this.host.units().map((unit) => unit.id), today: this.today };
  }

  async state(): Promise<MaintenanceState> {
    const { t } = this.host;
    const units = this.host.units();
    const { retention } = this;
    const estimate = estimateSize(retention, Math.max(1, units.length), this.host.pollIntervalMs());
    const usage = await this.history.usage();
    return {
      units: units.map((unit) => {
        const guess = suggestProfile(unit);
        const profile = profileById(guess.profileId);
        let suggestion = null;
        if (profile) suggestion = { profileId: profile.id, label: t('maintenance.suggestion.probable', { name: profile.name }) };
        else if (guess.series) suggestion = { profileId: null, label: t('maintenance.suggestion.series', { series: guess.series }) };
        return {
          id: unit.id, name: unit.name, profile: this.data.profileOf(unit.id), suggestion,
        };
      }),
      profiles: PROFILES.map(({ id, name, generic }) => ({ id, name: generic ? t('manufacturer.profile.generic') : name })),
      journalEnabled: this.journalEnabled,
      retention: { journalDays: retention.journalDays, historyDays: retention.quarterDays },
      storage: {
        used: await this.journal.size() + usage.total,
        estimated: Math.min(estimate.journal, retention.journalMaxBytes)
          + Math.min(estimate.quarters + estimate.digests, retention.historyMaxBytes),
      },
      today: this.today,
    };
  }

  putProfile(body: unknown): UnitProfile {
    const context = this.input();
    const { unit, profile } = record(body);
    const id = readUnit(unit, context);
    const parsed = parseUnitProfile(profile, context.today);
    if (!parsed) throw new Error(context.t('maintenance.error.profile'));
    this.data.setProfile(id, parsed);
    return parsed;
  }

  availability(query: unknown): Promise<Availability> {
    const context = this.input();
    const unit = readUnit(record(query).unit, context);
    return this.reports.availability(unit, readPeriod(query, context));
  }

  startReport(body: unknown): { job: string } {
    const request = readReportRequest(body, this.input(), (unit, id) => this.data.intervention(unit, id) !== null);
    const started = this.reports.start(request);
    this.jobs.add(started.job);
    for (const job of this.jobs) {
      if (this.jobs.size <= MAX_JOBS) break;
      this.jobs.delete(job);
    }
    return started;
  }

  reportStatus(query: unknown): JobStatus {
    return this.reports.status(readId(record(query).job, this.input(), 'request'));
  }

  reportPreview(query: unknown): { html: string } {
    return this.reports.preview(readId(record(query).job, this.input(), 'request'));
  }

  reportFile(query: unknown): ReportFile {
    const context = this.input();
    const { job, format } = record(query);
    return this.reports.file(readId(job, context, 'request'), readFormat(format, context));
  }

  cancelReport(query: unknown): true {
    const job = readId(record(query).job, this.input(), 'request');
    this.reports.cancel(job);
    this.jobs.delete(job);
    return true;
  }

  /** A unit's events: the open ones first, then the last seen. */
  events(query: unknown): EventView[] {
    const unit = readUnit(record(query).unit, this.input());
    const { t } = this.host;
    return this.data.eventsOf(unit)
      .sort((a, b) => Number(isOpen(b)) - Number(isOpen(a)) || b.lastSeen - a.lastSeen)
      .map((event) => ({
        id: event.id,
        code: event.code,
        title: eventTitle(event, t, this.host.language()),
        level: event.level,
        state: event.state,
        stateLabel: t(`monitoring.state.${event.state}`),
        firstSeen: event.firstSeen,
        lastSeen: event.lastSeen,
        occurrences: event.occurrences,
        comment: event.comment,
      }));
  }

  private knownEvent(body: unknown, context: InputContext): string {
    const { unit, id } = record(body);
    const event = this.data.event(readUnit(unit, context), readId(id, context, 'event'));
    if (!event) throw new Error(context.t('maintenance.error.event'));
    return event.id;
  }

  acknowledge(body: unknown): true {
    this.data.acknowledge(this.knownEvent(body, this.input()));
    return true;
  }

  comment(body: unknown): true {
    const context = this.input();
    const id = this.knownEvent(body, context);
    const { comment } = record(body);
    // an empty one removes the comment; a longer one than is kept is cut
    if (typeof comment !== 'string' || comment.length > 2000) throw new Error(context.t('maintenance.error.note'));
    this.data.comment(id, comment);
    return true;
  }

  interventions(query: unknown): Intervention[] {
    return this.data.interventionsOf(readUnit(record(query).unit, this.input()));
  }

  postIntervention(body: unknown): Intervention {
    const context = this.input();
    const input = record(body);
    const unit = readUnit(input.unit, context);
    let existing: Intervention | null = null;
    if (input.id !== undefined && input.id !== null && input.id !== '') {
      existing = this.data.intervention(unit, readId(input.id, context, 'intervention'));
      if (!existing) throw new Error(context.t('maintenance.error.intervention'));
    }
    const parsed = parseIntervention({ ...input, unit }, this.host.now(), existing?.id ?? randomUUID());
    if (!parsed.ok) throw new Error(parsed.errors.map((key) => context.t(key)).join(' '));
    const intervention: Intervention = {
      ...parsed.intervention,
      events: parsed.intervention.events.filter((id) => this.data.event(unit, id) !== null),
      createdAt: existing?.createdAt ?? parsed.intervention.createdAt,
    };
    if (!this.data.saveIntervention(intervention)) throw new Error(context.t('maintenance.error.full'));
    return intervention;
  }

  deleteIntervention(query: unknown): true {
    const context = this.input();
    const { unit, id } = record(query);
    const found = this.data.intervention(readUnit(unit, context), readId(id, context, 'intervention'));
    if (!found) throw new Error(context.t('maintenance.error.intervention'));
    this.data.removeIntervention(found.id);
    return true;
  }

}
