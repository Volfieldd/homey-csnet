/*
 * The settings page: every text it asks for exists, its lists are those of the app, and
 * the request it builds from the form is a valid one. Translations not yet in
 * locales/*.json can be given as a folder of fragments: I18N_FRAGMENTS=<dir>.
 */
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { runInThisContext } from 'node:vm';

import { DEFAULT_RETENTION, RETENTION_DAYS } from '../lib/history/retention.js';
import { INTERVENTION_TYPES } from '../lib/monitoring/interventions.js';
import {
  MAX_NOTE, MAX_PERIOD_DAYS, REPORT_SECTIONS, type ReportRequest,
} from '../lib/report/request.js';

const LANGUAGES = ['en', 'fr', 'nl', 'de'];

type Tree = { [key: string]: string | Tree };

interface Form {
  unit: number; preset: string; from: string; to: string; kind: string; sections: string[];
  note: string; technicianNote: string; comparison: string; changeFirst: string; changeSecond: string; changesDays: string;
  beforeFrom: string; beforeTo: string; afterFrom: string; afterTo: string;
  interventionId: string; days: string; first: string; second: string;
}

interface Page {
  SECTIONS: string[];
  INTERVENTION_TYPES: string[];
  STATUSES: string[];
  RESOLUTIONS: string[];
  PRESETS: string[];
  MAX_PERIOD_DAYS: number;
  MAX_NOTE: number;
  RETENTION: { min: number; max: number };
  periodFor(preset: string, today: string, last: string | null, from?: string, to?: string):
  { period?: { from: string; to: string }; error?: string; clamped?: boolean };
  buildRequest(form: Form, today: string, last: string | null): { request?: ReportRequest; error?: string };
  latestMaintenance(declared: string | null, interventions: { type: string; time: number }[], today: string): string | null;
  statusFor(profileId: string, checked: boolean, stored: { profileId: string; status: string } | null): string;
  canShareFile(nav: unknown, file: unknown): boolean;
}

const html = readFileSync('settings/index.html', 'utf8');
const script = readFileSync('settings/maintenance.js', 'utf8');

const scope = globalThis as unknown as { window?: { CsnetMaintenance?: Page } };
scope.window = {};
runInThisContext(script, { filename: 'settings/maintenance.js' });
const page = scope.window.CsnetMaintenance!;
delete scope.window;

function merge(into: Tree, from: Tree): Tree {
  for (const [key, value] of Object.entries(from)) {
    const old = into[key];
    into[key] = typeof value === 'object' ? merge(typeof old === 'object' ? old : {}, value) : value;
  }
  return into;
}

function translations(lang: string): Map<string, string> {
  const tree = JSON.parse(readFileSync(`locales/${lang}.json`, 'utf8')) as Tree;
  const dir = process.env.I18N_FRAGMENTS;
  if (dir) {
    for (const file of readdirSync(dir).filter((name) => name.endsWith('.json')).sort()) {
      merge(tree, (JSON.parse(readFileSync(join(dir, file), 'utf8')) as Record<string, Tree>)[lang] ?? {});
    }
  }
  const flat = new Map<string, string>();
  const walk = (node: Tree, prefix: string) => {
    for (const [key, value] of Object.entries(node)) {
      if (typeof value === 'object') walk(value, `${prefix}${key}.`);
      else flat.set(prefix + key, value);
    }
  };
  walk(tree, '');
  return flat;
}

const found = (source: string, pattern: RegExp) => [...source.matchAll(pattern)].map((match) => match[1]!);

/* eslint-disable no-template-curly-in-string -- the templates as the script writes them */
/** The keys built from a list, by the template the script writes them with. */
const BUILT: Record<string, string[]> = {
  'status.${profile.status}.name': page.STATUSES.map((id) => `settings.maintenance.status.${id}.name`),
  'status.${profile.status}.source': page.STATUSES.map((id) => `settings.maintenance.status.${id}.source`),
  'availability.${key}': found(script, /row\(list, '(\w+)'/g).map((id) => `settings.maintenance.availability.${id}`),
  "resolution.${RESOLUTIONS.includes(data.resolution) ? data.resolution : 'none'}": page.RESOLUTIONS
    .map((id) => `settings.maintenance.resolution.${id}`),
  'problem.${chosen.error}': [],
  'problem.${built.error}': [],
  'section.${id}': page.SECTIONS.map((id) => `settings.maintenance.section.${id}`),
};
/* eslint-enable no-template-curly-in-string */

function usedKeys(): string[] {
  const templates = found(script, /\bt\(`((?:[^`])+)`/g);
  assert.deepEqual(templates.filter((template) => !(template in BUILT)), [], 'a built key this test does not know');
  const errors = [...found(script, /error: '(\w+)'/g), ...found(script, /problem\.(\w+)/g)];
  return [...new Set([
    ...found(html, /data-i18n="([^"]+)"/g),
    ...found(html + script, /Homey\.__\('([^']+)'/g),
    ...found(script, /\bt\('([\w.]+)'/g).map((key) => `settings.maintenance.${key}`),
    ...errors.map((key) => `settings.maintenance.problem.${key}`),
    ...Object.values(BUILT).flat(),
    ...[1, 2, 3, 4].map((level) => `monitoring.level.${level}`),
    ...page.INTERVENTION_TYPES.map((type) => `interventions.type.${type}`),
  ])];
}

const form = (changes: Partial<Form> = {}): Form => ({
  unit: 1,
  preset: '30',
  from: '',
  to: '',
  kind: 'summary',
  sections: [...page.SECTIONS],
  note: '',
  technicianNote: '',
  comparison: 'none',
  beforeFrom: '',
  beforeTo: '',
  afterFrom: '',
  afterTo: '',
  interventionId: '',
  days: '14',
  first: '',
  second: '',
  changeFirst: '',
  changeSecond: '',
  changesDays: '14',
  ...changes,
});

const TODAY = '2026-03-15';

describe('settings page', () => {
  it('has every text it asks for, in every language, with the same placeholders', () => {
    const keys = usedKeys();
    assert.ok(keys.length > 150);
    const marks = (text: string) => [...new Set(text.match(/__\w+__/g))].sort();
    const english = translations('en');
    for (const lang of LANGUAGES) {
      const texts = translations(lang);
      assert.deepEqual(keys.filter((key) => !texts.get(key)?.trim()), [], lang);
      for (const key of keys) assert.deepEqual(marks(texts.get(key)!), marks(english.get(key)!), `${lang} ${key}`);
    }
  });

  it('keeps the lists and limits of the app', () => {
    assert.deepEqual(page.SECTIONS, [...REPORT_SECTIONS]);
    assert.deepEqual(page.INTERVENTION_TYPES, [...INTERVENTION_TYPES]);
    assert.equal(page.MAX_PERIOD_DAYS, MAX_PERIOD_DAYS);
    assert.equal(page.MAX_NOTE, MAX_NOTE);
    assert.deepEqual(page.RETENTION, { ...RETENTION_DAYS });
    assert.ok(DEFAULT_RETENTION.journalDays >= page.RETENTION.min);
    assert.deepEqual(found(html, /<option value="([^"]+)" data-i18n="settings\.maintenance\.preset\./g), page.PRESETS);
  });

  it('has every element the script looks for, once', () => {
    const ids = found(html, /\sid="([^"]+)"/g);
    assert.deepEqual(ids.filter((id, i) => ids.indexOf(id) !== i), []);
    const wanted = found(script, /(?:\$\(|text\(|show\(|on\()'((?:m-|journal)[\w-]*)'/g)
      .filter((id) => !id.startsWith('m-section-') || id === 'm-section-list');
    assert.ok(wanted.length > 60);
    assert.deepEqual(wanted.filter((id) => !ids.includes(id)), []);
    for (const id of found(html, /<label[^>]* for="([^"]+)"/g)) assert.ok(ids.includes(id), id);
  });

  it('writes no text as HTML, shows the preview without scripts, and fetches nothing outside', () => {
    assert.doesNotMatch(script, /innerHTML|outerHTML|insertAdjacentHTML|document\.write|\beval\(/);
    assert.match(html, /<iframe id="m-preview" sandbox=""><\/iframe>/);
    assert.doesNotMatch(html + script + readFileSync('settings/maintenance.css', 'utf8'), /https?:\/\/|url\(\s*['"]?\/\//);
    assert.doesNotMatch(script, /userdata/);
  });

  it('keeps the settings the page already had', () => {
    for (const id of ['poll_interval', 'user_agent', 'journal', 'save', 'temperature', 'pressure', 'flow', 'day', 'show',
      'export', 'csv', 'copy', 'download', 'delete']) assert.match(html, new RegExp(`id="${id}"`), id);
  });

  it('turns a preset into whole days', () => {
    assert.deepEqual(page.periodFor('24h', TODAY, null).period, { from: '2026-03-14', to: TODAY });
    assert.deepEqual(page.periodFor('7', TODAY, null).period, { from: '2026-03-09', to: TODAY });
    assert.deepEqual(page.periodFor('12m', TODAY, null).period, { from: '2025-03-16', to: TODAY });
    assert.deepEqual(page.periodFor('maintenance', TODAY, '2025-11-02').period, { from: '2025-11-02', to: TODAY });
    assert.equal(page.periodFor('maintenance', TODAY, null).error, 'no_maintenance');
    const long = page.periodFor('maintenance', TODAY, '2020-01-01');
    assert.equal(long.clamped, true);
    assert.equal((Date.parse(long.period!.to) - Date.parse(long.period!.from)) / 86_400_000 + 1, MAX_PERIOD_DAYS);
  });

  it('counts the annual maintenances declared as the last maintenance', () => {
    const done = (date: string, type = 'annual_maintenance') => ({ type, time: Date.parse(`${date}T12:00:00Z`) });
    assert.equal(page.latestMaintenance(null, [done('2026-01-10')], TODAY), '2026-01-10');
    assert.equal(page.latestMaintenance('2025-06-01', [done('2026-01-10'), done('2026-02-01', 'refill')], TODAY), '2026-01-10');
    assert.equal(page.latestMaintenance('2026-02-01', [done('2026-01-10'), done('2026-09-01')], TODAY), '2026-02-01');
    assert.equal(page.latestMaintenance(null, [], TODAY), null);
  });

  it('refuses custom dates that are missing, reversed, ahead or too far apart', () => {
    const custom = (from: string, to: string) => page.periodFor('custom', TODAY, null, from, to).error;
    assert.equal(custom('', TODAY), 'dates_missing');
    assert.equal(custom(TODAY, '2026-03-01'), 'dates_order');
    assert.equal(custom(TODAY, '2026-03-16'), 'dates_future');
    assert.equal(custom('2024-01-01', TODAY), 'too_long');
    assert.equal(custom('2026-03-01', '2026-03-01'), undefined);
  });

  it('builds a report request', () => {
    assert.deepEqual(page.buildRequest(form({ note: '  noisy at night ' }), TODAY, null).request, {
      unit: 1,
      period: { from: '2026-02-14', to: TODAY },
      kind: 'summary',
      sections: [],
      note: 'noisy at night',
      technicianNote: '',
      comparison: null,
    });
    const detailed = page.buildRequest(form({ kind: 'detailed', sections: ['energy', 'priorities'] }), TODAY, null);
    assert.deepEqual(detailed.request!.sections, ['priorities', 'energy']);
    assert.deepEqual(page.buildRequest(form({ kind: 'detailed' }), TODAY, null).request!.sections, []);
    assert.equal(page.buildRequest(form({ kind: 'detailed', sections: [] }), TODAY, null).error, 'no_section');
  });

  it('sends no comparison with a summary, and compares what followed two setting changes', () => {
    assert.equal(page.buildRequest(form({ comparison: 'pump_speed', first: '60', second: '80' }), TODAY, null).request!.comparison, null);
    const build = (changes: Partial<Form>) => page.buildRequest(form({ kind: 'detailed', comparison: 'changes', ...changes }), TODAY, null);
    assert.deepEqual(build({ changeFirst: '2026-02-20', changeSecond: '2026-02-01' }).request!.comparison, {
      mode: 'periods', before: { from: '2026-02-02', to: '2026-02-15' }, after: { from: '2026-02-21', to: '2026-03-06' },
    });
    assert.equal(build({ changeFirst: '2026-02-01', changeSecond: '2026-02-01' }).error, 'changes');
    assert.equal(build({ changeFirst: '2026-02-01', changeSecond: '' }).error, 'changes');
    assert.equal(build({ changeFirst: '2026-02-01', changeSecond: TODAY }).error, 'changes');
  });

  it('builds each comparison, or says what is missing', () => {
    const build = (changes: Partial<Form>) => page.buildRequest(form({ kind: 'detailed', ...changes }), TODAY, null);
    const periods = {
      comparison: 'periods', beforeFrom: '2026-01-01', beforeTo: '2026-01-31', afterFrom: '2026-02-01', afterTo: '2026-02-28',
    };
    assert.deepEqual(build(periods).request!.comparison, {
      mode: 'periods',
      before: { from: '2026-01-01', to: '2026-01-31' },
      after: { from: '2026-02-01', to: '2026-02-28' },
    });
    assert.equal(build({ ...periods, afterTo: '' }).error, 'dates_missing');
    assert.deepEqual(build({ comparison: 'intervention', interventionId: 'a' }).request!.comparison, {
      mode: 'intervention', interventionId: 'a', days: 14,
    });
    assert.equal(build({ comparison: 'intervention' }).error, 'no_intervention');
    assert.equal(build({ comparison: 'intervention', interventionId: 'a', days: '0' }).error, 'window');
    assert.deepEqual(build({ comparison: 'pump_speed', first: '60', second: '80' }).request!.comparison, {
      mode: 'pump_speed', first: 60, second: 80,
    });
    for (const [first, second] of [['', '80'], ['0', '80'], ['80', '80'], ['10', '120']]) {
      assert.equal(build({ comparison: 'pump_speed', first: first!, second: second! }).error, 'speeds');
    }
  });

  it('calls a model confirmed only when the nameplate was checked', () => {
    assert.equal(page.statusFor('a', true, null), 'confirmed');
    assert.equal(page.statusFor('a', false, { profileId: 'a', status: 'confirmed' }), 'declared');
    assert.equal(page.statusFor('a', false, { profileId: 'a', status: 'probable' }), 'probable');
    assert.equal(page.statusFor('b', false, { profileId: 'a', status: 'probable' }), 'declared');
    assert.equal(page.statusFor('generic', true, { profileId: 'generic', status: 'detected' }), 'detected');
  });

  it('offers to share only when the browser says it can share the file', () => {
    assert.equal(page.canShareFile({}, {}), false);
    assert.equal(page.canShareFile({ share: () => {} }, {}), false);
    assert.equal(page.canShareFile({ share: () => {}, canShare: () => false }, {}), false);
    assert.equal(page.canShareFile({ share: () => {}, canShare: () => true }, {}), true);
    assert.equal(page.canShareFile({
      share: () => {},
      canShare: () => {
        throw new TypeError('no files');
      },
    }, {}), false);
  });
});
