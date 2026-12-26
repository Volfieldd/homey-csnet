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

const LOCALES = {
  en: 'en-GB', fr: 'fr-FR', nl: 'nl-NL', de: 'de-DE',
} as const;

export type ReportLanguage = keyof typeof LOCALES;

export interface Format {
  /** The language the report is written in: the Homey's when the app has it, else English. */
  language: ReportLanguage;
  /** False when the Homey's language is one the app does not speak. */
  native: boolean;
  decimal: string;
  timeZone: string;
  units: Units;
  /** A key of locales/*.json. */
  t(key: string, values?: Record<string, string | number>): string;
  /** A key under report.doc; numbers given as values are written as the language writes them. */
  tr(key: string, values?: Record<string, string | number>): string;
  /** A key under report.doc with a `one` and an `other` form, chosen by `count` (__n__ unless given). */
  tn(key: string, count: number, values?: Record<string, string | number>): string;
  number(value: number, digits?: number): string;
  /** A number already written, as a percentage: "98%" or "98 %". */
  percentOf(text: string): string;
  /** A class of readings ('<-10', '-10..-5', '>=15'), in the unit shown. */
  classLabel(label: string, unit: Quantity | '%'): string;
  /** A canonical value in the unit shown, without and with its symbol. */
  plain(value: number | null, quantity: Quantity): string | null;
  value(value: number | null, quantity: Quantity): string | null;
  convert(value: number, quantity: Quantity): number;
  symbol(quantity: Quantity): string;
  percent(fraction: number): string;
  /** YYYY-MM-DD as the language writes a date. */
  day(day: string): string;
  /** 'YYYY-MM' as the language writes a month. */
  month(month: string): string;
  date(time: number): string;
  dateTime(time: number): string;
  duration(ms: number): string;
}

/** The language a report is written in for a Homey in `language`: English for one the app lacks. */
export const reportLanguage = (language: string): ReportLanguage => (
  Object.hasOwn(LOCALES, language) ? language as ReportLanguage : 'en');

export const localeOf = (language: string): string => LOCALES[reportLanguage(language)];

export const decimalOf = (language: string): '.' | ',' => (reportLanguage(language) === 'en' ? '.' : ',');

/** What stands between a number and "%": nothing in English and Dutch. */
export const percentSign = (language: string): string => (['en', 'nl'].includes(reportLanguage(language)) ? '%' : '\u00a0%');

/** A number as the language writes it, thousands grouped. */
export function localNumber(language: string, value: number, digits = 3): string {
  const factor = 10 ** digits;
  // + 0: a value rounded to zero from below is not "-0"
  return new Intl.NumberFormat(localeOf(language), { maximumFractionDigits: digits }).format(Math.round(value * factor) / factor + 0);
}

export function formatFor(
  language: string,
  timeZone: string,
  units: Units,
  translate: (key: string, values?: Record<string, string | number>) => string,
): Format {
  const own = reportLanguage(language);
  const locale = LOCALES[own];
  const decimal = decimalOf(own);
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
  const months = new Intl.DateTimeFormat(locale, { timeZone: 'UTC', month: '2-digit', year: 'numeric' });
  const number = (value: number, digits = 1) => localNumber(own, value, digits);
  const tr: Format['tr'] = (key, values) => translate(`report.doc.${key}`, values && Object.fromEntries(
    Object.entries(values).map(([name, value]) => [name, typeof value === 'number' ? number(value, 3) : value]),
  ));
  const plurals = new Intl.PluralRules(locale);
  const tn: Format['tn'] = (key, count, values = {}) => tr(`${key}.${plurals.select(count) === 'one' ? 'one' : 'other'}`, { n: count, ...values });
  const plain = (value: number | null, quantity: Quantity) => (
    value === null || !Number.isFinite(value) ? null : number(toDisplay(value, quantity, units), 3));
  // German writes a temperature difference in kelvins
  const symbol = (quantity: Quantity) => (
    quantity === 'temperature_delta' && own === 'de' && units.temperature === 'celsius' ? 'K' : symbolOf(quantity, units));
  const percentOf = (text: string) => `${text}${percentSign(own)}`;
  const classLabel: Format['classLabel'] = (label, unit) => {
    const bound = (value: string) => (unit === '%' ? value : number(toDisplay(Number(value), unit, units), 1));
    const suffixed = (value: string) => (unit === '%' ? percentOf(value) : `${value}\u00a0${symbol(unit)}`);
    if (label.startsWith('<')) return `< ${suffixed(bound(label.slice(1)))}`;
    if (label.startsWith('>=')) return tr('class.from', { value: suffixed(bound(label.slice(2))) });
    const [low, high] = label.split('..');
    // "50..60" reads badly, and a dash would be taken for a minus sign
    return high === undefined ? label : `${bound(low!)} … ${suffixed(bound(high))}`;
  };
  return {
    language: own,
    native: own === language,
    decimal,
    timeZone: zone,
    units,
    t: translate,
    tr,
    tn,
    number,
    percentOf,
    classLabel,
    plain,
    value: (value, quantity) => {
      const text = plain(value, quantity);
      return text === null ? null : `${text}\u00a0${symbol(quantity)}`;
    },
    convert: (value, quantity) => toDisplay(value, quantity, units),
    symbol,
    percent: (fraction) => percentOf(String(Math.floor(fraction * 100 + 1e-9))),
    month: (month) => months.format(Date.parse(`${month}-01T00:00:00Z`)),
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

/** The sentence and how sure it is, in one. */
const sure = (format: Format, sentence: string, confidence: Confidence) => format.tr('comment.confidence', {
  sentence: sentence.replace(/\.$/, ''),
  level: format.t(`monitoring.confidence.${confidence}`).toLocaleLowerCase(format.language),
});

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
  const sentences = [format.tn('comment.pressure_level', days.length, {
    min: format.value(min, 'pressure')!,
    max: format.value(max, 'pressure')!,
    median: format.value(median(days.map((day) => day.pressure!.median)), 'pressure')!,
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
      low: format.classLabel(low.label, '%'),
      lowFlow: format.value(low.flow.median, 'flow')!,
      high: format.classLabel(high.label, '%'),
      highFlow: format.value(high.flow.median, 'flow')!,
    }), periodConfidence(coverage, summary.days.length))];
  }
  return [format.tr('comment.flow_median', { flow: format.value(summary.hydraulic.flow.median, 'flow')! })];
}

/** Complete runs from which a share says something. */
const MIN_RUNS = 10;

export function compressorComments(format: Format, summary: PeriodSummary | null, coverage: number): string[] {
  const run = summary?.compressor.heating;
  if (!summary || !run || run.observableHours <= 0) return [];
  const sentences: string[] = [];
  if (run.startsPerObservableHour !== null) {
    sentences.push(sure(format, format.tn('comment.starts', run.starts, {
      hours: format.number(run.observableHours),
      rate: format.number(run.startsPerObservableHour, 2),
    }), periodConfidence(coverage, summary.days.length)));
  }
  // the share of short runs, and where on the outdoor scale it is highest
  if (run.completeRuns >= MIN_RUNS) {
    const share = (count: number, total: number) => format.percent(count / total);
    sentences.push(format.tr('comment.short_runs', {
      count: run.shortCount.under10, total: run.completeRuns, share: share(run.shortCount.under10, run.completeRuns),
    }));
    const classes = run.byClass.outdoor.filter((row) => row.label !== 'unknown' && row.completeRuns >= MIN_RUNS)
      .sort((a, b) => b.shortRuns / b.completeRuns - a.shortRuns / a.completeRuns);
    const worst = classes[0];
    if (worst && classes.length > 1 && worst.shortRuns / worst.completeRuns > run.shortCount.under10 / run.completeRuns) {
      sentences.push(format.tr('comment.short_runs_class', {
        class: format.classLabel(worst.label, 'temperature'), share: share(worst.shortRuns, worst.completeRuns), total: worst.completeRuns,
      }));
    }
  }
  if (summary.shortCycling.length > 0) {
    sentences.push(format.tn('comment.short_cycling', summary.shortCycling.length));
    sentences.push(format.tr('comment.short_cycling_check', { check: format.tr('action.short_cycling.1') }));
  }
  return sentences;
}

export function energyComments(format: Format, summary: PeriodSummary | null, coverage: number): string[] {
  const csnet = summary?.energy.csnet;
  if (!csnet || csnet.days === 0) return [];
  const sentences: string[] = [];
  if (csnet.cop !== null) {
    sentences.push(sure(format, format.tn('comment.cop', csnet.days, {
      cop: format.number(csnet.cop, 2), heat: format.number(csnet.heatKwh), electricity: format.number(csnet.electricityKwh),
    }), periodConfidence(coverage, csnet.days)));
  }
  const excluded = Object.values(csnet.excludedDays).reduce((a, b) => a + b, 0);
  if (excluded > 0) sentences.push(format.tn('comment.energy_excluded', excluded));
  return sentences;
}

export function alarmComments(format: Format, alarms: number, hasData: boolean): string[] {
  if (alarms > 0) return [format.tn('comment.alarms', alarms)];
  return hasData ? [format.tr('comment.no_alarm')] : [];
}

export function coverageComments(format: Format, coverage: number, days: number): string[] {
  if (days === 0) return [format.tr('comment.no_data')];
  return coverage < 0.9 ? [format.tr('comment.coverage_partial', { coverage: format.percent(coverage) })] : [];
}
