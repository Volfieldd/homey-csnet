// All data here is synthetic (test/helpers/reportSources.ts).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it } from 'node:test';

import { buildReport, type BuiltReport } from '../lib/report/build.js';
import { zoneOf } from '../lib/report/chartData.js';
import { collect } from '../lib/report/collect.js';
import { comparisonDays, planComparison } from '../lib/report/compare.js';
import { formatFor } from '../lib/report/comments.js';
import { curveWords } from '../lib/report/curves.js';
import { paginate } from '../lib/report/renderPdf.js';
import type { ReportRequest } from '../lib/report/request.js';
import { METRIC_UNITS } from '../lib/units.js';
import {
  plusDays, request, syntheticSources, translator, type SyntheticOptions,
} from './helpers/reportSources.js';

const END = '2026-03-31';
const LANGUAGES = ['en', 'fr', 'nl', 'de'] as const;
type Language = typeof LANGUAGES[number];

/** Words of one language that no fixed text of the named ones holds. */
const FOREIGN: Readonly<Record<Language, RegExp>> = {
  en: /\b(the|and|with|water|heating|days?|starts over|check the|reading)\b/i,
  fr: /\b(avec|pression|relevés?|chauffage|démarrages?|jours?|vérifier|débit)\b/i,
  nl: /\b(het|een|met|niet|waterdruk|metingen|verwarming|dagen|controleren)\b/i,
  de: /\b(und|der|nicht|mit|Wasserdruck|Messwerte|Heizen|Tage|prüfen)\b/i,
};
/** Spellings two languages share: "water", "met", "die". */
const SHARED: Readonly<Partial<Record<Language, readonly Language[]>>> = { nl: ['en'], en: ['nl'] };

async function report(language: Language, days: number, extra: Partial<ReportRequest> = {}, options: Partial<SyntheticOptions> = {}) {
  const from = plusDays(END, 1 - days);
  const sources = syntheticSources({
    from, to: END, language, settingsChanges: true, ...options,
  });
  const asked = request(from, END, extra);
  if (asked.comparison?.mode === 'intervention') {
    asked.comparison.interventionId = sources.interventions().find((item) => item.type === 'pump_speed_change')?.id ?? '';
  }
  const plan = planComparison(asked.comparison, sources.interventions(), zoneOf(sources.timeZone).dayOf);
  const data = await collect(sources, asked.period, comparisonDays(plan));
  return buildReport(sources, asked, data, plan);
}

/** Every text the report shows: the strings of its model and of its charts. */
function texts(value: unknown, out: string[] = [], key = ''): string[] {
  if (typeof value === 'string') {
    if (!['kind', 'style', 'align', 'level', 'priority', 'axis', 'language', 'timeZone', 'decimal', 'state'].includes(key)) out.push(value);
  } else if (Array.isArray(value)) value.forEach((item) => texts(item, out, key));
  else if (value && typeof value === 'object') {
    for (const [name, item] of Object.entries(value)) {
      // "state" is a word of a finding, but a level and a label on a card
      if (name === 'state' && typeof item === 'string') out.push(item);
      else texts(item, out, name);
    }
  }
  return out;
}

/** A text without what holds a dot or a comma and is no decimal: references, documents, versions, dates. */
const bare = (text: string): string => text
  .replace(/\bR[A-Z]{2}-[\w.-]+/g, '') // unit references
  .replace(/\b(PMML|TCGB)\w+( rev\.? ?\d+)?/gi, '')
  .replace(/\b\d{2}\.\d{2}\.(\d{4})?/g, '')
  .replace(/\b\d+\.\d+\.\d+[-\w]*/g, '');

function assertLanguage(built: BuiltReport, language: Language): void {
  const { model } = built;
  assert.equal(model.language, language);
  // the labels are the renderers' words, the page number's still to be filled in
  // the footer holds versions, not measures
  const { labels, footer, ...shown } = model;
  const list = texts(shown);
  assert.ok(list.length > 100, 'the report has texts');
  for (const text of [...list, footer.text, ...texts(labels).map((label) => label.replace(/\{(page|pages)\}/g, ''))]) {
    assert.ok(!/\b(report|monitoring|health|analytics|interventions|manufacturer|curve|maintenance)\.[a-z_]+/.test(text), `${language}: raw key in ${text}`);
    assert.ok(!/__\w+__|\{(page|pages)\}|\bundefined\b|\bNaN\b|\[object/.test(text), `${language}: placeholder in ${text}`);
    assert.ok(!/\((s|es|en|e|n)\)|Zeitraum\/Zeiträume/.test(text), `${language}: a plural left open in ${text}`);
    assert.ok(!/→|->/.test(text), `${language}: an arrow in ${text}`);
  }
  for (const other of LANGUAGES) {
    if (other === language || SHARED[language]?.includes(other)) continue;
    // "Test" data of another language would show here too: the made up story follows the language
    const found = list.find((text) => FOREIGN[other].test(text) && !/CSNet|Hitachi/.test(text));
    assert.equal(found, undefined, `${language}: ${other} words in ${found}`);
  }
  const wrong = language === 'en' ? /\d,\d{1,2}(?!\d)/ : /\d\.\d{1,2}(?![\d.])/;
  const decimals = list.map(bare).find((text) => wrong.test(text));
  assert.equal(decimals, undefined, `${language}: decimal mark in ${decimals}`);
}

describe('reports in every language of the app', () => {
  for (const language of LANGUAGES) {
    it(`writes the summary in ${language}, on two pages`, async () => {
      const built = await report(language, 40);
      assertLanguage(built, language);
      assert.equal(paginate(built.model).length, 2);
      // a long finding is not cut in the middle: the alarm on water pressure has the longest check
      const full = await report(language, 30, {}, { manyAlarms: 60 });
      assertLanguage(full, language);
      assert.equal(paginate(full.model).length, 2);
      const front = paginate(built.model)[0]!.flatMap((shape) => (shape.type === 'text' ? [shape.text] : []));
      assert.deepEqual(front.filter((line) => line.endsWith('…')), [], 'nothing is cut on the first page');
    });

    it(`writes the detailed report and its exports in ${language}`, async () => {
      const built = await report(language, 45, {
        kind: 'detailed', comparison: { mode: 'intervention', interventionId: '', days: 10 },
      }, { journalDays: 40 });
      assertLanguage(built, language);
      const header = (csv: string) => csv.split('\r\n')[0]!.replace(/^\uFEFF/, '');
      const separator = language === 'en' ? ',' : ';';
      assert.ok(header(built.dataCsv).split(separator).length > 10, 'columns of the data export');
      assert.ok(header(built.eventsCsv).split(separator).length > 10, 'columns of the events export');
      assert.equal(built.dataCsv.includes(';'), language !== 'en');
      const word = JSON.parse(readFileSync(join(import.meta.dirname, '..', 'locales', `${language}.json`), 'utf8')) as {
        report: { doc: { file: { prefix: string } } };
      };
      assert.ok(built.basename.startsWith(`CSNET_${word.report.doc.file.prefix}_`), built.basename);
    });
  }

  it('writes an unsupported language in English, its numbers and dates included', () => {
    const format = formatFor('es', 'UTC', METRIC_UNITS, translator('en'));
    assert.equal(format.language, 'en');
    assert.equal(format.native, false);
    assert.equal(format.number(1234.5), '1,234.5');
  });

  it('writes numbers, classes and curves as each language does', () => {
    const of = (language: Language) => formatFor(language, 'Europe/Paris', METRIC_UNITS, translator(language));
    assert.equal(of('de').number(1234.5), '1.234,5');
    assert.equal(of('en').percent(0.985), '98%');
    assert.equal(of('fr').percent(0.985), '98\u00a0%');
    assert.equal(of('de').symbol('temperature_delta'), 'K');
    assert.equal(of('de').classLabel('>=15', 'temperature'), 'ab 15\u00a0°C');
    assert.equal(of('fr').classLabel('-10..-5', 'temperature'), '-10 … -5\u00a0°C');
    assert.equal(of('en').tn('events.times', 1), 'once');
    const curve = curveWords(of('fr'), 'C1 gradient eco 2');
    assert.ok(curve.includes('Circuit 1') && !curve.includes('gradient'), curve);
    assert.ok(curveWords(of('en'), 'fixed 40 5', 'c2').startsWith('Circuit 2'));
    assert.equal(curveWords(of('en'), 'something else'), 'something else');
  });
});
