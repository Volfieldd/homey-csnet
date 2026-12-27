/*
 * Writes an example summary and detailed maintenance report (PDF and HTML) in each language
 * of the app, from SYNTHETIC TEST DATA, every page labelled as such, to check them by eye.
 *
 *   node --import tsx scripts/render-examples.ts <folder> [translation-fragments-folder]
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

import { buildReport } from '../lib/report/build.js';
import { zoneOf } from '../lib/report/chartData.js';
import { collect } from '../lib/report/collect.js';
import { comparisonDays, planComparison } from '../lib/report/compare.js';
import { renderHtml } from '../lib/report/renderHtml.js';
import { paginate, renderPdf } from '../lib/report/renderPdf.js';
import type { ReportRequest } from '../lib/report/request.js';
import { plusDays, request, syntheticSources } from '../test/helpers/reportSources.js';

const [, , folder, fragments] = process.argv;
if (!folder) throw new Error('Usage: render-examples.ts <folder> [translation-fragments-folder]');
const out = resolve(folder);
mkdirSync(out, { recursive: true });

const LABEL: Record<string, string> = {
  fr: 'DONNÉES DE TEST SYNTHÉTIQUES',
  en: 'SYNTHETIC TEST DATA',
  nl: 'SYNTHETISCHE TESTGEGEVENS',
  de: 'SYNTHETISCHE TESTDATEN',
};

async function example(name: string, language: string, days: number, extra: Partial<ReportRequest>, journalDays?: number) {
  const to = '2026-03-31';
  const from = plusDays(to, 1 - days);
  const sources = syntheticSources({
    from, to, language, fragments, journalDays, settingsChanges: true,
  });
  // the examples carry the version they were made with
  sources.appVersion = (JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as { version: string }).version;
  const asked = request(from, to, extra);
  if (asked.comparison?.mode === 'intervention') {
    const changed = sources.interventions().find((item) => item.type === 'pump_speed_change');
    asked.comparison.interventionId = changed?.id ?? '';
  }
  const zone = zoneOf(sources.timeZone);
  const plan = planComparison(asked.comparison, sources.interventions(), zone.dayOf);
  const data = await collect(sources, asked.period, comparisonDays(plan));
  const { model, eventsCsv, dataCsv } = await buildReport(sources, asked, data, plan);
  const label = LABEL[language]!;
  model.header.left = label;
  model.footer.text = `${label} — ${model.footer.text}`;
  model.title.notice = `${label}. ${model.title.notice ?? ''}`;
  const pdf = renderPdf(model);
  writeFileSync(join(out, `${name}.pdf`), pdf);
  writeFileSync(join(out, `${name}.html`), renderHtml(model));
  writeFileSync(join(out, `${name}_events.csv`), eventsCsv);
  writeFileSync(join(out, `${name}_data.csv`), dataCsv);
  process.stdout.write(`${name}: ${paginate(model).length} pages, ${Math.round(pdf.length / 1024)} kB\n`);
}

/** What the made up user wrote for the visit, in the report's language. */
const NOTES: Record<string, { note: string; technicianNote: string }> = {
  en: {
    note: 'Noise of water heard in the underfloor heating in the evening.\nThe radiator upstairs stays lukewarm — to check. (test note)',
    technicianNote: 'Bring a pressure gauge and an air vent. (test note)',
  },
  fr: {
    note: 'Bruit de circulation entendu le soir dans le plancher chauffant.\nLe radiateur de l’étage reste tiède — à vérifier. (note de test)',
    technicianNote: 'Prévoir un manomètre et un aérateur. (note de test)',
  },
  nl: {
    note: '’s Avonds is er stromend water te horen in de vloerverwarming.\nDe radiator boven blijft lauw — na te kijken. (testnotitie)',
    technicianNote: 'Een manometer en een ontluchter meenemen. (testnotitie)',
  },
  de: {
    note: 'Abends ist in der Fußbodenheizung Wasser zu hören.\nDer Heizkörper oben bleibt lauwarm — bitte prüfen. (Testnotiz)',
    technicianNote: 'Manometer und Entlüfter mitbringen. (Testnotiz)',
  },
};

for (const language of Object.keys(NOTES)) {
  await example(`summary-${language}`, language, 40, NOTES[language]!);
  await example(`detailed-${language}`, language, 90, {
    kind: 'detailed', note: NOTES[language]!.note, comparison: { mode: 'intervention', interventionId: '', days: 14 },
  }, 80);
}
