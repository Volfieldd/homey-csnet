/*
 * The report jobs of the app: the request checked, one build at a time with progress and
 * cancel, and the results kept in memory for ten minutes, a few at most. Nothing is
 * written where Homey serves files.
 */
import { randomUUID } from 'node:crypto';

import { isDay } from '../history/retention.js';
import { coverageRating } from '../monitoring/quality.js';
import { buildReport } from './build.js';
import { daysBetween, METRICS, zoneOf } from './chartData.js';
import { CancelledError, collect, survey } from './collect.js';
import { comparisonDays, planComparison } from './compare.js';
import { renderHtml } from './renderHtml.js';
import { renderPdf } from './renderPdf.js';
import {
  MAX_NOTE, MAX_PERIOD_DAYS, REPORT_SECTIONS, type Availability, type ComparisonRequest, type FileFormat, type JobStatus,
  type Period, type ReportFile, type ReportRequest, type ReportService, type ReportSources,
} from './request.js';

export const RESULT_TTL_MS = 10 * 60_000;
/** Finished reports held at once: a year's one weighs a few megabytes. */
export const MAX_RESULTS = 2;
const MAX_JOBS = 8;

interface Files {
  basename: string;
  pdf: Uint8Array;
  html: string;
  eventsCsv: string;
  dataCsv: string;
  /** What ends the name of each export, in the reader's language. */
  suffixes: { events: string; data: string };
}

interface Job {
  state: JobStatus['state'];
  progress: number;
  error: string | null;
  cancelled: boolean;
  files: Files | null;
  /** When it ended; null while running. */
  endedAt: number | null;
  sources: ReportSources;
}

type Translate = ReportSources['t'];

const error = (t: Translate, key: string) => new Error(t(`report.doc.error.${key}`));

function checkPeriod(t: Translate, period: unknown, today: string): Period {
  const { from, to } = (typeof period === 'object' && period !== null ? period : {}) as Record<string, unknown>;
  // the 30th of February has the shape of a day and is none
  const real = (day: unknown): day is string => isDay(day) && new Date(Date.parse(day)).toISOString().slice(0, 10) === day;
  if (!real(from) || !real(to) || from > to || from > today) throw error(t, 'period');
  if (Date.parse(to) - Date.parse(from) >= MAX_PERIOD_DAYS * 86_400_000) throw error(t, 'period_long');
  return { from, to };
}

function checkComparison(t: Translate, value: unknown, today: string): ComparisonRequest | null {
  if (value === null || value === undefined) return null;
  const item = value as Record<string, unknown>;
  if (item.mode === 'periods') {
    return { mode: 'periods', before: checkPeriod(t, item.before, today), after: checkPeriod(t, item.after, today) };
  }
  if (item.mode === 'intervention') {
    const { interventionId, days } = item;
    if (typeof interventionId === 'string' && typeof days === 'number' && Number.isInteger(days) && days >= 1 && days <= MAX_PERIOD_DAYS / 2) {
      return { mode: 'intervention', interventionId, days };
    }
  }
  if (item.mode === 'pump_speed') {
    const speed = (entry: unknown): entry is number => typeof entry === 'number' && entry >= 0 && entry <= 100;
    if (speed(item.first) && speed(item.second)) return { mode: 'pump_speed', first: item.first, second: item.second };
  }
  throw error(t, 'comparison');
}

function checkRequest(sources: ReportSources, request: ReportRequest): ReportRequest {
  const { t } = sources;
  const today = zoneOf(sources.timeZone).dayOf(sources.now());
  const {
    kind, sections, note, technicianNote,
  } = request;
  if (kind !== 'summary' && kind !== 'detailed') throw error(t, 'request');
  if (!Array.isArray(sections) || sections.some((section) => !REPORT_SECTIONS.includes(section))) throw error(t, 'request');
  for (const text of [note, technicianNote]) {
    if (typeof text !== 'string') throw error(t, 'request');
    if (text.length > MAX_NOTE) throw error(t, 'note_long');
  }
  return {
    unit: sources.unit,
    period: checkPeriod(t, request.period, today),
    kind,
    sections: [...sections],
    note,
    technicianNote,
    comparison: checkComparison(t, request.comparison, today),
  };
}

/** `later`: Homey's own timer, which it stops with the app; without it, old results go at the next request. */
export function createReportService(
  sourcesFor: (unit: number) => ReportSources,
  later: (callback: () => void, ms: number) => unknown = () => {},
): ReportService {
  const jobs = new Map<string, Job>();
  let running: Job | null = null;
  let translate: Translate | null = null;

  const sourcesOf = (unit: number): ReportSources => {
    const sources = sourcesFor(unit);
    translate = sources.t.bind(sources);
    return sources;
  };
  const words = (): Translate => translate ?? sourcesOf(0).t.bind(sourcesOf(0));

  const forget = (id: string) => {
    const job = jobs.get(id);
    if (!job) return;
    job.files = null;
    jobs.delete(id);
  };

  /** Drop what is too old, then the oldest of too many. */
  const prune = () => {
    for (const [id, job] of jobs) {
      if (job.endedAt !== null && job.sources.now() - job.endedAt >= RESULT_TTL_MS) forget(id);
    }
    const ended = [...jobs].filter(([, job]) => job.endedAt !== null).sort((a, b) => a[1].endedAt! - b[1].endedAt!);
    const withFiles = ended.filter(([, job]) => job.files);
    for (const [id] of withFiles.slice(0, Math.max(0, withFiles.length - MAX_RESULTS))) forget(id);
    for (const [id] of ended.slice(0, Math.max(0, jobs.size - MAX_JOBS))) forget(id);
  };

  const get = (id: string): Job => {
    prune();
    const job = jobs.get(id);
    if (!job) throw error(words(), 'unknown_job');
    return job;
  };

  const done = (id: string): Files => {
    const job = get(id);
    if (!job.files) throw error(job.sources.t.bind(job.sources), 'not_ready');
    return job.files;
  };

  const end = (id: string, job: Job, state: JobStatus['state']) => {
    job.state = state;
    job.endedAt = job.sources.now();
    if (running === job) running = null;
    if (!jobs.has(id)) return;
    later(() => forget(id), RESULT_TTL_MS);
    prune();
  };

  const build = async (id: string, job: Job, request: ReportRequest) => {
    const { sources } = job;
    const stop = () => job.cancelled;
    const check = async () => {
      await new Promise<void>((resolve) => {
        setImmediate(resolve);
      });
      if (stop()) throw new CancelledError();
    };
    try {
      await check();
      const zone = zoneOf(sources.timeZone);
      const plan = planComparison(request.comparison, sources.interventions().filter((item) => item.unit === sources.unit), zone.dayOf);
      const data = await collect(sources, request.period, comparisonDays(plan), {
        progress: (value) => {
          job.progress = value * 0.8;
        },
        cancelled: stop,
      });
      await check();
      const built = await buildReport(sources, request, data, plan, { cancelled: stop });
      job.progress = 0.9;
      await check();
      const pdf = renderPdf(built.model);
      job.progress = 0.95;
      await check();
      const html = renderHtml(built.model);
      await check();
      job.files = {
        basename: built.basename,
        pdf,
        html,
        eventsCsv: built.eventsCsv,
        dataCsv: built.dataCsv,
        suffixes: { events: sources.t('report.doc.file.events'), data: sources.t('report.doc.file.data') },
      };
      job.progress = 1;
      end(id, job, 'done');
    } catch (err) {
      if (err instanceof CancelledError || job.cancelled) {
        end(id, job, 'cancelled');
        return;
      }
      // what went wrong inside may name files: the reader only needs to know it failed
      job.error = sources.t('report.doc.error.failed');
      end(id, job, 'failed');
    }
  };

  return {
    async availability(unit: number, period: Period): Promise<Availability> {
      const sources = sourcesOf(unit);
      const t = sources.t.bind(sources);
      const zone = zoneOf(sources.timeZone);
      const requested = checkPeriod(t, period, zone.dayOf(sources.now()));
      const seen = await survey(sources, requested);
      const start = zone.startOf(requested.from);
      const last = daysBetween(requested.from, requested.to).pop()!;
      const limit = zone.startOf(last) + 86_400_000;
      const events = sources.events().filter((event) => event.unit === sources.unit && event.state !== 'CANDIDATE'
        && event.firstSeen < limit && event.lastSeen >= start).length;
      const bases = new Set(seen.days.map((day) => day.basis));
      let resolution: Availability['resolution'] = 'none';
      if (seen.days.length > 0) {
        if (bases.has('minute')) resolution = bases.size === 1 ? 'minute' : 'mixed';
        else resolution = 'quarter';
      }
      const first = seen.days[0];
      const notes: string[] = [];
      if (!sources.journalEnabled) notes.push(t('report.doc.availability.journal_off'));
      if (seen.days.length === 0) notes.push(t('report.doc.availability.no_data'));
      if (bases.has('quarter') || bases.has('digest')) notes.push(t('report.doc.availability.summaries'));
      if (bases.has('quarter')) notes.push(t('report.doc.availability.no_cycles'));
      if (seen.coverage !== null && seen.days.length > 0 && seen.coverage < 0.9) notes.push(t('report.doc.availability.partial'));
      return {
        requested,
        available: first ? { from: first.day, to: seen.days[seen.days.length - 1]!.day } : null,
        rows: seen.rows,
        coverage: seen.coverage,
        usableDays: seen.days.length,
        events,
        // a day known only by its digest does not say which metrics it had
        unavailable: seen.days.length > 0 && seen.metrics.size > 0
          ? METRICS.filter((metric) => !seen.metrics.has(metric)).map((metric) => t(`report.doc.series.${metric}`)) : [],
        resolution,
        journalEnabled: sources.journalEnabled,
        notes,
        quality: METRICS.filter((metric) => seen.metrics.has(metric) && seen.spanMs > 0).map((metric) => ({
          metric: t(`report.doc.series.${metric}`),
          rating: t(`monitoring.coverage.${coverageRating(seen.metricMs[metric] ?? 0, seen.spanMs)}`),
        })),
        speeds: seen.speeds,
      };
    },

    start(request: ReportRequest): { job: string } {
      if (!Number.isInteger(request?.unit)) throw error(words(), 'request');
      const sources = sourcesOf(request.unit);
      const t = sources.t.bind(sources);
      prune();
      if (running) throw error(t, 'busy');
      const checked = checkRequest(sources, request);
      if (checked.comparison?.mode === 'intervention') {
        const { interventionId } = checked.comparison;
        if (!sources.interventions().some((item) => item.unit === sources.unit && item.id === interventionId)) throw error(t, 'comparison');
      }
      const id = randomUUID();
      const job: Job = {
        state: 'running', progress: 0, error: null, cancelled: false, files: null, endedAt: null, sources,
      };
      jobs.set(id, job);
      running = job;
      // build() reports its own failures on the job
      build(id, job, checked).catch(() => end(id, job, 'failed'));
      return { job: id };
    },

    status(id: string): JobStatus {
      const job = get(id);
      return { state: job.state, progress: job.progress, error: job.error };
    },

    preview(id: string): { html: string } {
      return { html: done(id).html };
    },

    file(id: string, format: FileFormat): ReportFile {
      const files = done(id);
      const kinds: Record<FileFormat, [string, string, () => Uint8Array | string]> = {
        pdf: ['.pdf', 'application/pdf', () => files.pdf],
        html: ['.html', 'text/html', () => files.html],
        events_csv: [`_${files.suffixes.events}.csv`, 'text/csv', () => files.eventsCsv],
        data_csv: [`_${files.suffixes.data}.csv`, 'text/csv', () => files.dataCsv],
      };
      const kind = Object.hasOwn(kinds, format) ? kinds[format] : null;
      if (!kind) throw error(words(), 'request');
      const [suffix, mime, content] = kind;
      return { filename: `${files.basename}${suffix}`, mime, base64: Buffer.from(content()).toString('base64') };
    },

    cancel(id: string): void {
      const job = jobs.get(id);
      if (!job) return;
      if (job.state !== 'running') {
        forget(id);
        return;
      }
      job.cancelled = true;
      job.state = 'cancelled';
      // the build stops at its next step; another one may start now
      if (running === job) running = null;
    },
  };
}
