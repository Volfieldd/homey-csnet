/*
 * The words about one recorded event: its title, what was measured, whose rule it is, what
 * to check. Shared by the report, its events export and the settings page's event list.
 */
import { decodeCode, displayCode } from '../alarm.js';
import { HEALTH_CHECKS, HEALTH_VALUE_QUANTITIES, type HealthCheck } from '../health.js';
import { alarmEntry, alarmText } from '../manufacturer/alarmCatalog.js';
import { referenceById } from '../manufacturer/references.js';
import type { UnitProfile } from '../manufacturer/types.js';
import {
  eventDurations, eventMedian, sanitizeText, type MonitoringEvent,
} from '../monitoring/events.js';
import type { Intervention } from '../monitoring/interventions.js';
import type { Quantity, Units } from '../units.js';
import { MINUTE } from './chartData.js';
import { limitsOf, type Limits } from './collect.js';
import { formatFor, type Format } from './comments.js';
import type { KeyValue } from './model.js';
import type { ReportSources } from './request.js';

export interface EventWords {
  format: Format;
  limits: Limits;
}

export function eventTitle({ format }: EventWords, event: MonitoringEvent): string {
  if (event.code.startsWith('alarm:')) {
    if (event.origin === 'DATA_QUALITY') return format.tr('event.cloud_lost');
    return format.tr('event.alarm', { code: displayCode(event.nativeCode) });
  }
  return (HEALTH_CHECKS as readonly string[]).includes(event.code) ? format.t(`health.${event.code}.title`) : format.tr('event.other');
}

export function catalogued({ format }: EventWords, code: number | null) {
  const entry = code === null ? null : alarmEntry(code);
  return entry ? { entry, text: alarmText(entry, format.language) } : null;
}

export function eventDescription(context: EventWords, event: MonitoringEvent): string {
  const { format } = context;
  if (event.code.startsWith('alarm:')) {
    const reported = sanitizeText(event.context.description, 200);
    const known = catalogued(context, event.nativeCode);
    const parts = [reported, known && known.text.meaning !== reported ? known.text.meaning : null].filter(Boolean);
    return parts.length > 0 ? parts.join(' — ') : format.tr('event.undocumented');
  }
  return eventTitle(context, event);
}

/** The quantity of the value a health check measures. */
function measureQuantity(check: HealthCheck, variant: string | null): Quantity | 'starts' | 'minutes' | 'count' | null {
  if (check === 'short_cycling') return 'starts';
  if (check === 'defrost_long' || check === 'unit_silent') return 'minutes';
  if (check === 'defrost_frequent') return 'count';
  const quantities = HEALTH_VALUE_QUANTITIES[check];
  const key = {
    pressure_low: 'pressure',
    pressure_drop: 'pressure',
    pressure_high: 'pressure',
    pressure_trend: 'pressure',
    circulation: 'flow',
    flow_trend: 'flow',
    no_heat: 'delta',
    slow_heating: 'temperature',
    dhw_cold: 'temperature',
    discharge_high: 'temperature',
    refrigerant: 'dischargeGap',
    backup_heater: 'outdoor',
  }[check as string];
  return (key ? quantities?.[key] : undefined) ?? (variant === 'flow_high' ? 'flow' : null);
}

/** A value of what the event measures, with its unit; null without one, or for an alarm. */
function measure({ format }: EventWords, event: MonitoringEvent, value: number | null): string | null {
  if (value === null || event.code.startsWith('alarm:')) return null;
  const quantity = measureQuantity(event.code as HealthCheck, event.variant);
  if (quantity === null) return format.number(value, 2);
  if (quantity === 'starts') return format.tr('event.starts_per_hour', { n: format.number(value) });
  if (quantity === 'minutes') return format.duration(value * MINUTE);
  if (quantity === 'count') return format.number(value, 0);
  return format.value(value, quantity);
}

export const eventValue = (context: EventWords, event: MonitoringEvent): string | null => measure(context, event, event.extreme);

export const eventMedianValue = (context: EventWords, event: MonitoringEvent): string | null => measure(context, event, eventMedian(event));

/** The reference of an event: a document for the manufacturer's, else whose rule it is. */
export function eventReference(context: EventWords, event: MonitoringEvent): string {
  const { format, limits } = context;
  if (event.code.startsWith('alarm:')) {
    const known = catalogued(context, event.nativeCode);
    const source = known?.entry.sources[0];
    return source
      ? format.tr('reference.alarm', { document: source.document, page: source.page })
      : format.t(`monitoring.origin.${event.origin}`);
  }
  const reference = event.reference === null ? null : referenceById(event.reference);
  // a model's own figure is only given once the model is confirmed
  if (reference?.document && reference.value !== null && (reference.models.length === 0 || !limits.profile.generic)) {
    return format.tr('reference.document', {
      value: `${format.number(reference.value, 2)} ${reference.unit ?? ''}`.trim(), document: reference.document, page: reference.page ?? '–',
    });
  }
  return format.t(`monitoring.origin.${event.origin}`);
}

export function eventChecks(context: EventWords, event: MonitoringEvent): string {
  if (event.code.startsWith('alarm:')) {
    return catalogued(context, event.nativeCode)?.text.checks ?? context.format.tr('event.check_manual');
  }
  return event.checks.map((key) => context.format.t(key)).join('. ');
}

export function eventState({ format }: EventWords, event: MonitoringEvent): string {
  const state = format.t(`monitoring.state.${event.state}`);
  return event.resolution ? `${state} (${format.t(`monitoring.resolution.${event.resolution}`)})` : state;
}

export function eventCause({ format }: EventWords, event: MonitoringEvent): string {
  if (event.cause) return format.t(event.cause);
  return format.tr('event.cause_unknown');
}

/** What the unit was doing when the event was recorded. */
export function eventContextText({ format }: EventWords, event: MonitoringEvent): string | null {
  const { context } = event;
  const number = (key: string) => (typeof context[key] === 'number' ? context[key] as number : null);
  const part = (label: string, value: string | null) => (value === null ? null : `${label} ${value}`);
  const speed = number('pumpSpeed');
  const hz = number('compressorHz');
  const parts = [
    part(format.tr('series.outdoor'), format.value(number('outdoor'), 'temperature')),
    part(format.tr('series.pressure'), format.value(number('pressure'), 'pressure')),
    part(format.tr('series.flow'), format.value(number('flow'), 'flow')),
    part(format.tr('series.pumpSpeed'), speed === null ? null : `${format.number(speed, 0)} %`),
    part(format.tr('series.compressorHz'), hz === null ? null : `${format.number(hz, 0)} Hz`),
    context.dhw === true ? format.tr('event.context_dhw') : null,
    context.cooling === true ? format.tr('event.context_cooling') : null,
  ].filter(Boolean);
  return parts.length > 0 ? parts.join(', ') : null;
}

/** The interventions linked to the event, from either side. */
export function linkedInterventions({ format }: EventWords, event: MonitoringEvent, interventions: readonly Intervention[]): string[] {
  return interventions
    .filter((item) => item.events.includes(event.id) || event.interventions.includes(item.id))
    .sort((a, b) => a.time - b.time)
    .map((item) => [format.date(item.time), format.t(`interventions.type.${item.type}`), sanitizeText(item.description, 120)]
      .filter(Boolean).join(' — '));
}

export interface DetailSources {
  t: ReportSources['t'];
  language: string;
  timeZone: string;
  units: Units;
  unitProfile: UnitProfile;
  interventions: readonly Intervention[];
}

/** Everything recorded about an event, translated, a line each; what is not known is left out. */
export function eventDetails(event: MonitoringEvent, sources: DetailSources): KeyValue[] {
  const format = formatFor(sources.language, sources.timeZone, sources.units, (key, values) => sources.t(key, values));
  const context: EventWords = { format, limits: limitsOf({ unitProfile: sources.unitProfile } as ReportSources) };
  const { observedMs, calendarMs } = eventDurations(event);
  const resolved = event.resolvedAt !== null && event.resolution
    ? `${format.dateTime(event.resolvedAt)} — ${format.t(`monitoring.resolution.${event.resolution}`)}` : null;
  const linked = linkedInterventions(context, event, sources.interventions);
  const lines: [string, string | null][] = [
    ['first', format.dateTime(event.firstSeen)],
    ['last', format.dateTime(event.lastSeen)],
    ['duration', format.duration(observedMs)],
    ['calendar', format.duration(calendarMs)],
    ['occurrences', String(event.occurrences)],
    ['value', eventValue(context, event)],
    ['median', eventMedianValue(context, event)],
    ['context', eventContextText(context, event)],
    ['level', format.t(`monitoring.level.${event.level}`)],
    ['confidence', format.t(`monitoring.confidence.${event.confidence}`)],
    ['cause', eventCause(context, event)],
    ['check', eventChecks(context, event)],
    ['source', format.t(`monitoring.origin.${event.origin}`)],
    ['reference', eventReference(context, event)],
    ['resolution', resolved],
    ['interventions', linked.length > 0 ? linked.join('; ') : null],
    ['comment', sanitizeText(event.comment)],
  ];
  return lines.filter(([, value]) => value).map(([key, value]) => ({ key: format.tr(`detail.${key}`), value }));
}

/** The metric to chart for an event. */
export const alarmNumber = (event: MonitoringEvent): number | null => (
  event.code.startsWith('alarm:') && event.nativeCode !== null ? decodeCode(event.nativeCode).value : null);
