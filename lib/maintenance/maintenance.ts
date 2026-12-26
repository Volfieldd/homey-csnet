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
  parseUnitProfile, profileById, profileName, PROFILES, suggestProfile,
} from '../manufacturer/profiles.js';
import type { UnitProfile } from '../manufacturer/types.js';
import { isOpen } from '../monitoring/events.js';
import {
  INTERVENTION_RETENTION_DAYS, parseIntervention, type Intervention, type ObservedChange,
} from '../monitoring/interventions.js';
import type {
  Availability, EventView, JobStatus, MaintenanceState, ReportFile, ReportService, ReportSources,
} from '../report/request.js';
import type { Units } from '../units.js';
import { MaintenanceData, type SettingsStore } from './data.js';
import { localDay } from './days.js';
import { digestJournalDays } from './digests.js';
import {
  readFormat, readId, readPeriod, readReportRequest, readUnit, record, type InputContext,
} from './input.js';
import { decimalOf, formatFor } from '../report/comments.js';
import { curveWords } from '../report/curves.js';
import { eventDetails } from '../report/eventView.js';
import { createSources } from './sources.js';
import { eventTitle, type Translate } from './texts.js';

/** App settings, set by the settings page. */
export const SETTING_JOURNAL = 'journal';
export const SETTING_JOURNAL_DAYS = 'retention_journal_days';
export const SETTING_HISTORY_DAYS = 'retention_history_days';
export const SETTING_INTERVENTION_DAYS = 'retention_intervention_days';
/** The journal of an earlier version has been summed up into the history. */
const SETTING_IMPORTED = 'history_imported';
/** The last day of the journal summed up into its daily summary. */
const SETTING_DIGESTED = 'digested_through';
/** Observed settings changes listed by the settings page. */
const CHANGES_SHOWN = 100;
/** Report jobs remembered, to cancel them when the data is deleted. */
const MAX_JOBS = 50;

/** A heat pump of this app. */
export interface UnitInfo {
  id: number;
  name: string;
  /** heatingStatus of CSNet, when read. */
  unitModel: number | null;
  ouCapacityCode: number | null;
  /** The short cycle limits of the device's settings. */
  shortCycling?: ReportSources['shortCycling'];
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
  /** The data is deleted: the devices forget what their monitoring remembers. */
  forgetMonitoring?(): Promise<void>;
}

/** A settings change seen, as the settings page lists it. */
export interface ChangeView {
  time: number;
  kind: ObservedChange['kind'];
  text: string;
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
  /** The daily upkeep, and the day it was last asked for. */
  private upkeep: Promise<void> = Promise.resolve();
  private upkeptOn = '';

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

  /** Days declared interventions are kept, or null: for good (the default). */
  get interventionDays(): number | null {
    const days = Number(this.host.settings.get(SETTING_INTERVENTION_DAYS));
    const { min, max } = INTERVENTION_RETENTION_DAYS;
    return Number.isFinite(days) && days > 0 ? Math.min(max, Math.max(min, Math.round(days))) : null;
  }

  private get today(): string {
    return localDay(this.host.now(), this.host.timeZone());
  }

  /** Apply the retention chosen, then drop what is past it (also with the journal off). */
  applyRetention(): Promise<void> {
    const { retention } = this;
    // at once: the next reading must not be purged by the old figures
    this.journal.configure({ days: retention.journalDays, maxBytes: retention.journalMaxBytes });
    this.history.configure(retention);
    this.upkeptOn = '';
    return this.maintain();
  }

  /**
   * Once a day: sum up the finished days of the journal, then drop what is past its
   * retention, whether the journal is on or not.
   */
  private maintain(): Promise<void> {
    const { today } = this;
    if (this.upkeptOn === today) return this.upkeep;
    this.upkeptOn = today;
    this.data.pruneInterventions(this.interventionDays);
    this.upkeep = this.upkeep
      .then(() => this.summariseDays(today))
      .catch((err) => this.host.error('Could not sum up the days', err))
      .then(() => this.journal.purge(today))
      .catch((err) => this.host.error('Could not purge the journal', err))
      .then(() => this.history.purge(today));
    return this.upkeep;
  }

  private async summariseDays(today: string): Promise<void> {
    const { generation } = this;
    const after = this.host.settings.get(SETTING_DIGESTED);
    await digestJournalDays({
      journal: this.journal,
      history: this.history,
      timeZone: this.host.timeZone(),
      profileOf: (unit) => this.data.profileOf(unit),
      shortCyclingOf: (unit) => this.host.units().find((item) => item.id === unit)?.shortCycling,
      keep: () => generation === this.generation,
      error: (message, err) => this.host.error(message, err),
    }, typeof after === 'string' ? after : '', today, (day) => this.host.settings.set(SETTING_DIGESTED, day));
  }

  /**
   * Keep a reading, when the journal is on; off, nothing of the readings is kept. A full
   * disk must not stop the monitoring.
   */
  async record(row: JournalRow): Promise<void> {
    const { today } = this;
    // first: appending purges the journal, and a day must be summed up before it goes
    await this.maintain();
    if (!this.journalEnabled) return;
    await this.journal.append(today, row).catch((err) => this.host.error('Could not write the journal', err));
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
    // after what was being summed up has stopped
    await this.upkeep;
    this.upkeptOn = '';
    this.host.settings.unset(SETTING_DIGESTED);
  }

  /** Delete the readings, the events, the interventions and the devices' monitoring memory. */
  async clearData(): Promise<true> {
    await this.clearReadings();
    this.data.clear();
    await this.host.forgetMonitoring?.();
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
      shortCycling: info?.shortCycling,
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
    const decimal = decimalOf(this.host.language());
    const { retention } = this;
    const estimate = estimateSize(retention, Math.max(1, units.length), this.host.pollIntervalMs());
    const usage = await this.history.usage();
    return {
      units: units.map((unit) => {
        const guess = suggestProfile(unit);
        const profile = profileById(guess.profileId);
        let suggestion = null;
        if (profile) suggestion = { profileId: profile.id, label: t('maintenance.suggestion.probable', { name: profileName(profile, decimal) }) };
        else if (guess.series) suggestion = { profileId: null, label: t('maintenance.suggestion.series', { series: guess.series }) };
        return {
          id: unit.id, name: unit.name, profile: this.data.profileOf(unit.id), suggestion,
        };
      }),
      profiles: PROFILES.map((item) => ({ id: item.id, name: item.generic ? t('manufacturer.profile.generic') : profileName(item, decimal) })),
      journalEnabled: this.journalEnabled,
      retention: {
        journalDays: retention.journalDays, historyDays: retention.quarterDays, interventionDays: this.interventionDays,
      },
      storage: {
        used: await this.journal.size() + usage.total,
        estimated: Math.min(estimate.journal, retention.journalMaxBytes)
          + Math.min(estimate.quarters + estimate.digests, retention.historyMaxBytes),
        capped: estimate.capped,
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
    const unitProfile = this.data.profileOf(unit);
    const interventions = this.data.interventionsOf(unit);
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
        details: eventDetails(event, {
          t, language: this.host.language(), timeZone: this.host.timeZone(), units: this.host.displayUnits(), unitProfile, interventions,
        }),
        interventions: event.interventions,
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
    const { unit, comment } = record(body);
    // a candidate may still be dropped, and what is written on it with it
    if (this.data.event(readUnit(unit, context), id)?.state === 'CANDIDATE') throw new Error(context.t('maintenance.error.event'));
    // an empty one removes the comment; a longer one than is kept is cut
    if (typeof comment !== 'string' || comment.length > 2000) throw new Error(context.t('maintenance.error.note'));
    this.data.comment(id, comment);
    return true;
  }

  /** The settings changes seen in the readings and in the app, latest first. */
  changes(query: unknown): ChangeView[] {
    const unit = readUnit(record(query).unit, this.input());
    const { t } = this.host;
    const format = formatFor(this.host.language(), this.host.timeZone(), this.host.displayUnits(), t);
    // the latest only: the report has them all
    return this.data.observedChanges(unit).slice(-CHANGES_SHOWN).map(({
      time, kind, key, from, to,
    }) => {
      const show = (value: string | number) => {
        if (kind === 'heating_curve') return curveWords(format, String(value), key);
        const number = format.number(Number(value), 2);
        return kind === 'pump_speed' ? format.percentOf(number) : number;
      };
      const name = `${t(`monitoring.observed.${kind}`)}${kind === 'app_threshold' && key ? ` (${key})` : ''}`;
      return { time, kind, text: `${name}${t('report.render.colon')}${format.tr('change', { from: show(from), to: show(to) })}` };
    }).sort((a, b) => b.time - a.time);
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
      events: parsed.intervention.events.filter((id) => (this.data.event(unit, id)?.state ?? 'CANDIDATE') !== 'CANDIDATE'),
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
