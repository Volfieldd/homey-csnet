/*
 * SYNTHETIC TEST DATA ONLY. A made up heat pump whose readings are computed from a day
 * number: no real installation, person or account. For the tests of the report and for
 * scripts/render-examples.ts; the app never imports this file.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { daysBefore } from '../../lib/history/retention.js';
import { buildQuarters } from '../../lib/history/quarters.js';
import { parseCsv } from '../../lib/history/schema.js';
import type { QuarterBucket, Sample } from '../../lib/history/types.js';
import { JOURNAL_HEADER, journalLine, type JournalRow } from '../../lib/journal.js';
import type { UnitProfile } from '../../lib/manufacturer/types.js';
import {
  applyAlarm, emptyEventStore, observeEvent, type EventStore, type MonitoringEvent,
} from '../../lib/monitoring/events.js';
import { parseIntervention, type Intervention } from '../../lib/monitoring/interventions.js';
import type { ReportRequest, ReportSources } from '../../lib/report/request.js';
import { METRIC_UNITS, type Units } from '../../lib/units.js';

export const UNIT = 4242;
export const TIME_ZONE = 'Europe/Paris';

const DAY_MS = 86_400_000;
const MINUTE_MS = 60_000;

/** What the made up user and CSNet Manager write, in the language of the Homey. */
const STORY = {
  fr: {
    flow: 'Test : débit d’eau insuffisant',
    alarm: (code: number) => `Alarme de test ${code}`,
    refill: 'Appoint d’eau (donnée de test)',
    filter: 'Filtre nettoyé — élément déposé, rincé à l’eau claire (donnée de test)',
  },
  en: {
    flow: 'Test: water flow too low',
    alarm: (code: number) => `Test alarm ${code}`,
    refill: 'Water topped up (test data)',
    filter: 'Filter cleaned — element removed, rinsed with clean water (test data)',
  },
  nl: {
    flow: 'Test: te weinig waterdebiet',
    alarm: (code: number) => `Testalarm ${code}`,
    refill: 'Water bijgevuld (testgegevens)',
    filter: 'Filter gereinigd — element uitgenomen en met schoon water gespoeld (testgegevens)',
  },
  de: {
    flow: 'Test: Wasserdurchfluss zu gering',
    alarm: (code: number) => `Testalarm ${code}`,
    refill: 'Wasser nachgefüllt (Testdaten)',
    filter: 'Filter gereinigt — Einsatz ausgebaut und mit klarem Wasser gespült (Testdaten)',
  },
};

const storyOf = (language = 'fr') => STORY[language as keyof typeof STORY] ?? STORY.en;

/** The day `count` days after this one. */
export const plusDays = (day: string, count: number): string => daysBefore(day, -count);

/** A small deterministic generator (mulberry32). */
function random(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    /* eslint-disable no-bitwise */
    state = (state + 0x6D2B79F5) >>> 0;
    let value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
    /* eslint-enable no-bitwise */
  };
}

const offsetFormat = new Intl.DateTimeFormat('en-US', {
  timeZone: TIME_ZONE, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric',
});

/** The instant a local day of the synthetic installation begins. */
export function dayStart(day: string): number {
  const wall = Date.parse(`${day}T00:00:00Z`);
  const offset = (time: number) => {
    const p = Object.fromEntries(offsetFormat.formatToParts(time).map((part) => [part.type, Number(part.value)]));
    return Date.UTC(p.year!, p.month! - 1, p.day!, p.hour!, p.minute!) - time;
  };
  return wall - offset(wall - offset(wall));
}

export interface SyntheticOptions {
  /** First and last day with data. */
  from: string;
  to: string;
  /** How many of the latest days are in the minute journal; all of them when left out. */
  journalDays?: number;
  language?: string;
  units?: Units;
  profile?: Partial<UnitProfile>;
  /** Events and interventions of the story; none when false. */
  story?: boolean;
  /** Extra alarm records, to fill the events table. */
  manyAlarms?: number;
  /** Heating curve and pump speed changes along the way. */
  settingsChanges?: boolean;
  unit?: number;
  unitName?: string;
  /** Folder of translation fragments ({en:{}, fr:{}...}) added to locales/. */
  fragments?: string;
}

/** Days apart of the story, counted from the first. */
const REFILL_EVERY = 47;

function dayNumber(day: string): number {
  return Math.round(Date.parse(`${day}T00:00:00Z`) / DAY_MS);
}

/** The rows of one local day, a reading a minute, with a hole and a few stale readings. */
export function syntheticRows(day: string, options: Pick<SyntheticOptions, 'from' | 'settingsChanges' | 'unit' | 'language'>): JournalRow[] {
  const index = dayNumber(day) - dayNumber(options.from);
  const next = random(dayNumber(day));
  const unit = options.unit ?? UNIT;
  const start = dayStart(day);
  const minutes = Math.round((dayStart(plusDays(day, 1)) - start) / MINUTE_MS);
  const season = Math.cos(((dayNumber(day) - 15) / 365.25) * 2 * Math.PI);
  const mean = 11 - 8 * season + (next() - 0.5) * 3;
  const short = index % 29 === 11;
  // a slow fall of the pressure, topped up from time to time
  const pressureBase = 1.85 - (index % REFILL_EVERY) * 0.009;
  const speedStep = options.settingsChanges && Math.floor(index / 20) % 2 === 1;
  const holeAt = index % 9 === 4 ? 13 * 60 : -1;
  const rows: JournalRow[] = [];
  let water = 28;
  let tank = 46;
  let room = 20.2;
  let electricity = 0;
  let heat = 0;
  let cycleMinute = Math.floor(next() * 20);
  let sinceDefrost = 0;
  let defrostLeft = 0;
  for (let minute = 0; minute < minutes; minute += 1) {
    const time = start + minute * MINUTE_MS;
    const hour = minute / 60;
    const outdoor = mean + 3.5 * Math.sin(((hour - 9) / 24) * 2 * Math.PI) + (next() - 0.5) * 0.3;
    const dhw = (minute >= 5 * 60 && minute < 5 * 60 + 40) || (minute >= 16 * 60 && minute < 16 * 60 + 35);
    const heating = !dhw && outdoor < 17;
    const on = short ? 6 : Math.round(26 - Math.max(0, outdoor) * 0.9);
    const off = short ? 6 : Math.round(16 + Math.max(0, outdoor) * 1.4);
    cycleMinute = (cycleMinute + 1) % (on + off);
    let running = dhw || (heating && cycleMinute < on);
    if (defrostLeft > 0) defrostLeft -= 1;
    else if (running && !dhw && outdoor < 4) {
      sinceDefrost += 1;
      if (sinceDefrost > 75) {
        defrostLeft = 6;
        sinceDefrost = 0;
      }
    }
    const alarm = index % 41 === 33 && minute >= 9 * 60 && minute < 9 * 60 + 25 ? 70 : 0;
    const defrost = defrostLeft > 0 && !alarm;
    running = !alarm && (running || defrost);
    const target = dhw ? 52 : Math.round((42 - outdoor * 0.7) * 2) / 2;
    let goal = 22;
    if (running) goal = defrost ? target - 12 : target + (short ? 3 : 1);
    water += (goal - water) * (running ? 0.18 : 0.04);
    const hz = running ? Math.round(34 + Math.max(0, 12 - outdoor) * 2 + next() * 4 + (dhw ? 12 : 0)) : 0;
    const pumping = running || heating;
    const heatingSpeed = speedStep ? 70 : 55;
    let speed = 0;
    if (pumping) speed = dhw ? 80 : heatingSpeed;
    // the flow alarm of the story comes with the flow it is about
    const flow = pumping ? Math.round(((alarm ? 9 : speed * 0.42) + (next() - 0.5) * 0.8) * 10) / 10 : 0;
    let delta = 0.2;
    if (defrost) delta = -3;
    else if (running) delta = 3 + hz / 30;
    const back = water - Math.max(0, delta);
    tank = dhw ? Math.min(52, tank + 0.18) : tank - 0.006;
    room += (running && !dhw ? 0.004 : -0.0015);
    room = Math.max(19, Math.min(21.6, room));
    const heatKw = running && delta > 0 ? Math.round(flow * delta * 0.07 * 100) / 100 : 0;
    const electricKw = running ? Math.round((0.15 + hz * 0.022) * 100) / 100 : 0.05;
    electricity += electricKw / 60;
    heat += heatKw / 60;
    const pressure = Math.round((pressureBase + (back - 32) * 0.006 + (next() - 0.5) * 0.02) * 50) / 50;
    if (holeAt >= 0 && minute >= holeAt && minute < holeAt + 150) continue;
    const stale = index % 13 === 7 && minute >= 600 && minute < 620;
    const iso = new Date(time).toISOString();
    rows.push({
      time: iso,
      unit,
      last_contact: new Date(time - (stale ? 20 * MINUTE_MS : 8000)).toISOString(),
      compressor: running,
      compressor_hz: hz,
      compressor_a: running ? Math.round(hz / 9) : 0,
      water_out: Math.round(water * 10) / 10,
      water_in: Math.round(back * 10) / 10,
      water_target: target,
      exchanger_out: Math.round((water - 0.2) * 10) / 10,
      flow_l_min: flow,
      pump_speed: speed,
      pump_running: pumping,
      outdoor: Math.round(outdoor * 2) / 2,
      outdoor_average: Math.round(mean),
      defrost,
      cooling: false,
      heat_kw: heatKw,
      electric_power_kw: electricKw,
      backup_heater: outdoor < -1 && minute >= 7 * 60 && minute < 7 * 60 + 30,
      dhw_heater: false,
      c1_status: !heating ? 'off' : `heat_thermo_${running ? 'on' : 'off'}`,
      c1_temperature: Math.round(room * 10) / 10,
      c1_target: 20.5,
      dhw_status: dhw ? 'dhw_on' : 'dhw_off',
      dhw_temperature: Math.round(tank),
      dhw_target: 52,
      dhw_boost: false,
      alarm_code: alarm,
      alarm_text: alarm ? storyOf(options.language).flow : null,
      water_pressure_bar: pressure,
      discharge_temperature: running ? Math.round(55 + hz * 0.4) : Math.round(outdoor + 8),
      evaporator_temperature: Math.round(outdoor - (running ? 6 : 0)),
      gas_temperature: running ? Math.round(water + 18) : Math.round(water),
      liquid_temperature: Math.round(back + (running ? 1 : 0)),
      electricity_today_kwh: Math.floor(electricity),
      heat_today_kwh: Math.floor(heat),
      dhw_antilegionella: false,
      heating_curve: speedStep ? 'C1 gradient eco 3' : 'C1 gradient eco 2',
      operating_mode: 'heat',
      data_quality: stale ? 'carried_over' : 'ok',
      acquisition_timestamp: iso,
    });
  }
  return rows;
}

export const syntheticCsv = (rows: readonly JournalRow[]): string => `${JOURNAL_HEADER}\n${rows.map((row) => `${journalLine(row)}\n`).join('')}`;

function translations(language: string, fragments?: string): Record<string, unknown> {
  const merge = (into: Record<string, unknown>, from: Record<string, unknown>) => {
    for (const [key, value] of Object.entries(from)) {
      if (typeof value === 'object' && value !== null) {
        into[key] = merge({ ...(into[key] as Record<string, unknown> | undefined ?? {}) }, value as Record<string, unknown>);
      } else into[key] = value;
    }
    return into;
  };
  const locale = join(import.meta.dirname, '..', '..', 'locales', `${language}.json`);
  let all = existsSync(locale) ? JSON.parse(readFileSync(locale, 'utf8')) as Record<string, unknown> : {};
  if (fragments && existsSync(fragments)) {
    for (const file of readdirSync(fragments).filter((name) => name.endsWith('.json')).sort()) {
      const part = (JSON.parse(readFileSync(join(fragments, file), 'utf8')) as Record<string, Record<string, unknown>>)[language];
      if (part) all = merge(all, part);
    }
  }
  return all;
}

export function translator(language: string, fragments?: string): ReportSources['t'] {
  const words = translations(language, fragments);
  return (key, values = {}) => {
    const found = key.split('.').reduce<unknown>((node, part) => (node as Record<string, unknown> | undefined)?.[part], words);
    // a key not translated yet shows as itself, with its values
    if (typeof found !== 'string') return [key, ...Object.values(values)].join(' ');
    return found.replace(/__(\w+?)__/g, (match, name: string) => (name in values ? String(values[name]) : match));
  };
}

/** The events and interventions a period of the made up story holds. */
function story(options: SyntheticOptions): { events: MonitoringEvent[]; interventions: Intervention[] } {
  const unit = options.unit ?? UNIT;
  const days = dayNumber(options.to) - dayNumber(options.from) + 1;
  let store: EventStore = emptyEventStore();
  const interventions: Intervention[] = [];
  const add = (index: number, input: Record<string, unknown>) => {
    const day = plusDays(options.from, index);
    const parsed = parseIntervention({ unit, date: day, ...input }, dayStart(options.to) + DAY_MS, `test-intervention-${interventions.length}`);
    if (parsed.ok) interventions.push(parsed.intervention);
  };
  for (let index = 0; index < days; index += 1) {
    const day = plusDays(options.from, index);
    const at = (minute: number) => dayStart(day) + minute * MINUTE_MS;
    if (index % 41 === 33) {
      for (let minute = 540; minute < 565; minute += 1) {
        store = applyAlarm(store, unit, at(minute), 70, { description: storyOf(options.language).flow }).store;
      }
      store = applyAlarm(store, unit, at(566), 0).store;
    }
    if (index % REFILL_EVERY === 0 && index > 0) {
      add(index, {
        type: 'refill', description: storyOf(options.language).refill, oldValue: '1,4 bar', newValue: '1,85 bar',
      });
    }
    if (index % 29 === 11) {
      for (let minute = 420; minute < 520; minute += 1) {
        store = observeEvent(store, {
          unit,
          code: 'short_cycling',
          time: at(minute),
          level: 3,
          confidence: 'medium',
          origin: 'APPLICATION_HEURISTIC',
          value: 5 + (minute % 3),
          extremum: 'max',
          cause: 'monitoring.cause.short_cycling',
          checks: ['monitoring.check.short_cycling.1', 'monitoring.check.short_cycling.2'],
        }).store;
      }
    }
  }
  if (days > 20) add(19, { type: 'filter_cleaning', description: storyOf(options.language).filter });
  if (days > 40 && options.settingsChanges) {
    add(20, { type: 'pump_speed_change', oldValue: '55 %', newValue: '70 %' });
    add(40, { type: 'water_law_change', oldValue: 'eco 2', newValue: 'eco 3' });
  }
  const many = options.manyAlarms ?? 0;
  for (let i = 0; i < many; i += 1) {
    const day = plusDays(options.from, i % days);
    const code = [2, 8, 12, 16, 23, 40, 41, 73, 74, 75, 76, 83, 84, 204][i % 14]! + 0;
    store = applyAlarm(store, unit, dayStart(day) + (600 + i) * MINUTE_MS, code, { description: storyOf(options.language).alarm(code) }).store;
    store = applyAlarm(store, unit, dayStart(day) + (603 + i) * MINUTE_MS, 0).store;
  }
  return { events: store.events, interventions };
}

export interface SyntheticSources extends ReportSources {
  /** What writeDigest was given, by day. */
  digests: Map<string, string>;
  /** Days read from the journal, in order. */
  reads: string[];
}

export function syntheticSources(options: SyntheticOptions): SyntheticSources {
  const unit = options.unit ?? UNIT;
  const all: string[] = [];
  for (let day = options.from; day <= options.to; day = plusDays(day, 1)) all.push(day);
  const inJournal = new Set(all.slice(all.length - (options.journalDays ?? all.length)));
  const told = options.story === false ? { events: [], interventions: [] } : story(options);
  const digests = new Map<string, string>();
  const reads: string[] = [];
  const language = options.language ?? 'fr';
  const samplesOf = (day: string): Sample[] => parseCsv(syntheticCsv(syntheticRows(day, options)), unit);
  const buckets = new Map<string, QuarterBucket[]>();
  const bucketsOf = (day: string) => {
    let value = buckets.get(day);
    if (!value) {
      value = buildQuarters(samplesOf(day), unit);
      buckets.set(day, value);
    }
    return value;
  };
  return {
    digests,
    reads,
    unit,
    unitName: options.unitName ?? 'Installation de test (synthétique)',
    appVersion: '0.0.0-test',
    language,
    timeZone: TIME_ZONE,
    units: options.units ?? METRIC_UNITS,
    t: translator(language, options.fragments ?? process.env.REPORT_I18N_FRAGMENTS),
    now: () => dayStart(options.to) + 20 * 3_600_000,
    journalEnabled: true,
    pollIntervalMs: MINUTE_MS,
    unitProfile: {
      profileId: 'yutaki-s-combi-r410a-4hp', status: 'confirmed', indoorRef: null, outdoorRef: null, lastMaintenance: null, ...options.profile,
    },
    journalDays: async () => [...inJournal].reverse(),
    readDay: async (day) => {
      reads.push(day);
      // nothing after "now"
      const now = dayStart(options.to) + 20 * 3_600_000;
      return inJournal.has(day) ? samplesOf(day).filter((sample) => sample.time <= now) : [];
    },
    async* quarterDays(from, to) {
      const now = dayStart(options.to) + 20 * 3_600_000;
      for (const day of all) {
        if (day < from || day > to) continue;
        const own = bucketsOf(day).filter((bucket) => bucket.time <= now);
        if (own.length > 0) yield { day, buckets: own };
      }
    },
    readDigest: async (day) => digests.get(day) ?? null,
    writeDigest: async (day, json) => {
      digests.set(day, json);
    },
    digestDays: async () => [...digests.keys()].sort(),
    events: () => told.events,
    interventions: () => told.interventions,
  };
}

export function request(from: string, to: string, extra: Partial<ReportRequest> = {}): ReportRequest {
  return {
    unit: UNIT, period: { from, to }, kind: 'summary', sections: [], note: '', technicianNote: '', comparison: null, ...extra,
  };
}
