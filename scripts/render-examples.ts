/*
 * Writes an example summary and detailed maintenance report (PDF and HTML) from SYNTHETIC
 * TEST DATA, every page labelled as such, to check the layout by eye.
 *
 *   node --import tsx scripts/render-examples.ts <folder> [translation-fragments-folder]
 */
import { mkdirSync, writeFileSync } from 'node:fs';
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
  const asked = request(from, to, extra);
  if (asked.comparison?.mode === 'intervention') {
    const changed = sources.interventions().find((item) => item.type === 'pump_speed_change');
    asked.comparison.interventionId = changed?.id ?? '';
  }
  const zone = zoneOf(sources.timeZone);
  const plan = planComparison(asked.comparison, sources.interventions(), zone.dayOf);
  const data = await collect(sources, asked.period, comparisonDays(plan));
  const { model } = await buildReport(sources, asked, data, plan);
  const label = LABEL[language]!;
  model.header.left = label;
  model.footer.text = `${label} — ${model.footer.text}`;
  model.title.notice = `${label}. ${model.title.notice ?? ''}`;
  const pdf = renderPdf(model);
  writeFileSync(join(out, `${name}.pdf`), pdf);
  writeFileSync(join(out, `${name}.html`), renderHtml(model));
  process.stdout.write(`${name}: ${paginate(model).length} pages, ${Math.round(pdf.length / 1024)} kB\n`);
}

const note = 'Bruit de circulation entendu le soir dans le plancher chauffant.\nLe radiateur de l’étage reste tiède — à vérifier. (note de test)';
await example('summary-fr', 'fr', 40, { note, technicianNote: 'Prévoir un manomètre et un aérateur. (note de test)' });
await example('detailed-fr', 'fr', 90, {
  kind: 'detailed', note, comparison: { mode: 'intervention', interventionId: '', days: 14 },
}, 80);
await example('summary-de', 'de', 7, {});
