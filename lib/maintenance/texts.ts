/*
 * What a problem or an event says, in the user's language and units.
 */
import { displayCode } from '../alarm.js';
import { HEALTH_VALUE_QUANTITIES, PRESSURE_SIGNAL_BAR, type HealthIssue } from '../health.js';
import { alarmEntry, alarmText } from '../manufacturer/alarmCatalog.js';
import type { MonitoringEvent } from '../monitoring/events.js';
import { decimalOf, reportLanguage } from '../report/comments.js';
import { formatValue, type Units } from '../units.js';

/** Translate a key of locales/*.json, with __name__ values. */
export type Translate = (key: string, values?: Record<string, string | number>) => string;

/** The variants of a check with a message of their own (monitoring.message.*). */
const MESSAGE_VARIANTS: ReadonlySet<string> = new Set(['flow_high', 'flow_below_min', 'zero_flow', 'short_cycle_days']);

export function issueTexts(issue: HealthIssue, t: Translate, units: Units, language: string): { title: string; message: string } {
  const decimal = decimalOf(language);
  const quantities = HEALTH_VALUE_QUANTITIES[issue.check];
  const values: Record<string, string> = Object.fromEntries(Object.entries(issue.values).map(([name, value]) => {
    const quantity = quantities[name];
    return [name, quantity ? formatValue(value, quantity, units, decimal) : String(value).replace('.', decimal)];
  }));
  values.valve = formatValue(PRESSURE_SIGNAL_BAR, 'pressure', units, decimal);
  values.freezing = formatValue(0, 'temperature', units, decimal);
  const key = issue.variant && MESSAGE_VARIANTS.has(issue.variant)
    ? `monitoring.message.${issue.variant}` : `health.${issue.check}.message`;
  // a flow trend of 0.3.0, until the first reading closes it, has no speed step to name
  const parts = issue.check === 'flow_trend' && issue.values.speed === undefined ? [] : [t(key, values)];
  if (issue.values.recurrence !== undefined) parts.push(t('monitoring.message.recurrence', values));
  return { title: t(`health.${issue.check}.title`), message: parts.join(' ') };
}

/** An event's title: the check's, or the unit's alarm with what its documents say. */
export function eventTitle(event: MonitoringEvent, t: Translate, language: string): string {
  if (!event.code.startsWith('alarm:')) return t(`health.${event.code}.title`);
  if (event.origin === 'DATA_QUALITY') return t('report.doc.event.cloud_lost');
  const { display, description, unitModel } = event.context;
  const entry = alarmEntry(event.nativeCode, typeof unitModel === 'number' ? unitModel : null);
  // CSNet Manager's own words come in the account's language: only in one the app speaks
  let meaning = reportLanguage(language) === language ? description : null;
  if (entry) meaning = alarmText(entry, language).meaning;
  const title = t('maintenance.alarm_title', { code: typeof display === 'string' ? display : displayCode(event.nativeCode) });
  return typeof meaning === 'string' && meaning ? `${title}${t('report.render.colon')}${meaning}` : title;
}
