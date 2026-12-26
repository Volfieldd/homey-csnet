/*
 * The report model laid out on A4 pages. Everything is first cut into chunks that are
 * never split (a line, a row of cards, a table row, a chart), then the chunks are poured
 * into pages: a heading stays with what follows it, and a table or a checklist that
 * goes on repeats its header.
 */
import { layoutChart, offsetShapes } from './charts.js';
import { fitText, textWidth, wrapText } from './fonts.js';
import { ITEM_FIELDS, THEME } from './model.js';
import type {
  Block, Item, KpiCard, ReportModel, StateLevel,
} from './model.js';
import {
  PAGE_HEIGHT, PAGE_WIDTH, PdfDocument, type Point, type Shape,
} from './pdf.js';

export const MARGIN = 40;
export const CONTENT_WIDTH = PAGE_WIDTH - 2 * MARGIN;
const HEADER_HEIGHT = 30;
const CONTENT_TOP = HEADER_HEIGHT + 18;
/** No chunk is taller than the room for content less this, so a heading always fits above one. */
const HEADING_RESERVE = 130;

interface Chunk {
  height: number;
  /** x from the left edge of the page, y from the top of the chunk. */
  shapes: Shape[];
  /** Space above, dropped at the top of a page. */
  gap?: number;
  keepWithNext?: boolean;
  breakBefore?: boolean;
  /** Drawn again when a page break falls just before this chunk. */
  repeat?: Chunk;
}

const text = (
  x: number,
  y: number,
  value: string,
  size: number,
  options: { bold?: boolean; colour?: string; anchor?: 'start' | 'middle' | 'end' } = {},
): Shape => ({
  type: 'text', x, y, text: value, size, colour: THEME.navy, ...options,
});

const rect = (x: number, y: number, w: number, h: number, fill?: string, stroke?: string, width?: number, dash?: number[]): Shape => ({
  type: 'rect', x, y, w, h, fill, stroke, width, dash,
});

const rule = (x1: number, y: number, x2: number, colour: string = THEME.rule, width = 0.6, dash?: number[]): Shape => ({
  type: 'path', points: [[x1, y], [x2, y]], stroke: colour, width, dash,
});

const block = (lines: readonly string[], x: number, y: number, size: number, step: number, options: Parameters<typeof text>[4] = {}): Shape[] => (
  lines.map((line, i) => text(x, y + i * step, line, size, options)));

/** A shape of its own for each level, 10 points wide, its top left corner at (x, y). */
function mark(level: StateLevel | 'info' | 'low', x: number, y: number): Shape[] {
  const sign = (value: string, dy: number, colour: string): Shape => text(x + 5, y + dy, value, 7.5, { bold: true, colour, anchor: 'middle' });
  switch (level) {
    case 'act':
      return [rect(x, y, 10, 10, THEME.orange), sign('!', 7.7, THEME.white)];
    case 'watch': {
      const points: Point[] = [[x + 5, y - 0.5], [x + 11, y + 10], [x - 1, y + 10]];
      return [{
        type: 'path', points, close: true, stroke: THEME.orange, width: 1.2,
      }, sign('!', 8.5, THEME.navy)];
    }
    case 'ok':
      return [{
        type: 'circle', cx: x + 5, cy: y + 5, r: 5, stroke: THEME.blue, width: 1.1,
      }, {
        type: 'path', points: [[x + 2.5, y + 5], [x + 4.5, y + 7.3], [x + 7.6, y + 2.8]], stroke: THEME.navy, width: 1.2,
      }];
    case 'low':
      return [{
        type: 'circle', cx: x + 5, cy: y + 5, r: 4.5, stroke: THEME.grey, width: 1.1,
      }];
    case 'info':
      return [rect(x, y, 10, 10, undefined, THEME.blue, 1), sign('i', 7.7, THEME.navy)];
    default:
      return [rect(x, y, 10, 10, undefined, THEME.grey, 0.9, [2, 1.5]), sign('?', 7.7, THEME.grey)];
  }
}

/** Keep the first two and the last two lines of a block of lines on the same page. */
function lineChunks(chunks: Chunk[], keepAll: boolean): Chunk[] {
  return chunks.map((chunk, i) => ({
    ...chunk,
    keepWithNext: i < chunks.length - 1 && (keepAll || i === 0 || i === chunks.length - 2),
  }));
}

function titleChunk(model: ReportModel): Chunk {
  const { title } = model;
  const inner = CONTENT_WIDTH - 28;
  const heading = wrapText(title.title, inner, 20, true);
  const subtitle = title.subtitle ? wrapText(title.subtitle, inner, 11) : [];
  const band = 16 + heading.length * 24 + subtitle.length * 14 + 8;
  const shapes: Shape[] = [
    rect(MARGIN, 0, CONTENT_WIDTH, band, THEME.navy),
    ...block(heading, MARGIN + 14, 32, 20, 24, { bold: true, colour: THEME.white }),
    ...block(subtitle, MARGIN + 14, 32 + heading.length * 24, 11, 14, { colour: THEME.white }),
  ];
  let y = band;
  if (title.facts.length > 0) {
    const facts: Shape[] = [];
    let row = 6;
    for (const fact of title.facts) {
      const key = wrapText(fact.key, 140, 9, true);
      const value = wrapText(fact.value ?? model.labels.unknown, inner - 150, 9);
      facts.push(
        ...block(key, MARGIN + 14, y + row + 10, 9, 12, { bold: true, colour: THEME.grey }),
        ...block(value, MARGIN + 164, y + row + 10, 9, 12),
      );
      row += Math.max(key.length, value.length) * 12 + 2;
    }
    shapes.push(rect(MARGIN, y, CONTENT_WIDTH, row + 6, THEME.background), ...facts);
    y += row + 6;
  }
  if (title.notice) {
    const notice = wrapText(title.notice, CONTENT_WIDTH - 14, 8.5);
    shapes.push(rect(MARGIN, y + 8, 3, notice.length * 11 + 2, THEME.orange), ...block(notice, MARGIN + 10, y + 17, 8.5, 11, { colour: THEME.grey }));
    y += notice.length * 11 + 10;
  }
  return { height: y, shapes };
}

function headingChunk(value: string, level: 1 | 2): Chunk {
  const size = level === 1 ? 14 : 11;
  const step = size + 3;
  const lines = wrapText(value, CONTENT_WIDTH, size, true);
  const shapes = block(lines, MARGIN, size, size, step, { bold: true, colour: level === 1 ? THEME.navy : THEME.blue });
  const height = lines.length * step;
  if (level === 1) shapes.push(rule(MARGIN, height + 2, MARGIN + CONTENT_WIDTH, THEME.blue, 1.2));
  return {
    height: height + (level === 1 ? 9 : 3), shapes, gap: level === 1 ? 18 : 10, keepWithNext: true,
  };
}

function kpiChunks(cards: readonly KpiCard[], unknown: string): Chunk[] {
  const space = 10;
  const width = (CONTENT_WIDTH - 2 * space) / 3;
  const inner = width - 16;
  const card = (kpi: KpiCard, x: number) => {
    const shapes: Shape[] = [];
    const label = wrapText(kpi.label, inner, 8);
    shapes.push(...block(label, x + 8, 14, 8, 10, { colour: THEME.grey }));
    let y = 8 + label.length * 10;
    const value = kpi.value ?? unknown;
    const unit = kpi.value === null ? '' : kpi.unit ?? '';
    const unitWidth = unit ? textWidth(unit, 10) + 3 : 0;
    const size = [18, 15, 12].find((candidate) => textWidth(value, candidate, true) + unitWidth <= inner);
    if (size !== undefined) {
      shapes.push(text(x + 8, y + 19, value, size, { bold: true }));
      if (unit) shapes.push(text(x + 8 + textWidth(value, size, true) + 3, y + 19, unit, 10, { colour: THEME.grey }));
      y += 24;
    } else {
      const lines = wrapText(unit ? `${value} ${unit}` : value, inner, 11, true);
      shapes.push(...block(lines, x + 8, y + 14, 11, 13, { bold: true }));
      y += lines.length * 13 + 6;
    }
    if (kpi.note) {
      const note = wrapText(kpi.note, inner, 7.5);
      shapes.push(...block(note, x + 8, y + 7, 7.5, 9, { colour: THEME.grey }));
      y += note.length * 9 + 2;
    }
    if (kpi.state) {
      const state = wrapText(kpi.state.label, inner - 15, 8, true);
      shapes.push(...mark(kpi.state.level, x + 9, y + 3), ...block(state, x + 24, y + 11, 8, 10, { bold: true }));
      y += state.length * 10 + 6;
    }
    return { shapes, height: y + 6 };
  };

  const chunks: Chunk[] = [];
  for (let at = 0; at < cards.length; at += 3) {
    const row = cards.slice(at, at + 3).map((kpi, i) => ({ x: MARGIN + i * (width + space), kpi }));
    const drawn = row.map(({ kpi, x }) => card(kpi, x));
    const height = Math.max(...drawn.map((entry) => entry.height));
    chunks.push({
      height,
      gap: at === 0 ? 10 : space,
      shapes: drawn.flatMap((entry, i) => [rect(row[i]!.x, 0, width, height, THEME.background, THEME.rule, 0.6), ...entry.shapes]),
    });
  }
  return chunks;
}

function itemChunks(item: Item, model: ReportModel): Chunk[] {
  const { labels } = model;
  const x = MARGIN + 17;
  const width = CONTENT_WIDTH - 17;
  const chunks: Chunk[] = [];
  const title = wrapText(item.title, width, 10, true);
  title.forEach((line, i) => chunks.push({
    height: 13,
    shapes: [...(i === 0 ? mark({
      high: 'act', medium: 'watch', low: 'low', info: 'info',
    }[item.priority ?? 'low'] as StateLevel | 'low' | 'info', MARGIN + 1, 1.5) : []), text(x, 10, line, 10, { bold: true })],
  }));
  if (item.priority) {
    const name = ({
      high: 'priorityHigh', medium: 'priorityMedium', low: 'priorityLow', info: 'priorityInfo',
    } as const)[item.priority];
    for (const line of wrapText(labels[name], width, 8, true)) {
      chunks.push({ height: 11, shapes: [text(x, 8.5, line, 8, { bold: true, colour: THEME.grey })] });
    }
  }
  const present = ITEM_FIELDS.filter((field) => item[field] !== undefined && item[field] !== '');
  const labelWidth = Math.min(120, Math.max(0, ...present.map((field) => textWidth(labels[field], 8.5, true))) + 10);
  for (const field of present) {
    const name = wrapText(labels[field], labelWidth - 6, 8.5, true);
    const value = wrapText(item[field]!, width - labelWidth, 9);
    for (let i = 0; i < Math.max(name.length, value.length); i += 1) {
      const shapes: Shape[] = [];
      if (name[i] !== undefined) shapes.push(text(x, 9, name[i]!, 8.5, { bold: true, colour: THEME.grey }));
      if (value[i] !== undefined) shapes.push(text(x + labelWidth, 9, value[i]!, 9));
      chunks.push({ height: 11.5, shapes });
    }
  }
  const height = chunks.reduce((sum, chunk) => sum + chunk.height, 0);
  const kept = lineChunks(chunks, height <= 220);
  // A long item keeps its title with its first lines.
  if (height > 220) kept.slice(0, title.length + 2).forEach((chunk) => Object.assign(chunk, { keepWithNext: true }));
  kept[0]!.gap = 9;
  return kept;
}

function tableChunks(table: Extract<Block, { kind: 'table' }>, model: ReportModel, maxHeight: number): Chunk[] {
  const total = table.columns.reduce((sum, column) => sum + column.width, 0);
  let left = MARGIN;
  const columns = table.columns.map((column) => {
    const width = (CONTENT_WIDTH * column.width) / total;
    const placed = { ...column, x: left, w: width };
    left += width;
    return placed;
  });
  const cell = (column: typeof columns[number], lines: readonly string[], y: number, options: Parameters<typeof text>[4] = {}): Shape[] => {
    const anchors = { left: 'start', right: 'end', center: 'middle' } as const;
    const anchor = anchors[column.align ?? 'left'];
    const at = { start: column.x + 4, end: column.x + column.w - 4, middle: column.x + column.w / 2 }[anchor];
    return block(lines, at, y, 8.5, 10.5, { ...options, anchor });
  };
  const heads = columns.map((column) => wrapText(column.label, column.w - 8, 8.5, true));
  const headHeight = Math.max(1, ...heads.map((lines) => lines.length)) * 10.5 + 7;
  const headShapes: Shape[] = [
    rect(MARGIN, 0, CONTENT_WIDTH, headHeight, THEME.navy),
    ...columns.flatMap((column, i) => cell(column, heads[i]!, 11.5, { bold: true, colour: THEME.white })),
  ];
  const header: Chunk = { height: headHeight, shapes: headShapes };
  const continued: Chunk = {
    height: headHeight + 11,
    shapes: [text(MARGIN, 8, model.labels.continued, 7.5, { colour: THEME.grey }), ...offsetShapes(headShapes, 0, 11)],
  };

  const chunks: Chunk[] = [{ ...header, gap: 8, keepWithNext: table.rows.length > 0 }];
  // A row taller than a page goes on in a row of its own.
  const perChunk = Math.floor((maxHeight - continued.height - 7) / 10.5);
  table.rows.forEach((row, index) => {
    const cells = columns.map((column, i) => wrapText(row[i] ?? model.labels.unknown, column.w - 8, 8.5));
    const count = Math.max(1, ...cells.map((lines) => lines.length));
    for (let from = 0; from < count; from += perChunk) {
      const height = Math.min(perChunk, count - from) * 10.5 + 6;
      chunks.push({
        height,
        repeat: index > 0 || from > 0 ? continued : undefined,
        shapes: [
          ...(index % 2 === 1 ? [rect(MARGIN, 0, CONTENT_WIDTH, height, THEME.background)] : []),
          ...columns.flatMap((column, i) => cell(column, cells[i]!.slice(from, from + perChunk), 10.5)),
          rule(MARGIN, height, MARGIN + CONTENT_WIDTH),
        ],
      });
    }
  });
  return chunks;
}

function checklistChunks(lines: readonly string[], model: ReportModel): Chunk[] {
  const { labels } = model;
  const box = 64;
  const textSpace = CONTENT_WIDTH - 3 * box;
  const centre = (i: number) => MARGIN + textSpace + box * i + box / 2;
  const heads = [labels.conform, labels.toFix, labels.notChecked].map((label) => wrapText(label, box - 6, 8, true));
  const point = wrapText(labels.checkPoint, textSpace - 8, 8, true);
  const headHeight = Math.max(point.length, ...heads.map((head) => head.length)) * 10 + 7;
  const headShapes: Shape[] = [
    rect(MARGIN, 0, CONTENT_WIDTH, headHeight, THEME.background),
    ...block(point, MARGIN + 4, 11, 8, 10, { bold: true }),
    ...heads.flatMap((head, i) => block(head, centre(i), 11, 8, 10, { bold: true, anchor: 'middle' })),
    rule(MARGIN, headHeight, MARGIN + CONTENT_WIDTH, THEME.navy, 0.9),
  ];
  const continued: Chunk = {
    height: headHeight + 11,
    shapes: [text(MARGIN, 8, labels.continued, 7.5, { colour: THEME.grey }), ...offsetShapes(headShapes, 0, 11)],
  };
  const rows = lines.map((line, index): Chunk => {
    const wrapped = wrapText(line, textSpace - 8, 9);
    const height = Math.max(18, wrapped.length * 11.5 + 6);
    return {
      height,
      repeat: index > 0 ? continued : undefined,
      shapes: [
        ...block(wrapped, MARGIN + 4, 12, 9, 11.5),
        ...[0, 1, 2].map((i) => rect(centre(i) - 5, height / 2 - 5, 10, 10, undefined, THEME.navy, 0.9)),
        rule(MARGIN, height, MARGIN + CONTENT_WIDTH),
      ],
    };
  });
  return [{
    height: headHeight, shapes: headShapes, gap: 8, keepWithNext: rows.length > 0,
  }, ...rows];
}

function blockChunks(entry: Block, model: ReportModel, maxHeight: number): Chunk[] {
  const { labels } = model;
  switch (entry.kind) {
    case 'kpis':
      return kpiChunks(entry.cards, labels.unknown);
    case 'heading':
      return [headingChunk(entry.text, 2)];
    case 'paragraph': {
      const size = entry.small ? 8 : 9.5;
      const step = size + 3;
      const chunks = lineChunks(wrapText(entry.text, CONTENT_WIDTH, size).map((line): Chunk => ({
        height: step, shapes: line === '' ? [] : [text(MARGIN, size, line, size, { colour: entry.small ? THEME.grey : THEME.navy })],
      })), false);
      chunks[0]!.gap = 7;
      return chunks;
    }
    case 'items':
      return entry.items.flatMap((item) => itemChunks(item, model));
    case 'table':
      return tableChunks(entry, model, maxHeight);
    case 'chart': {
      const parts = layoutChart(entry.chart, CONTENT_WIDTH, model).map((part): Chunk => ({
        height: part.height, shapes: offsetShapes(part.shapes, MARGIN, 0),
      }));
      const height = parts.reduce((sum, part) => sum + part.height, 0);
      // In one piece when a page can hold it; else the plot, then its legend line by line.
      const chunks = parts.map((part, i) => ({ ...part, keepWithNext: i < parts.length - 1 && (height <= maxHeight || i === 0) }));
      chunks[0]!.gap = 14;
      return chunks;
    }
    case 'checklist':
      return checklistChunks(entry.lines, model);
    case 'notes': {
      const title = headingChunk(entry.title, 2);
      const lines = Array.from({ length: entry.lines }, (): Chunk => ({ height: 22, shapes: [rule(MARGIN, 21, MARGIN + CONTENT_WIDTH)] }));
      return [title, ...lines];
    }
    case 'signature': {
      const chunks: Chunk[] = [];
      for (let at = 0; at < entry.fields.length; at += 3) {
        const fields = entry.fields.slice(at, at + 3);
        const width = (CONTENT_WIDTH - (fields.length - 1) * 20) / fields.length;
        const names = fields.map((field) => wrapText(field, width, 8.5, true));
        const top = Math.max(...names.map((lines) => lines.length)) * 11;
        chunks.push({
          height: top + 40,
          gap: 16,
          shapes: names.flatMap((lines, i) => {
            const x = MARGIN + i * (width + 20);
            return [...block(lines, x, 9, 8.5, 11, { bold: true, colour: THEME.grey }), rule(x, top + 38, x + width, THEME.navy, 0.9)];
          }),
        });
      }
      return chunks;
    }
    case 'keyValues': {
      const chunks = entry.entries.flatMap((pair, index): Chunk[] => {
        const key = wrapText(pair.key, 160, 9, true);
        const value = wrapText(pair.value ?? labels.unknown, CONTENT_WIDTH - 176, 9);
        const count = Math.max(key.length, value.length);
        const lines = Array.from({ length: count }, (_, i): Chunk => {
          const shapes: Shape[] = [];
          if (key[i] !== undefined) shapes.push(text(MARGIN + 4, 10, key[i]!, 9, { bold: true, colour: THEME.grey }));
          if (value[i] !== undefined) shapes.push(text(MARGIN + 172, 10, value[i]!, 9));
          if (i === count - 1) shapes.push(rule(MARGIN, 14, MARGIN + CONTENT_WIDTH));
          return { height: i === count - 1 ? 15 : 11.5, shapes };
        });
        const kept = lineChunks(lines, count <= 12);
        if (index === 0) kept[0]!.gap = 7;
        return kept;
      });
      return chunks;
    }
    default:
      return [];
  }
}

function headerAndFooter(model: ReportModel, footer: readonly string[], page: number, pages: number): Shape[] {
  const label = model.labels.page.replace('{page}', String(page)).replace('{pages}', String(pages));
  const footerTop = PAGE_HEIGHT - 22 - footer.length * 9.5;
  return [
    rect(0, 0, PAGE_WIDTH, PAGE_HEIGHT, THEME.white),
    rect(0, 0, PAGE_WIDTH, HEADER_HEIGHT, THEME.navy),
    rect(0, HEADER_HEIGHT, PAGE_WIDTH, 2, THEME.blue),
    text(MARGIN, 19, fitText(model.header.left, CONTENT_WIDTH * 0.58, 10, true), 10, { bold: true, colour: THEME.white }),
    text(PAGE_WIDTH - MARGIN, 19, fitText(model.header.right, CONTENT_WIDTH * 0.38, 8.5), 8.5, { colour: THEME.white, anchor: 'end' }),
    rule(MARGIN, footerTop, PAGE_WIDTH - MARGIN, THEME.grey, 0.6),
    ...block(footer, MARGIN, footerTop + 11, 7.5, 9.5, { colour: THEME.grey }),
    text(PAGE_WIDTH - MARGIN, footerTop + 11, label, 8, { bold: true, anchor: 'end' }),
  ];
}

/** The shapes of every page. */
export function paginate(model: ReportModel): Shape[][] {
  const footer = wrapText(model.footer.text, CONTENT_WIDTH - 90, 7.5);
  const bottom = PAGE_HEIGHT - 22 - footer.length * 9.5 - 10;
  const maxHeight = bottom - CONTENT_TOP - HEADING_RESERVE;

  const chunks: Chunk[] = [titleChunk(model)];
  for (const section of model.sections) {
    chunks.push({ ...headingChunk(section.title, 1), breakBefore: section.newPage, keepWithNext: section.blocks.length > 0 });
    for (const entry of section.blocks) chunks.push(...blockChunks(entry, model, maxHeight));
  }

  let page: Shape[] = [];
  const pages: Shape[][] = [page];
  let y = CONTENT_TOP;
  const draw = (chunk: Chunk, gap: number) => {
    page.push(...offsetShapes(chunk.shapes, 0, y + gap));
    y += gap + chunk.height;
  };
  const turn = () => {
    page = [];
    pages.push(page);
    y = CONTENT_TOP;
  };
  chunks.forEach((chunk, i) => {
    if (chunk.breakBefore && y > CONTENT_TOP) turn();
    let gap = y > CONTENT_TOP ? chunk.gap ?? 0 : 0;
    // What has to fit: this chunk and everything it is kept with.
    let need = chunk.height;
    for (let at = i; chunks[at]!.keepWithNext && chunks[at + 1] && !chunks[at + 1]!.breakBefore; at += 1) {
      need += (chunks[at + 1]!.gap ?? 0) + chunks[at + 1]!.height;
    }
    const room = bottom - y - gap;
    if (y > CONTENT_TOP && need > room && (need <= bottom - CONTENT_TOP || chunk.height > room)) {
      turn();
      gap = 0;
      if (chunk.repeat) draw(chunk.repeat, 0);
    }
    draw(chunk, gap);
  });

  pages.forEach((shapes, i) => shapes.unshift(...headerAndFooter(model, footer, i + 1, pages.length)));
  return pages;
}

export function renderPdf(model: ReportModel): Uint8Array {
  const document = new PdfDocument({
    title: model.title.title,
    language: model.language,
    created: model.createdAt === undefined ? undefined : new Date(model.createdAt),
  });
  for (const shapes of paginate(model)) document.addPage().draw(shapes);
  return document.toBytes();
}
