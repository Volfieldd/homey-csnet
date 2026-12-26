/*
 * The same report model as one self-contained HTML page, for the preview and as an export:
 * inline style and SVG, no script, nothing fetched, every text escaped.
 */
import { chartToSvg, escapeHtml as e, shapesToSvg } from './charts.js';
import { ITEM_FIELDS, THEME } from './model.js';
import type {
  Block, Item, ReportModel, StateLevel,
} from './model.js';
import { columnWidths } from './renderPdf.js';

/** Width of a chart in its own units: that of the PDF, so both read alike. */
const CHART_WIDTH = 515;
const HALF_CHART_WIDTH = 251;

const STYLE = `
@page { size: A4; margin: 14mm; }
* { box-sizing: border-box; }
body { margin: 0; background: ${THEME.white}; color: ${THEME.navy}; font: 14px/1.45 Helvetica, Arial, sans-serif;
  -webkit-print-color-adjust: exact; print-color-adjust: exact; }
main { max-width: 820px; margin: 0 auto; padding: 16px; }
.band { background: ${THEME.navy}; color: ${THEME.white}; border-bottom: 3px solid ${THEME.blue}; padding: 8px 14px;
  display: flex; justify-content: space-between; gap: 12px; flex-wrap: wrap; }
.title { background: ${THEME.navy}; color: ${THEME.white}; padding: 16px; margin-top: 16px; }
.title h1 { margin: 0; font-size: 24px; }
.title p { margin: 4px 0 0; }
h2 { font-size: 19px; border-bottom: 2px solid ${THEME.blue}; padding-bottom: 4px; margin: 26px 0 10px; }
h3 { font-size: 15px; color: ${THEME.blue}; margin: 16px 0 6px; }
h2, h3 { break-after: avoid; }
p { margin: 8px 0; white-space: pre-line; overflow-wrap: anywhere; }
.small { font-size: 11px; color: ${THEME.grey}; }
.notice { border-left: 4px solid ${THEME.orange}; padding-left: 10px; color: ${THEME.grey}; }
dl { display: grid; grid-template-columns: minmax(90px, 30%) 1fr; gap: 3px 12px; margin: 8px 0; overflow-wrap: anywhere; }
dl.facts { background: ${THEME.background}; padding: 10px 14px; margin-top: 0; }
dt { font-weight: bold; color: ${THEME.grey}; }
dd { margin: 0; white-space: pre-line; }
.cards { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 10px; margin: 10px 0; }
.card { background: ${THEME.background}; border: 1px solid ${THEME.rule}; padding: 8px 10px; break-inside: avoid; overflow-wrap: anywhere; }
.card .label, .card .note { font-size: 11px; color: ${THEME.grey}; }
.card .value { font-size: 23px; font-weight: bold; }
.card .unit { font-size: 13px; font-weight: normal; color: ${THEME.grey}; }
.state { font-weight: bold; font-size: 12px; }
.mark { width: 13px; height: 13px; vertical-align: -2px; margin-right: 5px; }
.item { break-inside: avoid; margin: 12px 0; }
.item h4 { margin: 0; font-size: 14px; }
.item .priority { font-size: 12px; font-weight: bold; color: ${THEME.grey}; }
.item dl { margin: 4px 0 0 20px; grid-template-columns: max-content minmax(0, 1fr); }
table { width: 100%; border-collapse: collapse; margin: 8px 0; font-size: 12px; table-layout: fixed; }
thead { display: table-header-group; }
tr { break-inside: avoid; }
th, td { padding: 4px 6px; border-bottom: 1px solid ${THEME.rule}; vertical-align: top; overflow-wrap: anywhere; white-space: pre-line; }
thead th { background: ${THEME.navy}; color: ${THEME.white}; }
tbody tr:nth-child(even) { background: ${THEME.background}; }
.checklist thead th { background: ${THEME.background}; color: ${THEME.navy}; border-bottom: 1px solid ${THEME.navy}; }
.checklist .box { text-align: center; }
.checklist td.box span { display: inline-block; width: 13px; height: 13px; border: 1.4px solid ${THEME.navy}; }
.chart { margin: 14px 0; overflow-x: auto; break-inside: avoid; }
.chart > svg { display: block; width: 100%; min-width: 480px; height: auto; }
.pair { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; }
.pair .chart > svg { min-width: 0; }
.ruled div { height: 30px; border-bottom: 1px solid ${THEME.rule}; }
.signature { display: flex; gap: 24px; margin: 24px 0 8px; break-inside: avoid; }
.signature div { flex: 1; height: 62px; border-bottom: 1.4px solid ${THEME.navy}; font-weight: bold; color: ${THEME.grey}; font-size: 12px; }
footer { margin-top: 24px; border-top: 1px solid ${THEME.grey}; padding-top: 6px; font-size: 11px; color: ${THEME.grey}; }
.new-page { break-before: page; }
@media (max-width: 560px) { .cards, .pair { grid-template-columns: 1fr; } }
@media print { main { max-width: none; padding: 0; } .chart { overflow: visible; } .chart > svg { min-width: 0; }
  .cards { grid-template-columns: repeat(3, minmax(0, 1fr)); } }
`;

/** The same shapes as in the PDF, so that a state is not told by colour. */
function mark(level: StateLevel | 'low' | 'info'): string {
  const sign = (value: string, y: number, colour: string) => shapesToSvg([{
    type: 'text', x: 6, y, text: value, size: 8, bold: true, colour, anchor: 'middle',
  }]);
  const shapes: Record<typeof level, string> = {
    act: `<rect x="1" y="1" width="10" height="10" fill="${THEME.orange}"/>${sign('!', 9, THEME.white)}`,
    watch: `<path d="M6 0.5L12 11H0Z" fill="none" stroke="${THEME.orange}" stroke-width="1.2"/>${sign('!', 9.5, THEME.navy)}`,
    ok: `<circle cx="6" cy="6" r="5" fill="none" stroke="${THEME.blue}" stroke-width="1.1"/>`
      + `<path d="M3.5 6L5.5 8.3L8.6 3.8" fill="none" stroke="${THEME.navy}" stroke-width="1.2"/>`,
    low: `<circle cx="6" cy="6" r="4.5" fill="none" stroke="${THEME.grey}" stroke-width="1.1"/>`,
    info: `<rect x="1" y="1" width="10" height="10" fill="none" stroke="${THEME.blue}"/>${sign('i', 9, THEME.navy)}`,
    unknown: `<rect x="1" y="1" width="10" height="10" fill="none" stroke="${THEME.grey}" stroke-dasharray="2 1.5"/>${sign('?', 9, THEME.grey)}`,
  };
  return `<svg class="mark" viewBox="0 0 12 12" aria-hidden="true">${shapes[level]}</svg>`;
}

function item(entry: Item, model: ReportModel): string {
  const { labels } = model;
  const priorities = {
    high: ['act', labels.priorityHigh],
    medium: ['watch', labels.priorityMedium],
    low: ['low', labels.priorityLow],
    info: ['info', labels.priorityInfo],
  } as const;
  const priority = entry.priority ? priorities[entry.priority] : null;
  const fields = ITEM_FIELDS
    .filter((field) => entry[field] !== undefined && entry[field] !== '')
    .map((field) => `<dt>${e(labels[field])}</dt><dd>${e(entry[field]!)}</dd>`)
    .join('');
  return `<div class="item"><h4>${mark(priority ? priority[0] : 'low')}${e(entry.title)}</h4>`
    + `${priority ? `<div class="priority">${e(priority[1])}</div>` : ''}${fields ? `<dl>${fields}</dl>` : ''}</div>`;
}

function block(entry: Block, model: ReportModel): string {
  const { labels } = model;
  switch (entry.kind) {
    case 'kpis':
      return `<div class="cards">${entry.cards.map((card) => (
        `<div class="card"><div class="label">${e(card.label)}</div><div class="value">${e(card.value ?? labels.unknown)}`
        + `${card.value !== null && card.unit ? ` <span class="unit">${e(card.unit)}</span>` : ''}</div>`
        + `${card.note ? `<div class="note">${e(card.note)}</div>` : ''}`
        + `${card.state ? `<div class="state">${mark(card.state.level)}${e(card.state.label)}</div>` : ''}</div>`
      )).join('')}</div>`;
    case 'heading':
      return `<h3>${e(entry.text)}</h3>`;
    case 'paragraph':
      return `<p${entry.small ? ' class="small"' : ''}>${e(entry.text)}</p>`;
    case 'items':
      return entry.items.map((one) => item(one, model)).join('');
    case 'table': {
      const widths = columnWidths(entry);
      const total = widths.reduce((sum, width) => sum + width, 0);
      const align = (i: number) => ` style="text-align:${{ left: 'left', right: 'right', center: 'center' }[entry.columns[i]!.align ?? 'left']}"`;
      const columns = widths.map((width) => `<col style="width:${Math.round((width / total) * 10000) / 100}%">`).join('');
      const head = entry.columns.map((column, i) => `<th${align(i)}>${e(column.label)}</th>`).join('');
      const rows = entry.rows.map((row) => `<tr>${entry.columns.map((_, i) => `<td${align(i)}>${e(row[i] ?? labels.unknown)}</td>`).join('')}</tr>`);
      return `<table><colgroup>${columns}</colgroup><thead><tr>${head}</tr></thead><tbody>${rows.join('')}</tbody></table>`;
    }
    case 'chart':
      return `<div class="chart">${chartToSvg(entry.chart, entry.half ? HALF_CHART_WIDTH : CHART_WIDTH, model)}</div>`;
    case 'checklist': {
      const head = [labels.conform, labels.toFix, labels.notChecked].map((label) => `<th class="box">${e(label)}</th>`).join('');
      const boxes = '<td class="box"><span></span></td>'.repeat(3);
      const table = '<table class="checklist"><colgroup><col><col style="width:13%"><col style="width:13%"><col style="width:13%"></colgroup>'
        + `<thead><tr><th style="text-align:left">${e(labels.checkPoint)}</th>${head}</tr></thead>`
        + `<tbody>${entry.lines.map((line) => `<tr><td>${e(line)}</td>${boxes}</tr>`).join('')}</tbody></table>`;
      const title = entry.title ? `<h3>${e(entry.title)}</h3>` : '';
      const notes = entry.notes ? `<h3>${e(entry.notes.title)}</h3><div class="ruled">${'<div></div>'.repeat(entry.notes.lines)}</div>` : '';
      return `${title}${table}${notes}`;
    }
    case 'notes':
      return `<h3>${e(entry.title)}</h3><div class="ruled">${'<div></div>'.repeat(entry.lines)}</div>`;
    case 'signature':
      return `<div class="signature">${entry.fields.map((field) => `<div>${e(field)}</div>`).join('')}</div>`;
    case 'keyValues':
      return `<dl>${entry.entries.map((pair) => `<dt>${e(pair.key)}</dt><dd>${e(pair.value ?? labels.unknown)}</dd>`).join('')}</dl>`;
    default:
      return '';
  }
}

/** The blocks of a section, two half charts that follow each other side by side. */
function blocks(entries: readonly Block[], model: ReportModel): string {
  const out: string[] = [];
  for (let i = 0; i < entries.length; i += 1) {
    const entry = entries[i]!;
    const next = entries[i + 1];
    if (entry.kind === 'chart' && entry.half && next?.kind === 'chart' && next.half) {
      out.push(`<div class="pair">${block(entry, model)}${block(next, model)}</div>`);
      i += 1;
    } else out.push(block(entry.kind === 'chart' ? { ...entry, half: false } : entry, model));
  }
  return out.join('\n');
}

export function renderHtml(model: ReportModel): string {
  const { title, labels } = model;
  const facts = title.facts.map((fact) => `<dt>${e(fact.key)}</dt><dd>${e(fact.value ?? labels.unknown)}</dd>`).join('');
  const sections = model.sections.map((section) => (
    `<section${section.newPage ? ' class="new-page"' : ''}>${section.title ? `<h2>${e(section.title)}</h2>` : ''}`
    + `${blocks(section.blocks, model)}</section>`
  )).join('\n');
  return `<!DOCTYPE html>
<html lang="${e(model.language)}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<title>${e(title.title)}</title>
<style>${STYLE}</style>
</head>
<body>
<main>
<div class="band"><strong>${e(model.header.left)}</strong><span>${e(model.header.right)}</span></div>
<div class="title"><h1>${e(title.title)}</h1>${title.subtitle ? `<p>${e(title.subtitle)}</p>` : ''}</div>
${facts ? `<dl class="facts">${facts}</dl>` : ''}
${title.notice ? `<p class="notice">${e(title.notice)}</p>` : ''}
${sections}
<footer>${e(model.footer.text)}</footer>
</main>
</body>
</html>
`;
}
