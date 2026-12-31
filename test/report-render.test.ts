/* The rendering of the maintenance report. Every value here is invented test data. */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { inflateSync } from 'node:zlib';

import { chartToSvg, layoutChart, timeTicks } from '../lib/report/charts.js';
import { decimate, splitSegments } from '../lib/report/decimate.js';
import {
  encodeWinAnsi, textWidth, toPrintable, wrapText,
} from '../lib/report/fonts.js';
import {
  LABEL_NAMES, reportLabels, THEME,
} from '../lib/report/model.js';
import type {
  Block, ChartPoint, ChartSpec, ReportModel,
} from '../lib/report/model.js';
import {
  PAGE_HEIGHT, PAGE_WIDTH, PdfDocument, type Shape,
} from '../lib/report/pdf.js';
import { renderHtml } from '../lib/report/renderHtml.js';
import { paginate, renderPdf } from '../lib/report/renderPdf.js';

const labels = {
  ...reportLabels((key) => key.replace('report.render.', 'L_')),
  page: 'Page {page} of {pages}',
  colon: ': ',
};

const model = (blocks: Block[], extra: Partial<ReportModel> = {}): ReportModel => ({
  language: 'en',
  format: { decimal: '.', timeZone: 'UTC' },
  labels,
  title: { title: 'Test data report', facts: [{ key: 'Period', value: 'invented' }] },
  header: { left: 'Test data', right: 'invented' },
  footer: { text: 'Synthetic test data only.' },
  sections: [{ title: 'Section one', blocks }],
  ...extra,
});

const spec = (extra: Partial<ChartSpec> = {}): ChartSpec => ({
  title: 'Chart of test data',
  unit: 'bar',
  x: { kind: 'time', from: 0, to: 100_000 },
  series: [{ label: 'Series', points: [[0, 1], [10_000, 2], [20_000, 1.5]], maxGap: 15_000 }],
  meta: {
    source: 'test', period: 'test', resolution: '1 min', points: 3, coverage: 0.999, exclusions: [],
  },
  ...extra,
});

const context = { labels, format: { decimal: '.', timeZone: 'UTC' } };

/** Every shape, those inside clips included. */
function flatten(shapes: readonly Shape[]): Shape[] {
  return shapes.flatMap((shape) => (shape.type === 'clip' ? flatten(shape.shapes) : [shape]));
}

const texts = (shapes: readonly Shape[]) => flatten(shapes).flatMap((shape) => (shape.type === 'text' ? [shape] : []));
const words = (shapes: readonly Shape[]) => texts(shapes).map((shape) => shape.text);
/** Text between the header and the footer. */
const content = (page: readonly Shape[]) => texts(page).filter((shape) => shape.y > 40 && shape.y < PAGE_HEIGHT - 45);

/** The inflated content streams of a PDF, after checking its structure. */
function readPdf(bytes: Uint8Array): { raw: string; pages: string[] } {
  const buffer = Buffer.from(bytes);
  const raw = buffer.toString('latin1');
  assert.ok(raw.startsWith('%PDF-1.4\n'));
  assert.ok(raw.endsWith('%%EOF\n'));

  const xref = Number(/startxref\n(\d+)\n%%EOF/.exec(raw)![1]);
  assert.equal(raw.slice(xref, xref + 5), 'xref\n');
  const [, size] = /^xref\n0 (\d+)\n/.exec(raw.slice(xref))!;
  const entries = [...raw.slice(xref).matchAll(/(\d{10}) (\d{5}) ([nf]) \n/g)];
  assert.equal(entries.length, Number(size));
  entries.slice(1).forEach((entry, i) => {
    assert.ok(raw.startsWith(`${i + 1} 0 obj\n`, Number(entry[1])), `offset of object ${i + 1}`);
  });

  const pages: string[] = [];
  for (const match of raw.matchAll(/<< \/Length (\d+) \/Filter \/FlateDecode >>\nstream\n/g)) {
    const from = match.index + match[0].length;
    assert.equal(raw.slice(from + Number(match[1]), from + Number(match[1]) + 10), '\nendstream');
    pages.push(inflateSync(buffer.subarray(from, from + Number(match[1]))).toString('latin1'));
  }
  assert.equal(Number(/\/Type \/Pages \/Count (\d+)/.exec(raw)![1]), pages.length);
  assert.equal([...raw.matchAll(/\/Type \/Page /g)].length, pages.length);
  return { raw, pages };
}

describe('fonts', () => {
  it('measures with the widths of Helvetica and Helvetica-Bold', () => {
    assert.equal(textWidth('Hello', 1000), 722 + 556 + 222 + 222 + 556);
    assert.equal(textWidth('Hello', 1000, true), 722 + 556 + 278 + 278 + 611);
    assert.equal(textWidth('é€œ', 10), (556 + 556 + 944) / 100);
  });

  it('keeps French, Dutch and German letters and replaces what cp1252 lacks', () => {
    const kept = 'é è à ç œ Œ « » ’ ë ï ä ö ü ß € – — …';
    assert.equal(toPrintable(kept), kept);
    assert.equal(toPrintable('≥ ≤ → Δ −1'), '>= <= -> delta  -1');
    assert.equal(toPrintable('1\u202f234'), '1\u00a0234');
    assert.equal(toPrintable('Salon 🔥 nord'), 'Salon nord');
    assert.equal(toPrintable('ą 漢'), 'a ?');
    assert.deepEqual(encodeWinAnsi('€é\u202f'), [128, 233, 160]);
  });

  it('wraps within the width, never at a non-breaking space', () => {
    const lines = wrapText('une ligne assez longue pour être coupée\u00a0ici '.repeat(4), 100, 9);
    assert.ok(lines.length > 4);
    for (const line of lines) assert.ok(textWidth(line, 9) <= 100, line);
    assert.ok(lines.some((line) => line.includes('coupée\u00a0ici')));
    const word = wrapText('x'.repeat(200), 50, 9);
    assert.equal(word.join(''), 'x'.repeat(200));
    for (const line of word) assert.ok(textWidth(line, 9) <= 50);
  });
});

describe('labels', () => {
  it('asks for one key under report.render for each word', () => {
    const asked: string[] = [];
    reportLabels((key) => {
      asked.push(key);
      return key;
    });
    assert.deepEqual(asked, LABEL_NAMES.map((name) => `report.render.${name}`));
  });
});

describe('decimate', () => {
  const noisy: ChartPoint[] = Array.from({ length: 5000 }, (_, i): ChartPoint => [i * 60, 1.5 + Math.sin(i / 7) * 0.1]);
  noisy[1234] = [1234 * 60, 0.4];
  noisy[4321] = [4321 * 60, 2.9];

  it('keeps the extrema and the ends, invents nothing, and is deterministic', () => {
    const result = decimate(noisy, { maxPoints: 200 });
    assert.ok(result.length < 500);
    const values = result.map((point) => point[1]);
    assert.ok(values.includes(0.4) && values.includes(2.9));
    assert.deepEqual(result[0], noisy[0]);
    assert.deepEqual(result[result.length - 1], noisy[noisy.length - 1]);
    const known = new Set(noisy.map((point) => point.join()));
    for (const point of result) assert.ok(known.has(point.join()));
    assert.deepEqual(decimate(noisy, { maxPoints: 200 }), result);
  });

  it('keeps both sides of threshold crossings, starts and stops, and marked instants', () => {
    const points: ChartPoint[] = Array.from({ length: 1000 }, (_, i): ChartPoint => [i, i >= 500 && i < 503 ? 0 : 50 + (i % 10)]);
    points[700] = [700, 39];
    const result = decimate(points, { maxPoints: 20, thresholds: [40], marks: [333.5] });
    const xs = new Set(result.map((point) => point[0]));
    for (const x of [333, 334, 499, 500, 502, 503, 699, 700, 701]) assert.ok(xs.has(x), String(x));
  });

  it('marks every hole with a null, whatever made it', () => {
    const points: ChartPoint[] = [[0, 1], [1, 2], [2, null], [3, 3], [20, 4], [21, 5]];
    const result = decimate(points, { maxPoints: 4, maxGap: 5 });
    assert.deepEqual(result.map((point) => point[1]), [1, 2, null, 3, null, 4, 5]);
    assert.deepEqual(splitSegments(result).map((segment) => segment.length), [2, 1, 2]);
    assert.equal(splitSegments([[0, 1], [10, 2]], null, [{ from: 2, to: 4 }]).length, 2);
    assert.equal(splitSegments([[0, 1], [10, 2]], null, [{ from: 10, to: 14 }]).length, 1);
  });
});

describe('charts', () => {
  const lines = (chart: ChartSpec) => flatten(layoutChart(chart, 500, context)[0]!.shapes)
    .flatMap((shape) => (shape.type === 'path' && shape.stroke === THEME.navy && shape.width === 1.3 ? [shape] : []));

  it('never joins across a null, a wide step or a declared hole', () => {
    const points: ChartPoint[] = [[0, 1], [10_000, 1], [20_000, null], [30_000, 1], [40_000, 1], [80_000, 1], [90_000, 1]];
    const drawn = lines(spec({ series: [{ label: 'S', points, maxGap: 15_000 }] }));
    assert.equal(drawn.length, 3);
    drawn.slice(1).forEach((path, i) => assert.ok(path.points[0]![0] > drawn[i]!.points[drawn[i]!.points.length - 1]![0]));
    const holed = spec({ series: [{ label: 'S', points: [[0, 1], [10_000, 2], [90_000, 1], [99_000, 2]], maxGap: null }], gaps: [{ from: 40_000, to: 50_000 }] });
    assert.equal(lines(holed).length, 2);
  });

  it('breaks the minimum and maximum band at the same holes', () => {
    const chart = spec({
      series: [{
        label: 'S', points: [], maxGap: 15_000, envelope: [[0, 1, 2], [10_000, 1, 2], [60_000, 1, 2], [70_000, 1, 2]],
      }],
    });
    const bands = flatten(layoutChart(chart, 500, context)[0]!.shapes).filter((shape) => shape.type === 'path' && shape.close === true);
    assert.equal(bands.length, 2);
  });

  it('keeps a single dip visible through thousands of readings', () => {
    const points: ChartPoint[] = Array.from({ length: 20_000 }, (_, i): ChartPoint => [i * 5, i === 9999 ? 0.5 : 1.5]);
    const chart = spec({ y: { min: 0, max: 2 }, series: [{ label: 'S', points, maxGap: 100 }] });
    const [path, ...others] = lines(chart);
    assert.equal(others.length, 0);
    assert.ok(path!.points.length < 4000);
    const ys = path!.points.map((point) => point[1]);
    const { shapes } = layoutChart(chart, 500, context)[0]!;
    const zero = texts(shapes).find((shape) => shape.text === '0.0')!.y - 2.8;
    const two = texts(shapes).find((shape) => shape.text === '2.0')!.y - 2.8;
    assert.ok(Math.abs(Math.max(...ys) - (zero - (zero - two) * 0.25)) < 0.01);
  });

  it('shows an unknown bar as unknown, not as zero', () => {
    const chart = spec({
      x: { kind: 'category', categories: ['a', 'b'] },
      series: [{
        label: 'S', style: 'bars', maxGap: null, points: [[0, 0], [1, null]],
      }],
    });
    const { shapes } = layoutChart(chart, 500, context)[0]!;
    assert.equal(words(shapes).filter((word) => word === '?').length, 1);
  });

  it('states the source, period, resolution, points, coverage and exclusions', () => {
    const all = layoutChart(spec(), 500, context).flatMap((part) => words(part.shapes)).join(' ');
    for (const part of ['L_source: test', 'L_period: test', 'L_resolution: 1 min', 'L_points: 3', 'L_exclusions: L_none']) assert.ok(all.includes(part), part);
    assert.ok(all.includes('L_coverage: 99%'), 'coverage is rounded down');
    const empty = layoutChart(spec({ series: [] }), 500, context).flatMap((part) => words(part.shapes));
    assert.ok(empty.includes('L_noData'));
  });

  it('tells series apart by dash, not only by colour', () => {
    const series = ['a', 'b', 'c', 'd'].map((label, i) => ({
      label, points: [[0, i], [10_000, i]] as ChartPoint[], maxGap: null,
    }));
    const paths = flatten(layoutChart(spec({ series }), 500, context)[0]!.shapes)
      .flatMap((shape) => (shape.type === 'path' && shape.points.length === 2 && !shape.close && (shape.width ?? 0) >= 1.3 ? [shape] : []));
    assert.equal(new Set(paths.map((path) => JSON.stringify(path.dash))).size, 4);
  });

  it('reads a second axis with its own unit, and draws steps as steps', () => {
    const chart = spec({
      unit: 'L/min',
      y2: { unit: '%', min: 0, max: 100 },
      series: [
        { label: 'Flow', points: [[0, 20], [50_000, 22], [100_000, 21]], maxGap: null },
        {
          label: 'Speed', axis: 'right', step: true, points: [[0, 50], [50_000, 100], [100_000, 100]], maxGap: null,
        },
      ],
    });
    const parts = layoutChart(chart, 500, context);
    const written = texts(parts[0]!.shapes);
    assert.ok(written.some((shape) => shape.text === '%' && shape.anchor === 'end'));
    const top = written.find((shape) => shape.text === '100')!;
    assert.ok(top.x > 450, 'the ticks of the second axis stand on the right');
    const [flow, speed] = flatten(parts[0]!.shapes)
      .flatMap((shape) => (shape.type === 'path' && shape.points.length > 2 && !shape.close ? [shape] : []));
    assert.equal(flow!.points.length, 3);
    assert.equal(speed!.points.length, 5);
    speed!.points.slice(1).forEach((point, i) => assert.ok(point[0] === speed!.points[i]![0] || point[1] === speed!.points[i]![1]));
    // 100 % is at the top of the second scale, whatever the flow is
    assert.ok(Math.abs(speed!.points[4]![1] - (top.y - 2.8)) < 0.01);
    assert.notDeepEqual(flow!.dash, speed!.dash);
    const all = parts.flatMap((part) => words(part.shapes));
    assert.ok(all.includes('Flow') && all.includes('Speed'));
  });

  it('shows in the legend the style of what is plotted, each entry once', () => {
    const chart = spec({
      series: [{ label: 'Series', points: [[0, 1], [10_000, 2]], maxGap: null }],
      thresholds: [{ value: 0.5, label: 'Lowest' }, { value: 2.5, label: 'Highest' }],
      markers: [{ at: 2_000, label: 'Cleaned' }, { at: 8_000, label: 'Cleaned' }],
    });
    const parts = layoutChart(chart, 500, context);
    const shapes = parts.flatMap((part) => flatten(part.shapes));
    const thresholds = shapes.flatMap((shape) => (shape.type === 'path' && shape.stroke === THEME.orange ? [shape] : []));
    assert.equal(thresholds.length, 3, 'two in the plot, one in the legend');
    assert.equal(new Set(thresholds.map((shape) => JSON.stringify([shape.stroke, shape.width, shape.dash]))).size, 1);
    const all = parts.flatMap((part) => words(part.shapes));
    for (const word of [/^Series$/, /^Lowest +· +Highest$/, /^Cleaned$/]) assert.equal(all.filter((item) => word.test(item)).length, 1, String(word));
  });

  it('puts time ticks on local midnights across a change of time', () => {
    const ticks = timeTicks(Date.UTC(2030, 2, 29), Date.UTC(2030, 3, 3), 6, 'Europe/Paris');
    assert.deepEqual(ticks.map((tick) => tick.label), ['30/03', '31/03', '01/04', '02/04', '03/04']);
    assert.equal(ticks[0]!.at, Date.UTC(2030, 2, 29, 23));
    assert.equal(ticks[2]!.at, Date.UTC(2030, 2, 31, 22));
    assert.doesNotThrow(() => timeTicks(0, 1000, 4, 'Nowhere/Invalid'));
  });

  it('writes escaped SVG without identifiers', () => {
    const svg = chartToSvg(spec({ title: '<b>"x"</b>' }), 500, context);
    assert.ok(svg.startsWith('<svg viewBox="0 0 500 '));
    assert.ok(svg.includes('&lt;b&gt;'));
    assert.ok(!svg.includes('<b>'));
    assert.ok(!svg.includes(' id='));
    assert.ok(!svg.includes('NaN'));
  });
});

describe('PDF', () => {
  it('writes a well formed document with escaped text and no author', () => {
    const document = new PdfDocument({ title: 'Été', language: 'fr', created: new Date(Date.UTC(2030, 0, 2, 3, 4, 5)) });
    document.addPage().draw([{
      type: 'text', x: 10, y: 20, text: 'a (b) \\ é', size: 9,
    }]);
    document.addPage();
    const { raw, pages } = readPdf(document.toBytes());
    assert.equal(pages.length, 2);
    assert.ok(pages[0]!.includes('(a \\(b\\) \\\\ é) Tj'));
    assert.ok(raw.includes('/Title <FEFF00C9007400E9>'));
    assert.ok(raw.includes('/CreationDate (D:20300102030405Z)'));
    assert.ok(!raw.includes('/Author'));
  });

  it('holds the texts of every block', () => {
    const { pages } = readPdf(renderPdf(model([
      { kind: 'kpis', cards: [{ label: 'Card label', value: null, state: { level: 'unknown', label: 'State words' } }] },
      { kind: 'heading', text: 'Sub heading' },
      { kind: 'paragraph', text: 'Pression ≥ 1,5 bar relevée' },
      {
        kind: 'items',
        items: [{
          title: 'Item title', priority: 'high', fact: 'A fact', check: 'A check',
        }],
      },
      { kind: 'table', columns: [{ label: 'Column', width: 1 }, { label: 'Other', width: 1 }], rows: [['cell', null]] },
      { kind: 'chart', chart: spec() },
      { kind: 'checklist', lines: ['Line to check'] },
      { kind: 'notes', title: 'Notes title', lines: 3 },
      { kind: 'signature', fields: ['Signed by'] },
      { kind: 'keyValues', entries: [{ key: 'Key', value: 'Value' }] },
    ])));
    const all = pages.join('\n');
    for (const word of [
      'Test data report', 'Section one', 'Card label', 'State words', 'Sub heading', 'Pression >= 1,5 bar relevée',
      'Item title', 'L_priorityHigh', 'L_fact', 'A fact', 'A check', 'Column', 'cell', 'L_unknown', 'Chart of test data',
      'Line to check', 'L_conform', 'L_toFix', 'L_notChecked', 'Notes title', 'Signed by', 'Key', 'Value',
      `Page 1 of ${pages.length}`, 'Synthetic test data only.',
    ]) assert.ok(all.includes(`(${word}) Tj`), word);
  });
});

describe('PDF structure', () => {
  it('marks everything read once, in elements that a screen reader follows', () => {
    const { raw, pages } = readPdf(renderPdf(model([
      { kind: 'heading', text: 'Sub heading' },
      { kind: 'items', items: [{ title: 'Item title', priority: 'high', fact: 'A fact' }] },
      { kind: 'table', columns: [{ label: 'Column', width: 1 }], rows: Array.from({ length: 120 }, (_, i) => [`cell ${i}`]) },
      { kind: 'chart', chart: spec() },
      { kind: 'checklist', lines: ['Line to check'] },
    ])));
    assert.ok(pages.length > 1);
    assert.ok(raw.includes('/MarkInfo << /Marked true >>'));
    const count = (type: string) => [...raw.matchAll(new RegExp(`/StructElem/S/${type}/`, 'g'))].length;
    assert.deepEqual(['H1', 'H2', 'H3', 'Figure'].map(count), [1, 1, 1, 1]);
    // the header repeated on the next page is not read again
    assert.deepEqual([count('TH'), count('TD')], [1 + 4, 120 + 4]);
    const objects = new Map([...raw.matchAll(/(\d+) 0 obj\n(.*?)\nendobj/gs)].map((match) => [Number(match[1]), match[2]!]));
    const marks = [...raw.matchAll(/\/Pg (\d+) 0 R\/MCID (\d+)/g)].map((match) => `${match[1]}:${match[2]}`);
    assert.equal(new Set(marks).size, marks.length);
    assert.equal(pages.reduce((sum, page) => sum + (page.match(/\/MCID/g) ?? []).length, 0), marks.length);
    for (const page of pages) {
      assert.equal((page.match(/ (BDC|BMC)$/gm) ?? []).length, (page.match(/^EMC$/gm) ?? []).length);
    }
    // each element is a child of the one it names as its parent
    for (const [id, body] of objects) {
      const parent = /^<<\/Type\/StructElem.*?\/P (\d+) 0 R/s.exec(body)?.[1];
      if (parent) assert.ok(objects.get(Number(parent))!.includes(` ${id} 0 R`) || objects.get(Number(parent))!.includes(`[${id} 0 R`), `${id}`);
    }
  });
});

describe('pagination', () => {
  const long = 'Invented long comment that has to wrap over several lines of the page without leaving it. '.repeat(5);
  const big = model([
    { kind: 'table', columns: [{ label: 'Head of table', width: 1 }, { label: 'N', width: 3 }], rows: Array.from({ length: 150 }, (_, i) => [`row ${i}`, i % 10 === 0 ? long : 'x']) },
    { kind: 'checklist', lines: Array.from({ length: 90 }, (_, i) => `check ${i}`) },
  ]);
  const mixed = model([], {
    sections: Array.from({ length: 30 }, (_, i) => ({
      title: `Heading ${i}`,
      newPage: i % 11 === 0,
      blocks: [
        { kind: 'paragraph', text: long.slice(0, 40 + ((i * 97) % 400)) },
        { kind: 'kpis', cards: Array.from({ length: (i % 5) + 1 }, () => ({ label: 'l', value: '1', note: 'n' })) },
        { kind: 'items', items: [{ title: `item ${i}`, fact: long, hypothesis: long.repeat(i % 4) }] },
        ...(i % 3 === 0 ? [{ kind: 'chart', chart: spec() } as const] : []),
      ],
    })),
  });

  it('never leaves the page, goes under 7 points, or makes a blank page', () => {
    for (const report of [big, mixed]) {
      const pages = paginate(report);
      assert.ok(pages.length > 3);
      for (const page of pages) {
        assert.ok(content(page).length > 0, 'blank page');
        for (const shape of texts(page)) {
          const width = textWidth(shape.text, shape.size, shape.bold);
          let left = shape.x;
          if (shape.anchor === 'middle') left -= width / 2;
          if (shape.anchor === 'end') left -= width;
          assert.ok(shape.size >= 7, shape.text);
          assert.ok(left >= 0 && left + width <= PAGE_WIDTH - 30, shape.text);
          assert.ok(shape.y > 0 && shape.y < PAGE_HEIGHT - 10, shape.text);
        }
        const footerTop = PAGE_HEIGHT - 22 - 9.5;
        for (const shape of flatten(page)) {
          if (shape.type === 'rect' && shape.h < 700 && shape.y > 40) assert.ok(shape.y + shape.h < footerTop, 'over the footer');
        }
      }
    }
  });

  it('leaves no heading at the foot of a page', () => {
    for (const page of paginate(mixed)) {
      const last = content(page).reduce((low, shape) => (shape.y > low.y ? shape : low));
      assert.ok(!/^Heading \d+$/.test(last.text), last.text);
    }
  });

  it('repeats table and checklist headers on every page they reach', () => {
    const pages = paginate(big).map(words);
    let continued = 0;
    for (const page of pages) {
      if (page.some((word) => /^row \d+$/.test(word))) assert.ok(page.includes('Head of table'));
      if (page.some((word) => /^check \d+$/.test(word))) assert.ok(page.includes('L_conform'));
      if (page.includes('L_continued')) continued += 1;
    }
    assert.ok(continued >= 2);
    const all = pages.flat();
    for (let i = 0; i < 150; i += 1) assert.equal(all.filter((word) => word === `row ${i}`).length, 1);
    for (let i = 0; i < 90; i += 1) assert.equal(all.filter((word) => word === `check ${i}`).length, 1);
  });

  it('cuts a row taller than a page without losing a word', () => {
    const value = Array.from({ length: 1500 }, (_, i) => `w${i}`).join(' ');
    const pages = paginate(model([{ kind: 'table', columns: [{ label: 'H', width: 1 }, { label: 'I', width: 9 }], rows: [['a', value]] }]));
    const printed = pages.flatMap((page) => content(page)).map((shape) => shape.text).join(' ').split(' ');
    for (const word of ['w0', 'w750', 'w1499']) assert.ok(printed.includes(word), word);
  });

  it('never ticks a box', () => {
    const boxes = flatten(paginate(big).flat()).filter((shape) => shape.type === 'rect' && shape.w === 10 && shape.h === 10);
    assert.equal(boxes.length, 270);
    for (const box of boxes) assert.ok(box.type === 'rect' && box.fill === undefined);
  });

  it('keeps every label of a crowded legend', () => {
    const series = Array.from({ length: 6 }, (_, i) => ({
      label: `Series ${i} ${'with a very long name '.repeat(8)}end${i}`, points: [[0, i]] as ChartPoint[], maxGap: null,
    }));
    const all = paginate(model([{ kind: 'chart', chart: spec({ series }) }])).flatMap(words).join(' ');
    for (let i = 0; i < 6; i += 1) assert.ok(all.includes(`end${i}`));
  });
});

describe('HTML', () => {
  const evil = '<script>&\'"</script>';
  const html = renderHtml(model([
    {
      kind: 'kpis',
      cards: [{
        label: evil, value: evil, unit: evil, note: evil, state: { level: 'ok', label: evil },
      }],
    },
    { kind: 'heading', text: evil },
    { kind: 'paragraph', text: evil },
    {
      kind: 'items',
      items: [{
        title: evil, priority: 'medium', fact: evil, reference: evil,
      }],
    },
    { kind: 'table', columns: [{ label: evil, width: 1 }], rows: [[evil]] },
    {
      kind: 'chart',
      chart: spec({
        title: evil,
        unit: evil,
        series: [{ label: evil, points: [[0, 1]], maxGap: null }],
        thresholds: [{ value: 1, label: evil }],
        markers: [{ at: 5, label: evil }],
        meta: {
          source: evil, period: evil, resolution: evil, points: 1, coverage: null, exclusions: [evil],
        },
        note: evil,
      }),
    },
    { kind: 'checklist', lines: [evil] },
    { kind: 'notes', title: evil, lines: 2 },
    { kind: 'signature', fields: [evil] },
    { kind: 'keyValues', entries: [{ key: evil, value: evil }] },
  ], {
    language: evil,
    header: { left: evil, right: evil },
    footer: { text: evil },
    title: {
      title: evil, subtitle: evil, facts: [{ key: evil, value: evil }], notice: evil,
    },
  }));

  it('escapes every text and carries no script and no address', () => {
    assert.ok(html.startsWith('<!DOCTYPE html>'));
    assert.ok(html.includes('&lt;script'));
    assert.ok(!/<script|<link|<img|<iframe| src=| href=|url\(|https?:|@import/i.test(html));
    assert.ok(!html.includes(evil));
  });

  it('has the printing rules and a page break for a section that asks for one', () => {
    const page = renderHtml(model([], { sections: [{ title: 'A', newPage: true, blocks: [] }] }));
    assert.ok(page.includes('@page { size: A4'));
    assert.ok(page.includes('class="new-page"'));
  });
});
