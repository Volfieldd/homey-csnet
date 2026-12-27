/*
 * What the settings page sends, checked: anything wrong is refused with a message in the
 * user's language.
 */
import {
  MAX_NOTE, MAX_PERIOD_DAYS, REPORT_SECTIONS, type ComparisonRequest, type FileFormat, type Period, type ReportRequest,
} from '../report/request.js';
import { isDay } from '../history/retention.js';
import { periodDays } from './days.js';
import type { Translate } from './texts.js';

const FORMATS: readonly FileFormat[] = ['pdf', 'html', 'events_csv', 'data_csv'];
const MAX_ID = 120;
/** Longest stretch compared on each side of an intervention (days). */
export const MAX_COMPARED_DAYS = 200;

export interface InputContext {
  t: Translate;
  /** The indoor units of the app's devices. */
  units: readonly number[];
  today: string;
}

type HasIntervention = (unit: number, id: string) => boolean;

export const record = (value: unknown): Record<string, unknown> => (
  typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : {});

const fail = (context: InputContext, name: string): never => {
  throw new Error(context.t(`maintenance.error.${name}`));
};

export function readUnit(value: unknown, context: InputContext): number {
  const unit = typeof value === 'string' && /^\d{1,12}$/.test(value) ? Number(value) : value;
  return typeof unit === 'number' && context.units.includes(unit) ? unit : fail(context, 'unit');
}

export function readPeriod(value: unknown, context: InputContext): Period {
  const { from, to } = record(value);
  if (!isDay(from) || !isDay(to) || from < '2000-01-01' || from > to || to > context.today
    || periodDays(from, to) > MAX_PERIOD_DAYS) return fail(context, 'period');
  return { from, to };
}

export function readId(value: unknown, context: InputContext, name: string): string {
  return typeof value === 'string' && value !== '' && value.length <= MAX_ID ? value : fail(context, name);
}

export function readFormat(value: unknown, context: InputContext): FileFormat {
  return FORMATS.find((format) => format === value) ?? fail(context, 'request');
}

/** A note: its line breaks kept, other control characters taken out. */
export function readNote(value: unknown, context: InputContext): string {
  if (value === undefined || value === null) return '';
  if (typeof value !== 'string' || value.length > MAX_NOTE) return fail(context, 'note');
  // eslint-disable-next-line no-control-regex -- that is the point
  return value.replace(/\r\n?/g, '\n').replace(/[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g, ' ').trim();
}

function readComparison(value: unknown, unit: number, context: InputContext, hasIntervention: HasIntervention): ComparisonRequest | null {
  if (value === null || value === undefined) return null;
  const input = record(value);
  if (input.mode === 'periods') {
    return { mode: 'periods', before: readPeriod(input.before, context), after: readPeriod(input.after, context) };
  }
  if (input.mode === 'intervention') {
    const interventionId = readId(input.interventionId, context, 'intervention');
    if (!hasIntervention(unit, interventionId)) return fail(context, 'intervention');
    const { days } = input;
    if (typeof days !== 'number' || !Number.isInteger(days) || days < 1 || days > MAX_COMPARED_DAYS) return fail(context, 'period');
    return { mode: 'intervention', interventionId, days };
  }
  if (input.mode === 'pump_speed') {
    const speed = (item: unknown) => (typeof item === 'number' && item > 0 && item <= 100 ? item : fail(context, 'request'));
    const first = speed(input.first);
    const second = speed(input.second);
    return first === second ? fail(context, 'request') : { mode: 'pump_speed', first, second };
  }
  return fail(context, 'request');
}

export function readReportRequest(value: unknown, context: InputContext, hasIntervention: HasIntervention): ReportRequest {
  const input = record(value);
  const unit = readUnit(input.unit, context);
  const { kind } = input;
  if (kind !== 'summary' && kind !== 'detailed') return fail(context, 'request');
  const sections = input.sections ?? [];
  if (!Array.isArray(sections) || sections.length > 50
    || !sections.every((section) => (REPORT_SECTIONS as readonly unknown[]).includes(section))) return fail(context, 'request');
  return {
    unit,
    period: readPeriod(input.period, context),
    kind,
    sections: REPORT_SECTIONS.filter((section) => sections.includes(section)),
    note: readNote(input.note, context),
    technicianNote: readNote(input.technicianNote, context),
    comparison: readComparison(input.comparison, unit, context, hasIntervention),
  };
}
