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
  /** The words for the technician, in the report; else those that speak to the user. */
  technician?: boolean;
}

/** A lost connection with CSNet, recorded like an alarm but none of the unit's. */
export const cloudLost = (event: MonitoringEvent): boolean => event.origin === 'DATA_QUALITY' && event.code.startsWith('alarm:');

/** A unit alarm with a code of its own. */
export const unitAlarm = (event: MonitoringEvent): boolean => event.code.startsWith('alarm:') && !cloudLost(event);

export function eventTitle({ format }: EventWords, event: MonitoringEvent): string {
  if (cloudLost(event)) return format.tr('event.cloud_lost');
  if (event.code.startsWith('alarm:')) return format.tr('event.alarm', { code: displayCode(event.nativeCode) });
  return (HEALTH_CHECKS as readonly string[]).includes(event.code) ? format.t(`health.${event.code}.title`) : format.tr('event.other');
}

export function catalogued({ format }: EventWords, code: number | null, unitModel?: unknown) {
  const entry = alarmEntry(code, typeof unitModel === 'number' ? unitModel : null);
  return entry ? { entry, text: alarmText(entry, format.language) } : null;
}

const knownAlarm = (context: EventWords, event: MonitoringEvent) => catalogued(context, event.nativeCode, event.context.unitModel);

/**
 * What an alarm means, from the manufacturer's documents. Without them, what CSNet Manager
 * said, quoted, and only in a language the app speaks: it comes in the account's.
 */
export function alarmMeaning({ format }: EventWords, meaning: string | undefined, reported: unknown): string {
  if (meaning) return meaning;
  const text = format.native ? sanitizeText(reported, 200) : null;
  return text ? format.tr('event.reported', { text }) : format.tr('event.undocumented');
}

export function eventDescription(context: EventWords, event: MonitoringEvent): string {
  if (cloudLost(event)) return context.format.tr('event.cloud_detail');
  if (event.code.startsWith('alarm:')) return alarmMeaning(context, knownAlarm(context, event)?.text.meaning, event.context.description);
  return eventTitle(context, event);
}

/** What the manufacturer's documents say of an alarm, beyond its meaning. */
export interface AlarmFacts {
  /** The part of the installation it comes from. */
  unit: string;
  /** How far the documents say it stops the unit. */
  severity: string;
  trigger: string | null;
  consequence: string | null;
  /** CSNet Manager's own words for it, quoted, in a language the app speaks. */
  reported: string | null;
}

export function alarmFacts(context: EventWords, event: MonitoringEvent): AlarmFacts | null {
  const known = unitAlarm(event) ? knownAlarm(context, event) : null;
  if (!known) return null;
  const { format } = context;
  const text = format.native ? sanitizeText(event.context.description, 200) : null;
  return {
    unit: format.tr(`alarm_origin.${known.entry.origin}`),
    severity: format.tr(`alarm_severity.${known.entry.severity}`),
    trigger: known.text.trigger,
    consequence: known.text.consequence,
    reported: text ? format.tr('event.reported', { text }) : null,
  };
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
  if (quantity === 'starts') return format.tn('event.starts_per_hour', value, { value: format.number(value) });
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
    const source = knownAlarm(context, event)?.entry.sources[0];
    return source
      ? format.tr('reference.alarm', { document: source.document, page: source.page })
      : format.t(`monitoring.origin.${event.origin}`);
  }
  const reference = event.reference === null ? null : referenceById(event.reference);
  // a model's own figure is only given once the model is confirmed
  if (reference?.document && reference.value !== null && (reference.models.length === 0 || !limits.profile.generic)) {
    const value = format.number(reference.value, 2);
    return format.tr('reference.document', {
      value: reference.unit === '%' ? format.percentOf(value) : `${value} ${reference.unit ?? ''}`.trim(),
      document: reference.document,
      page: reference.page ?? '–',
    });
  }
  return format.t(`monitoring.origin.${event.origin}`);
}

/** One thing to check, of the keys an event records. */
export function checkText({ format, technician }: EventWords, key: string): string {
  const action = technician ? /^monitoring\.check\.(\w+\.\d+)$/.exec(key) : null;
  return action ? format.tr(`action.${action[1]}`) : format.t(key);
}

export function eventChecks(context: EventWords, event: MonitoringEvent): string {
  if (cloudLost(event)) return context.format.tr('event.cloud_check');
  if (event.code.startsWith('alarm:')) {
    return knownAlarm(context, event)?.text.checks ?? context.format.tr('event.check_manual');
  }
  return event.checks.map((key) => checkText(context, key)).join('. ');
}

/** How a record was closed; a lost connection that came back says so. */
export function resolutionText({ format }: EventWords, event: MonitoringEvent): string | null {
  if (!event.resolution) return null;
  return cloudLost(event) ? format.tr('event.cloud_restored') : format.t(`monitoring.resolution.${event.resolution}`);
}

export function eventState(context: EventWords, event: MonitoringEvent): string {
  const state = context.format.t(`monitoring.state.${event.state}`);
  const resolution = resolutionText(context, event);
  return resolution ? `${state} (${resolution})` : state;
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
    part(format.tr('series.pumpSpeed'), speed === null ? null : format.percentOf(format.number(speed, 0))),
    part(format.tr('series.compressorHz'), hz === null ? null : `${format.number(hz, 0)}\u00a0Hz`),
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
  const resolution = resolutionText(context, event);
  const resolved = event.resolvedAt !== null && resolution ? `${format.dateTime(event.resolvedAt)} — ${resolution}` : null;
  const linked = linkedInterventions(context, event, sources.interventions);
  const facts = alarmFacts(context, event);
  const lines: [string, string | null][] = [
    ['first', format.dateTime(event.firstSeen)],
    ['last', format.dateTime(event.lastSeen)],
    ['duration', format.duration(observedMs)],
    ['calendar', format.duration(calendarMs)],
    ['occurrences', format.number(event.occurrences, 0)],
    ['value', eventValue(context, event)],
    ['median', eventMedianValue(context, event)],
    ['unit', facts?.unit ?? null],
    ['severity', facts?.severity ?? null],
    ['trigger', facts?.trigger ?? null],
    ['consequence', facts?.consequence ?? null],
    ['reported', facts?.reported ?? null],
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
