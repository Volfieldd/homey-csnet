/*
 * The words of the report's findings, in the reader's language: how figures are written,
 * and deterministic sentences made from facts only (what was seen, in what context, against
 * what, what it may mean, what to check, how sure). Without data there is no sentence.
 * Nothing here is a diagnosis, and no alarm is never said to mean no fault.
 */
import type { PeriodSummary } from '../analytics/digest.js';
import { median } from '../analytics/statistics.js';
import { daysBefore } from '../history/retention.js';
import type { Confidence } from '../manufacturer/types.js';
import {
  symbolOf, toDisplay, type Quantity, type Units,
} from '../units.js';
import { DAY, HOUR, MINUTE } from './chartData.js';
import type { DayStats } from './collect.js';

export interface Format {
  language: string;
  decimal: string;
  timeZone: string;
  units: Units;
  /** A key of locales/*.json. */
  t(key: string, values?: Record<string, string | number>): string;
  /** A key under report.doc. */
  tr(key: string, values?: Record<string, string | number>): string;
  number(value: number, digits?: number): string;
  /** A canonical value in the unit shown, without and with its symbol. */
  plain(value: number | null, quantity: Quantity): string | null;
  value(value: number | null, quantity: Quantity): string | null;
  convert(value: number, quantity: Quantity): number;
  symbol(quantity: Quantity): string;
  percent(fraction: number): string;
  /** YYYY-MM-DD as the language writes a date. */
  day(day: string): string;
  date(time: number): string;
  dateTime(time: number): string;
  duration(ms: number): string;
}

const LOCALES: Readonly<Record<string, string>> = {
  en: 'en-GB', fr: 'fr-FR', nl: 'nl-NL', de: 'de-DE',
};

export function formatFor(
  language: string,
  timeZone: string,
  units: Units,
  translate: (key: string, values?: Record<string, string | number>) => string,
): Format {
  const locale = LOCALES[language] ?? 'en-GB';
  const decimal = locale === 'en-GB' ? '.' : ',';
  let zone = timeZone;
  try {
    new Intl.DateTimeFormat(locale, { timeZone }).format(0);
  } catch {
    zone = 'UTC';
  }
  const dates = new Intl.DateTimeFormat(locale, {
    timeZone: zone, day: '2-digit', month: '2-digit', year: 'numeric',
  });
  const clock = new Intl.DateTimeFormat(locale, {
    timeZone: zone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  });
  const days = new Intl.DateTimeFormat(locale, {
    timeZone: 'UTC', day: '2-digit', month: '2-digit', year: 'numeric',
  });
  const tr: Format['tr'] = (key, values) => translate(`report.doc.${key}`, values);
  const number = (value: number, digits = 1) => String(Math.round(value * 10 ** digits) / 10 ** digits).replace('.', decimal);
  const plain = (value: number | null, quantity: Quantity) => (
    value === null || !Number.isFinite(value) ? null : String(toDisplay(value, quantity, units)).replace('.', decimal));
  return {
    language,
    decimal,
    timeZone: zone,
    units,
    t: translate,
    tr,
    number,
    plain,
    value: (value, quantity) => {
      const text = plain(value, quantity);
      return text === null ? null : `${text}\u00a0${symbolOf(quantity, units)}`;
    },
    convert: (value, quantity) => toDisplay(value, quantity, units),
    symbol: (quantity) => symbolOf(quantity, units),
    percent: (fraction) => `${Math.floor(fraction * 100 + 1e-9)}\u00a0%`,
    day: (day) => days.format(Date.parse(`${day}T12:00:00Z`)),
    date: (time) => dates.format(time),
    dateTime: (time) => `${dates.format(time)} ${clock.format(time)}`,
    duration: (ms) => {
      if (ms < HOUR) return tr('duration.minutes', { n: Math.round(ms / MINUTE) });
      if (ms < 2 * DAY) {
        const hours = Math.floor(ms / HOUR);
        const minutes = Math.round((ms - hours * HOUR) / MINUTE);
        return minutes === 0 ? tr('duration.hours', { n: hours }) : tr('duration.hours_minutes', { n: hours, minutes: String(minutes).padStart(2, '0') });
      }
      return tr('duration.days', { n: number(ms / DAY, 1) });
    },
  };
}

/** How sure a finding over a period is, from how much of it there is. */
export function periodConfidence(coverage: number, days: number): Confidence {
  if (coverage >= 0.9 && days >= 7) return 'high';
  return coverage >= 0.5 && days >= 2 ? 'medium' : 'low';
}

/** "50..60" reads badly, and a dash would be taken for a minus sign. */
export const classText = (label: string): string => label.replace('..', ' … ');

const sure = (format: Format, sentence: string, confidence: Confidence) => (
  `${sentence} ${format.tr('comment.confidence', { level: format.t(`monitoring.confidence.${confidence}`).toLocaleLowerCase(format.language) })}`);

/** A change of the daily median pressure worth a sentence (bar). */
export const PRESSURE_STEP = 0.2;
export const PRESSURE_DRIFT = 0.15;

export interface PressureFacts {
  days: readonly DayStats[];
  coverage: number;
  /** Pearson's r of pressure and return water temperature around each day's means, or null. */
  correlation: number | null;
  /** Days whose statistics come from readings; the others only from 15 minute summaries. */
  statisticsDays: number;
  /** Minutes of whole quarters outside the range on those other days. */
  summaryMinutes: number;
  /** Interventions the user declared: day and translated type. */
  interventions: readonly { day: string; label: string }[];
  /** Time outside the documented range; only with a confirmed model. */
  range: PeriodSummary['hydraulic']['pressureRange'] | null;
  limits: { min: number | null; max: number | null } | null;
}

export function pressureComments(format: Format, facts: PressureFacts): string[] {
  const days = facts.days.filter((day) => day.pressure !== null);
  if (days.length === 0) return [];
  const confidence = periodConfidence(facts.coverage, days.length);
  const min = Math.min(...days.map((day) => day.pressure!.min));
  const max = Math.max(...days.map((day) => day.pressure!.max));
  const sentences = [format.tr('comment.pressure_level', {
    min: format.value(min, 'pressure')!,
    max: format.value(max, 'pressure')!,
    median: format.value(median(days.map((day) => day.pressure!.median)), 'pressure')!,
    days: days.length,
  })];

  const steps: { day: string; before: number; after: number }[] = [];
  days.forEach((day, i) => {
    const previous = days[i - 1];
    if (!previous || daysBefore(day.day, 1) !== previous.day) return;
    if (Math.abs(day.pressure!.median - previous.pressure!.median) >= PRESSURE_STEP) {
      steps.push({ day: day.day, before: previous.pressure!.median, after: day.pressure!.median });
    }
  });
  const largest = steps.sort((a, b) => Math.abs(b.after - b.before) - Math.abs(a.after - a.before)).slice(0, 2)
    .sort((a, b) => a.day.localeCompare(b.day));
  for (const step of largest) {
    const up = step.after > step.before;
    const declared = facts.interventions.find((item) => item.day === step.day || item.day === daysBefore(step.day, 1));
    const fact = format.tr(up ? 'comment.pressure_step_up' : 'comment.pressure_step_down', {
      date: format.day(step.day), before: format.value(step.before, 'pressure')!, after: format.value(step.after, 'pressure')!,
    });
    let reading: string;
    if (declared) reading = format.tr('comment.intervention_near', { type: declared.label, date: format.day(declared.day) });
    else reading = format.tr(up ? 'comment.pressure_rise_cause' : 'comment.pressure_fall_cause');
    sentences.push(sure(format, `${fact} ${reading}`, 'medium'));
  }

  if (days.length >= 14) {
    const first = median(days.slice(0, 7).map((day) => day.pressure!.median))!;
    const last = median(days.slice(-7).map((day) => day.pressure!.median))!;
    if (Math.abs(last - first) >= PRESSURE_DRIFT) {
      sentences.push(sure(format, format.tr('comment.pressure_drift', {
        first: format.value(first, 'pressure')!, last: format.value(last, 'pressure')!,
      }), confidence));
    }
  }
  // what one day shows says nothing of a loss over weeks: not said when the level moved
  const medians = days.map((day) => day.pressure!.median);
  if (facts.correlation !== null && facts.correlation >= 0.5 && Math.max(...medians) - Math.min(...medians) < PRESSURE_DRIFT) {
    sentences.push(format.tr('comment.pressure_temperature', { r: format.number(facts.correlation, 2) }));
  }
  if (facts.limits) {
    const range = `${format.plain(facts.limits.min, 'pressure') ?? '…'} – ${format.value(facts.limits.max, 'pressure') ?? '…'}`;
    const judged = facts.range && facts.range.observedMinutes > 0 ? facts.range : null;
    if (judged) {
      const out = judged.belowMinutes + judged.aboveMinutes;
      const known = Math.min(facts.statisticsDays, days.length);
      const sureness = periodConfidence(facts.coverage * (known / days.length), known);
      if (out > 0) {
        sentences.push(sure(format, format.tr('comment.range_out', {
          duration: format.duration(out * MINUTE), range, share: format.percent(judged.outShare ?? 0),
        }), sureness));
      } else if (facts.summaryMinutes === 0) {
        sentences.push(sure(format, known < days.length
          ? format.tr('comment.range_in_partial', { range, judged: known, days: days.length })
          : format.tr('comment.range_in', { range }), sureness));
      }
    }
    if (facts.summaryMinutes > 0) {
      sentences.push(sure(format, format.tr('comment.range_out_summaries', {
        duration: format.duration(facts.summaryMinutes * MINUTE), range,
      }), 'medium'));
    }
  }
  return sentences;
}

export function flowComments(format: Format, summary: PeriodSummary | null, coverage: number): string[] {
  if (!summary || summary.hydraulic.flow.n === 0) return [];
  const steps = summary.hydraulic.flowByPumpSpeed.filter((item) => item.label !== 'unknown' && item.flow.n >= 10);
  if (steps.length >= 2) {
    const low = steps[0]!;
    const high = steps[steps.length - 1]!;
    return [sure(format, format.tr('comment.flow_steps', {
      low: classText(low.label),
      lowFlow: format.value(low.flow.median, 'flow')!,
      high: classText(high.label),
      highFlow: format.value(high.flow.median, 'flow')!,
    }), periodConfidence(coverage, summary.days.length))];
  }
  return [format.tr('comment.flow_median', { flow: format.value(summary.hydraulic.flow.median, 'flow')! })];
}

export function compressorComments(format: Format, summary: PeriodSummary | null, coverage: number): string[] {
  const run = summary?.compressor.heating;
  if (!summary || !run || run.observableHours <= 0) return [];
  const sentences: string[] = [];
  if (run.startsPerObservableHour !== null) {
    sentences.push(sure(format, format.tr('comment.starts', {
      starts: run.starts,
      hours: format.number(run.observableHours),
      rate: format.number(run.startsPerObservableHour, 2),
    }), periodConfidence(coverage, summary.days.length)));
  }
  if (summary.shortCycling.length > 0) {
    sentences.push(format.tr('comment.short_cycling', { count: summary.shortCycling.length }));
  }
  return sentences;
}

export function energyComments(format: Format, summary: PeriodSummary | null): string[] {
  const csnet = summary?.energy.csnet;
  if (!csnet || csnet.days === 0) return [];
  const sentences: string[] = [];
  if (csnet.cop !== null) {
    sentences.push(format.tr('comment.cop', {
      cop: format.number(csnet.cop, 2), heat: format.number(csnet.heatKwh), electricity: format.number(csnet.electricityKwh), days: csnet.days,
    }));
  }
  const excluded = Object.values(csnet.excludedDays).reduce((a, b) => a + b, 0);
  if (excluded > 0) sentences.push(format.tr('comment.energy_excluded', { count: excluded }));
  return sentences;
}

export function alarmComments(format: Format, alarms: number, hasData: boolean): string[] {
  if (alarms > 0) return [format.tr('comment.alarms', { count: alarms })];
  return hasData ? [format.tr('comment.no_alarm')] : [];
}

export function coverageComments(format: Format, coverage: number, days: number): string[] {
  if (days === 0) return [format.tr('comment.no_data')];
  return coverage < 0.9 ? [format.tr('comment.coverage_partial', { coverage: format.percent(coverage) })] : [];
}
