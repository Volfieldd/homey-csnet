/*
 * The report model laid out on A4 pages. Everything is first cut into chunks that are
 * never split (a line, a row of cards, a table row, a chart), then the chunks are poured
 * into pages: a heading stays with what follows it, and a table or a checklist that
 * goes on repeats its header. A section meant for one page gives way, in this order, on
 * the height of its charts, its writing lines, then the length of its findings.
 */
import {
  captionParts, layoutChart, offsetShapes, type ChartCaption,
} from './charts.js';
import { fitText, textWidth, wrapText } from './fonts.js';
import { ITEM_FIELDS, THEME } from './model.js';
import type {
  Block, Item, KpiCard, ReportModel, ReportSection, StateLevel,
} from './model.js';
import {
  PAGE_HEIGHT, PAGE_WIDTH, PdfDocument, type Point, type Shape, type Tag,
} from './pdf.js';

export const MARGIN = 40;
export const CONTENT_WIDTH = PAGE_WIDTH - 2 * MARGIN;
const HEADER_HEIGHT = 30;
const CONTENT_TOP = HEADER_HEIGHT + 12;
/** No chunk is taller than the room for content less this, so a heading always fits above one. */
const HEADING_RESERVE = 130;
/** Between two charts side by side. */
const COLUMN_SPACE = 12;
const HALF_WIDTH = (CONTENT_WIDTH - COLUMN_SPACE) / 2;
/** A following section this short is held on the page of the one before it. */
const SHORT_TAIL = 110;
/** A chart of a page with room left grows by this share of its height at most. */
const CHART_GROWTH = 0.3;
/** A table no taller than this is not cut between two pages. */
const SHORT_TABLE = 220;
/** Height of a ruled line to write on. */
const RULED = 18;

/** How a section gives way, or grows, to hold on its page. */
interface Fit {
  /** Below 0, the charts grow; up to 1, they shrink to their lowest height. */
  shrink: number;
  /** Ruled lines of a block of notes, at most. */
  lines: number;
  /** How much of each finding is cut: an index of TIGHT. */
  tight: number;
}

/** Lines of a compact finding: what was seen, what to check, the hypothesis. */
const TIGHT: readonly (readonly [number, number, number])[] = [[4, 3, 2], [3, 2, 1], [2, 2, 1], [1, 2, 1], [1, 1, 0]];

const AS_WRITTEN: Fit = { shrink: 0, lines: Number.POSITIVE_INFINITY, tight: 0 };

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
  options: { bold?: boolean; colour?: string; anchor?: 'start' | 'middle' | 'end'; tag?: Tag } = {},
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

/** The shapes as part of one element of the document's structure. */
const tagged = (shapes: readonly Shape[], tag: Tag): Shape[] => shapes.map((shape) => ({ ...shape, tag }));

/** The same shapes as decoration: what is drawn again is not read again. */
const untagged = (shapes: readonly Shape[]): Shape[] => shapes.map((shape) => ({ ...shape, tag: undefined }));

/** A line of a list: its label, if any, and what it says. */
function listItem(parent: Tag): { label: Tag; body: Tag } {
  const line: Tag = { type: 'LI', parent };
  return { label: { type: 'Lbl', parent: line }, body: { type: 'LBody', parent: line } };
}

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
  const inner = CONTENT_WIDTH - 24;
  const heading = wrapText(title.title, inner, 16, true);
  const subtitle = title.subtitle ? wrapText(title.subtitle, inner, 9) : [];
  const band = 7 + heading.length * 19 + subtitle.length * 11.5 + 6;
  const shapes: Shape[] = [
    rect(MARGIN, 0, CONTENT_WIDTH, band, THEME.navy),
    ...block(heading, MARGIN + 12, 22, 16, 19, { bold: true, colour: THEME.white, tag: { type: 'H1' } }),
    ...block(subtitle, MARGIN + 12, 16 + heading.length * 19, 9, 11.5, { colour: THEME.white, tag: { type: 'P' } }),
  ];
  let y = band;
  if (title.facts.length > 0) {
    // two columns, read down then across; the second, wider, takes the longer values
    const half = Math.ceil(title.facts.length / 2);
    const columns = [
      {
        entries: title.facts.slice(0, half), x: MARGIN + 10, width: 212, keyWidth: 90,
      },
      {
        entries: title.facts.slice(half), x: MARGIN + 230, width: CONTENT_WIDTH - 236, keyWidth: 103,
      },
    ];
    const facts: Shape[] = [];
    const list: Tag = { type: 'L' };
    let height = 0;
    columns.forEach(({
      entries, x, width: columnWidth, keyWidth,
    }) => {
      let row = 4;
      for (const fact of entries) {
        const { label, body } = listItem(list);
        const key = wrapText(fact.key, keyWidth - 4, 7.5, true);
        const value = wrapText(fact.value ?? model.labels.unknown, columnWidth - keyWidth, 8);
        facts.push(
          ...block(key, x, y + row + 8, 7.5, 9.5, { bold: true, colour: THEME.grey, tag: label }),
          ...block(value, x + keyWidth, y + row + 8, 8, 9.5, { tag: body }),
        );
        row += Math.max(key.length, value.length) * 9.5 + 1.5;
      }
      height = Math.max(height, row + 5);
    });
    shapes.push(rect(MARGIN, y, CONTENT_WIDTH, height, THEME.background), ...facts);
    y += height;
  }
  if (title.notice) {
    const notice = wrapText(title.notice, CONTENT_WIDTH - 14, 7.5);
    shapes.push(rect(MARGIN, y + 5, 2.5, notice.length * 9 + 2, THEME.orange), ...block(notice, MARGIN + 9, y + 12.5, 7.5, 9, { colour: THEME.grey, tag: { type: 'P' } }));
    y += notice.length * 9 + 7;
  }
  return { height: y, shapes };
}

function headingChunk(value: string, level: 1 | 2): Chunk {
  const size = level === 1 ? 12.5 : 10.5;
  const step = size + 2.5;
  const lines = wrapText(value, CONTENT_WIDTH, size, true);
  const shapes = block(lines, MARGIN, size, size, step, {
    bold: true, colour: level === 1 ? THEME.navy : THEME.blue, tag: { type: level === 1 ? 'H2' : 'H3' },
  });
  const height = lines.length * step;
  if (level === 1) shapes.push(rule(MARGIN, height + 2, MARGIN + CONTENT_WIDTH, THEME.blue, 1.2));
  return {
    height: height + (level === 1 ? 6 : 1), shapes, gap: level === 1 ? 10 : 6, keepWithNext: true,
  };
}

function kpiChunks(cards: readonly KpiCard[], unknown: string): Chunk[] {
  const space = 10;
  const width = (CONTENT_WIDTH - 2 * space) / 3;
  const inner = width - 16;
  const list: Tag = { type: 'L' };
  const card = (kpi: KpiCard, x: number) => {
    const shapes: Shape[] = [];
    const { label: name, body: tag } = listItem(list);
    const label = wrapText(kpi.label, inner, 7.5);
    shapes.push(...block(label, x + 8, 11, 7.5, 9, { colour: THEME.grey, tag: name }));
    let y = 4 + label.length * 9;
    const value = kpi.value ?? unknown;
    const unit = kpi.value === null ? '' : kpi.unit ?? '';
    const unitWidth = unit ? textWidth(unit, 9) + 3 : 0;
    const size = [15, 13, 11].find((candidate) => textWidth(value, candidate, true) + unitWidth <= inner);
    if (size !== undefined) {
      shapes.push(text(x + 8, y + 15, value, size, { bold: true, tag }));
      if (unit) shapes.push(text(x + 8 + textWidth(value, size, true) + 3, y + 15, unit, 9, { colour: THEME.grey, tag }));
      y += 18;
    } else {
      const lines = wrapText(unit ? `${value} ${unit}` : value, inner, 10, true);
      shapes.push(...block(lines, x + 8, y + 12, 10, 12, { bold: true, tag }));
      y += lines.length * 12 + 4;
    }
    if (kpi.note) {
      const note = wrapText(kpi.note, inner, 7);
      shapes.push(...block(note, x + 8, y + 6.5, 7, 8.5, { colour: THEME.grey, tag }));
      y += note.length * 8.5 + 1;
    }
    if (kpi.state) {
      const state = wrapText(kpi.state.label, inner - 15, 7.5, true);
      shapes.push(...mark(kpi.state.level, x + 9, y + 2), ...block(state, x + 24, y + 9.5, 7.5, 9, { bold: true, tag }));
      y += state.length * 9 + 4;
    }
    return { shapes, height: y + 5 };
  };

  const chunks: Chunk[] = [];
  for (let at = 0; at < cards.length; at += 3) {
    const row = cards.slice(at, at + 3).map((kpi, i) => ({ x: MARGIN + i * (width + space), kpi }));
    const drawn = row.map(({ kpi, x }) => card(kpi, x));
    const height = Math.max(...drawn.map((entry) => entry.height));
    chunks.push({
      height,
      gap: at === 0 ? 6 : space,
      shapes: drawn.flatMap((entry, i) => [rect(row[i]!.x, 0, width, height, THEME.background, THEME.rule, 0.6), ...entry.shapes]),
    });
  }
  return chunks;
}

const PRIORITY_MARK = {
  high: 'act', medium: 'watch', low: 'low', info: 'info',
} as const;
const PRIORITY_LABEL = {
  high: 'priorityHigh', medium: 'priorityMedium', low: 'priorityLow', info: 'priorityInfo',
} as const;

/** The first `max` lines of a text; what is left out is told by an ellipsis. */
function clamped(value: string, width: number, size: number, max: number): string[] {
  const lines = wrapText(value, width, size);
  if (lines.length <= max) return lines;
  if (max <= 0) return [];
  // cut between two words: half a word reads as another one, or as nothing
  let last = lines[max - 1]!;
  while (textWidth(`${last}…`, size) > width && last.includes(' ')) last = last.slice(0, last.lastIndexOf(' '));
  return [...lines.slice(0, max - 1), fitText(`${last.replace(/[\s,;:.·(—–-]+$/, '')}…`, width, size)];
}

/** A finding in a few lines: what it is, what was seen, what to check. Never split. */
function compactItemChunk(item: Item, model: ReportModel, tight: number, list: Tag): Chunk {
  const { labels } = model;
  const { body } = listItem(list);
  const tag: Tag = { type: 'P', parent: body };
  const x = MARGIN + 15;
  const width = CONTENT_WIDTH - 15;
  const named = (label: string, value: string | undefined) => (value ? `${label}${labels.colon}${value}` : null);
  const status = [item.priority ? labels[PRIORITY_LABEL[item.priority]] : null, item.state].filter(Boolean).join(' · ');
  const statusWidth = status ? textWidth(status, 7.5) : 0;
  const beside = status !== '' && textWidth(item.title, 9, true) + statusWidth + 10 <= width;
  const shapes: Shape[] = [
    ...mark(PRIORITY_MARK[item.priority ?? 'low'], MARGIN + 1, 0.5),
    text(x, 9, fitText(item.title, width, 9, true), 9, { bold: true, tag }),
  ];
  let y = 11;
  if (beside) shapes.push(text(MARGIN + CONTENT_WIDTH, 9, status, 7.5, { colour: THEME.grey, anchor: 'end', tag: { type: 'P', parent: body } }));
  else if (status) {
    shapes.push(text(x, y + 7.5, fitText(status, width, 7.5), 7.5, { colour: THEME.grey, tag: { type: 'P', parent: body } }));
    y += 9;
  }
  const add = (value: string, max: number, colour: string) => {
    if (!value) return;
    const lines = clamped(value, width, 8, max);
    shapes.push(...block(lines, x, y + 8, 8, 9.5, { colour, tag: { type: 'P', parent: body } }));
    y += lines.length * 9.5;
  };
  const [seen, check, hypothesis] = TIGHT[tight]!;
  add([item.fact, item.date, item.duration, named(labels.value, item.value), item.reference]
    .filter(Boolean).join(' · '), seen, THEME.grey);
  add(named(labels.check, item.check) ?? '', check, THEME.navy);
  add(named(labels.hypothesis, item.hypothesis) ?? '', hypothesis, THEME.grey);
  return { height: y + 1, shapes, gap: 4 };
}

function itemChunks(item: Item, model: ReportModel, list: Tag): Chunk[] {
  const { labels } = model;
  const { body } = listItem(list);
  const name: Tag = { type: 'P', parent: body };
  const urgency: Tag = { type: 'P', parent: body };
  const fields: Tag = { type: 'L', parent: body };
  const x = MARGIN + 17;
  const width = CONTENT_WIDTH - 17;
  const chunks: Chunk[] = [];
  const title = wrapText(item.title, width, 10, true);
  title.forEach((line, i) => chunks.push({
    height: 13,
    shapes: [...(i === 0 ? mark({
      high: 'act', medium: 'watch', low: 'low', info: 'info',
    }[item.priority ?? 'low'] as StateLevel | 'low' | 'info', MARGIN + 1, 1.5) : []), text(x, 10, line, 10, { bold: true, tag: name })],
  }));
  if (item.priority) {
    for (const line of wrapText(labels[PRIORITY_LABEL[item.priority]], width, 8, true)) {
      chunks.push({ height: 11, shapes: [text(x, 8.5, line, 8, { bold: true, colour: THEME.grey, tag: urgency })] });
    }
  }
  const present = ITEM_FIELDS.filter((field) => item[field] !== undefined && item[field] !== '');
  const labelWidth = Math.min(120, Math.max(0, ...present.map((field) => textWidth(labels[field], 8.5, true))) + 10);
  for (const field of present) {
    const line = listItem(fields);
    const label = wrapText(labels[field], labelWidth - 6, 8.5, true);
    const value = wrapText(item[field]!, width - labelWidth, 9);
    for (let i = 0; i < Math.max(label.length, value.length); i += 1) {
      const shapes: Shape[] = [];
      if (label[i] !== undefined) shapes.push(text(x, 9, label[i]!, 8.5, { bold: true, colour: THEME.grey, tag: line.label }));
      if (value[i] !== undefined) shapes.push(text(x + labelWidth, 9, value[i]!, 9, { tag: line.body }));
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

/**
 * The width of each column, in points: as asked, unless a word of the column would then be
 * split, which longer words of some languages do; the other columns give the room.
 */
export function columnWidths(table: Extract<Block, { kind: 'table' }>): number[] {
  const longest = (value: string, bold: boolean) => Math.max(0, ...wrapText(value, Number.POSITIVE_INFINITY, 8, bold)
    .flatMap((line) => line.split(' ')).map((word) => textWidth(word, 8, bold)));
  const least = table.columns.map((column, i) => 8.5 + Math.max(
    longest(column.label, true),
    ...table.rows.map((row) => longest(row[i] ?? '', false)),
  ));
  const fixed = new Set<number>();
  for (;;) {
    const room = CONTENT_WIDTH - [...fixed].reduce((sum, i) => sum + least[i]!, 0);
    const total = table.columns.reduce((sum, column, i) => sum + (fixed.has(i) ? 0 : column.width), 0);
    const widths = table.columns.map((column, i) => (fixed.has(i) ? least[i]! : (room * column.width) / total));
    const short = widths.findIndex((width, i) => !fixed.has(i) && width < least[i]!);
    // words that cannot all be whole keep the widths asked for
    if (short < 0) return room >= 0 ? widths : table.columns.map((column) => (CONTENT_WIDTH * column.width) / total);
    fixed.add(short);
    if (fixed.size === table.columns.length) {
      const all = table.columns.reduce((sum, column) => sum + column.width, 0);
      return table.columns.map((column) => (CONTENT_WIDTH * column.width) / all);
    }
  }
}

function tableChunks(table: Extract<Block, { kind: 'table' }>, model: ReportModel, maxHeight: number): Chunk[] {
  const tree: Tag = { type: 'Table' };
  const headRow: Tag = { type: 'TR', parent: tree };
  const widths = columnWidths(table);
  let left = MARGIN;
  const columns = table.columns.map((column, i) => {
    const width = widths[i]!;
    const placed = { ...column, x: left, w: width };
    left += width;
    return placed;
  });
  const cell = (column: typeof columns[number], lines: readonly string[], y: number, options: Parameters<typeof text>[4] = {}): Shape[] => {
    const anchors = { left: 'start', right: 'end', center: 'middle' } as const;
    const anchor = anchors[column.align ?? 'left'];
    const at = { start: column.x + 4, end: column.x + column.w - 4, middle: column.x + column.w / 2 }[anchor];
    return block(lines, at, y, 8, 9, { ...options, anchor });
  };
  const heads = columns.map((column) => wrapText(column.label, column.w - 8, 8, true));
  const headHeight = Math.max(1, ...heads.map((lines) => lines.length)) * 9.5 + 5;
  const headShapes: Shape[] = [
    rect(MARGIN, 0, CONTENT_WIDTH, headHeight, THEME.navy),
    ...columns.flatMap((column, i) => cell(column, heads[i]!, 10, { bold: true, colour: THEME.white, tag: { type: 'TH', parent: headRow } })),
  ];
  const header: Chunk = { height: headHeight, shapes: headShapes };
  const continued: Chunk = {
    height: headHeight + 11,
    shapes: [text(MARGIN, 8, model.labels.continued, 7.5, { colour: THEME.grey }), ...offsetShapes(untagged(headShapes), 0, 11)],
  };

  const chunks: Chunk[] = [{ ...header, gap: 6, keepWithNext: table.rows.length > 0 }];
  // A row taller than a page goes on in a row of its own.
  const perChunk = Math.floor((maxHeight - continued.height - 5) / 9);
  table.rows.forEach((row, index) => {
    const cells = columns.map((column, i) => wrapText(row[i] ?? model.labels.unknown, column.w - 8, 8));
    const line: Tag = { type: 'TR', parent: tree };
    const tags = columns.map((): Tag => ({ type: 'TD', parent: line }));
    const count = Math.max(1, ...cells.map((lines) => lines.length));
    for (let from = 0; from < count; from += perChunk) {
      const height = Math.min(perChunk, count - from) * 9 + 3;
      chunks.push({
        height,
        repeat: index > 0 || from > 0 ? continued : undefined,
        shapes: [
          ...(index % 2 === 1 ? [rect(MARGIN, 0, CONTENT_WIDTH, height, THEME.background)] : []),
          ...columns.flatMap((column, i) => cell(column, cells[i]!.slice(from, from + perChunk), 8.5, { tag: tags[i] })),
          rule(MARGIN, height, MARGIN + CONTENT_WIDTH),
        ],
      });
    }
  });
  if (chunks.reduce((sum, chunk) => sum + chunk.height, 0) <= SHORT_TABLE) {
    return chunks.map((chunk, i) => ({ ...chunk, keepWithNext: i < chunks.length - 1 }));
  }
  return chunks;
}

function checklistChunks(lines: readonly string[], model: ReportModel): Chunk[] {
  const { labels } = model;
  const tree: Tag = { type: 'Table' };
  const headRow: Tag = { type: 'TR', parent: tree };
  const box = 64;
  const textSpace = CONTENT_WIDTH - 3 * box;
  const centre = (i: number) => MARGIN + textSpace + box * i + box / 2;
  const heads = [labels.conform, labels.toFix, labels.notChecked].map((label) => wrapText(label, box - 6, 8, true));
  const point = wrapText(labels.checkPoint, textSpace - 8, 8, true);
  const headHeight = Math.max(point.length, ...heads.map((head) => head.length)) * 10 + 7;
  const headShapes: Shape[] = [
    rect(MARGIN, 0, CONTENT_WIDTH, headHeight, THEME.background),
    ...block(point, MARGIN + 4, 11, 8, 10, { bold: true, tag: { type: 'TH', parent: headRow } }),
    ...heads.flatMap((head, i) => block(head, centre(i), 11, 8, 10, { bold: true, anchor: 'middle', tag: { type: 'TH', parent: headRow } })),
    rule(MARGIN, headHeight, MARGIN + CONTENT_WIDTH, THEME.navy, 0.9),
  ];
  const continued: Chunk = {
    height: headHeight + 11,
    shapes: [text(MARGIN, 8, labels.continued, 7.5, { colour: THEME.grey }), ...offsetShapes(untagged(headShapes), 0, 11)],
  };
  const rows = lines.map((line, index): Chunk => {
    const wrapped = wrapText(line, textSpace - 8, 8.5);
    const row: Tag = { type: 'TR', parent: tree };
    const height = Math.max(15, wrapped.length * 10.5 + 4);
    return {
      height,
      repeat: index > 0 ? continued : undefined,
      shapes: [
        ...block(wrapped, MARGIN + 4, 10.5, 8.5, 10.5, { tag: { type: 'TD', parent: row } }),
        ...[labels.conform, labels.toFix, labels.notChecked].flatMap((alt, i) => tagged(
          [rect(centre(i) - 5, height / 2 - 5, 10, 10, undefined, THEME.navy, 0.9)],
          { type: 'TD', parent: row, alt },
        )),
        rule(MARGIN, height, MARGIN + CONTENT_WIDTH),
      ],
    };
  });
  return [{
    height: headHeight, shapes: headShapes, gap: 8, keepWithNext: rows.length > 0,
  }, ...rows];
}

/**
 * The short list of the summary: a box before each line, and beside it the ruled space
 * to write in; without that space, the lines go two to a row. One piece.
 */
function compactChecklist(entry: Extract<Block, { kind: 'checklist' }>, lines: number): Chunk {
  const { notes } = entry;
  const list: Tag = { type: 'L' };
  const listWidth = notes ? CONTENT_WIDTH * 0.63 : CONTENT_WIDTH;
  const columnCount = notes ? 1 : 2;
  const columnWidth = (listWidth - (columnCount - 1) * COLUMN_SPACE) / columnCount;
  const notesX = MARGIN + listWidth + COLUMN_SPACE;
  const shapes: Shape[] = [];
  let top = 0;
  if (entry.title) {
    shapes.push(text(MARGIN, 10.5, entry.title, 10.5, { bold: true, colour: THEME.blue, tag: { type: 'H3' } }));
    top = 16;
  }
  if (notes) top = 16;
  let y = top;
  let row = 0;
  entry.lines.forEach((line, i) => {
    const column = i % columnCount;
    const x = MARGIN + column * (columnWidth + COLUMN_SPACE);
    const wrapped = wrapText(line, columnWidth - 16, 8);
    shapes.push(rect(x + 0.5, y + 1, 8.5, 8.5, undefined, THEME.navy, 0.9), ...block(wrapped, x + 15, y + 8, 8, 9.5, { tag: listItem(list).body }));
    row = Math.max(row, wrapped.length * 9.5 + 3.5);
    if (column === columnCount - 1 || i === entry.lines.length - 1) {
      y += row;
      row = 0;
    }
  });
  let height = y;
  if (notes) {
    shapes.push(text(notesX, 10.5, notes.title, 10.5, { bold: true, colour: THEME.blue, tag: { type: 'H3' } }));
    // as many lines as the list is tall, and at least those asked for
    const count = Math.max(Math.min(notes.lines, lines), Math.floor((y - top) / RULED));
    height = Math.max(y, top + count * RULED + 1);
    for (let i = 1; i <= count; i += 1) shapes.push(rule(notesX, top + i * RULED, MARGIN + CONTENT_WIDTH));
  }
  return { height, shapes, gap: 9 };
}

function keyValueChunks(entry: Extract<Block, { kind: 'keyValues' }>, unknown: string): Chunk[] {
  const list: Tag = { type: 'L' };
  const half = entry.columns === 2;
  const cellWidth = half ? HALF_WIDTH : CONTENT_WIDTH;
  // one key width, so that the values of a column line up
  const keyWidth = half ? 148 : 150;
  const short = (pair: { key: string; value: string | null }) => half
    && wrapText(pair.key, keyWidth, 8.5, true).length === 1 && wrapText(pair.value ?? unknown, HALF_WIDTH - keyWidth - 10, 8.5).length === 1;
  const rows: { key: string; value: string | null }[][] = [];
  for (const pair of entry.entries) {
    const last = rows[rows.length - 1];
    if (last?.length === 1 && short(last[0]!) && short(pair)) last.push(pair);
    else rows.push([pair]);
  }
  return rows.flatMap((row, index): Chunk[] => {
    const paired = row.length === 2 || short(row[0]!);
    const space = paired ? cellWidth : CONTENT_WIDTH;
    const cells = row.map((pair) => ({
      key: wrapText(pair.key, keyWidth, 8.5, true), tags: listItem(list), value: wrapText(pair.value ?? unknown, space - keyWidth - 10, 8.5),
    }));
    const count = Math.max(...cells.map((cell) => Math.max(cell.key.length, cell.value.length)));
    const lines = Array.from({ length: count }, (_, i): Chunk => {
      const shapes: Shape[] = [];
      cells.forEach((cell, column) => {
        const x = MARGIN + column * (HALF_WIDTH + COLUMN_SPACE);
        if (cell.key[i] !== undefined) shapes.push(text(x + 4, 9, cell.key[i]!, 8.5, { bold: true, colour: THEME.grey, tag: cell.tags.label }));
        if (cell.value[i] !== undefined) shapes.push(text(x + keyWidth + 8, 9, cell.value[i]!, 8.5, { tag: cell.tags.body }));
      });
      if (i === count - 1) shapes.push(rule(MARGIN, 12.5, MARGIN + CONTENT_WIDTH));
      return { height: i === count - 1 ? 13 : 10.5, shapes };
    });
    const kept = lineChunks(lines, count <= 12);
    if (index === 0) kept[0]!.gap = 6;
    return kept;
  });
}

type ChartBlock = Extract<Block, { kind: 'chart' }>;

/** The chart with its plot taller or lower, as the fit of its section asks. */
function fitted(entry: ChartBlock, fit: Fit): ChartBlock['chart'] {
  const { chart } = entry;
  const { height, minHeight } = chart;
  if (height === undefined || minHeight === undefined || fit.shrink === 0) return chart;
  return { ...chart, height: height - fit.shrink * (fit.shrink > 0 ? height - minHeight : height * CHART_GROWTH) };
}

/** What a chart shows, in words: its title, unit and period, and the ends of each series. */
function chartInWords({ chart }: ChartBlock, model: ReportModel): string {
  const { labels, format } = model;
  const written = (value: number) => String(Math.round(value * 100) / 100).replace('.', format.decimal);
  const series = chart.series.map(({ label, points }) => {
    let low = Number.POSITIVE_INFINITY;
    let high = Number.NEGATIVE_INFINITY;
    for (const [, value] of points) {
      if (value !== null) {
        low = Math.min(low, value);
        high = Math.max(high, value);
      }
    }
    return `${label}${labels.colon}${low <= high ? `${written(low)} – ${written(high)}` : labels.noData}`;
  });
  return [`${chart.title}${chart.unit ? ` (${chart.unit})` : ''}`, `${labels.period}${labels.colon}${chart.meta.period}`,
    `${labels.minMax}${labels.colon}${series.join(' ; ')}`].join('. ');
}

type ChartParts = ReturnType<typeof layoutChart>;

/** Captions as paragraphs: their words are read, not their samples. */
const captionTagged = (parts: ChartParts): ChartParts => parts.map((part) => {
  const tag: Tag = { type: 'P' };
  return { ...part, shapes: part.shapes.map((shape) => (shape.type === 'text' ? { ...shape, tag } : shape)) };
});

/** The plot as one figure told in words, then its captions. */
function chartTagged([plot, ...captions]: ChartParts, entry: ChartBlock, model: ReportModel): ChartParts {
  if (!plot) return [];
  return [{ ...plot, shapes: tagged(plot.shapes, { type: 'Figure', alt: chartInWords(entry, model) }) }, ...captionTagged(captions)];
}

/** Slices as one stack of shapes, its left edge at x. */
function stack(parts: ReturnType<typeof layoutChart>, x: number): Chunk {
  let height = 0;
  const shapes = parts.flatMap((part) => {
    const moved = offsetShapes(part.shapes, x, height);
    height += part.height;
    return moved;
  });
  return { height, shapes };
}

/** Two charts in two columns; what both say of their legend and data is printed once below. */
function sideBySide(first: ChartBlock, second: ChartBlock, model: ReportModel, fit: Fit): Chunk {
  const captions = [first, second].map((entry) => {
    const caption: ChartCaption = { legend: new Map(), facts: [] };
    layoutChart(fitted(entry, fit), HALF_WIDTH, model, undefined, caption);
    return caption;
  });
  const [one, other] = captions as [ChartCaption, ChartCaption];
  const common: ChartCaption = {
    legend: new Map([...one.legend].filter(([label]) => other.legend.has(label))),
    facts: one.facts.filter((fact) => other.facts.includes(fact)),
  };
  const without = new Set([...common.legend.keys(), ...common.facts]);
  const a = stack(chartTagged(layoutChart(fitted(first, fit), HALF_WIDTH, model, without), first, model), MARGIN);
  const b = stack(chartTagged(layoutChart(fitted(second, fit), HALF_WIDTH, model, without), second, model), MARGIN + HALF_WIDTH + COLUMN_SPACE);
  const height = Math.max(a.height, b.height);
  const below = stack(captionTagged(captionParts(common, CONTENT_WIDTH)), MARGIN);
  return {
    height: height + below.height, shapes: [...a.shapes, ...b.shapes, ...offsetShapes(below.shapes, 0, height)], gap: 7,
  };
}

function blockChunks(entry: Block, model: ReportModel, maxHeight: number, fit: Fit): Chunk[] {
  const { labels } = model;
  switch (entry.kind) {
    case 'kpis':
      return kpiChunks(entry.cards, labels.unknown);
    case 'heading':
      return [headingChunk(entry.text, 2)];
    case 'paragraph': {
      let size = entry.small ? 7.5 : 9;
      if (entry.compact) size = entry.small ? 7.5 : 8.5;
      const step = size + (entry.compact || entry.small ? 2 : 3);
      const tag: Tag = { type: 'P' };
      const chunks = lineChunks(wrapText(entry.text, CONTENT_WIDTH, size).map((line): Chunk => ({
        height: step, shapes: line === '' ? [] : [text(MARGIN, size, line, size, { colour: entry.small ? THEME.grey : THEME.navy, tag })],
      })), false);
      chunks[0]!.gap = entry.compact ? 4 : 5;
      return chunks;
    }
    case 'items': {
      const list: Tag = { type: 'L' };
      return entry.compact
        ? entry.items.map((item) => compactItemChunk(item, model, fit.tight, list))
        : entry.items.flatMap((item) => itemChunks(item, model, list));
    }
    case 'table':
      return tableChunks(entry, model, maxHeight);
    case 'chart': {
      const parts = chartTagged(layoutChart(fitted(entry, fit), CONTENT_WIDTH, model), entry, model).map((part): Chunk => ({
        height: part.height, shapes: offsetShapes(part.shapes, MARGIN, 0),
      }));
      const height = parts.reduce((sum, part) => sum + part.height, 0);
      // In one piece when a page can hold it; else the plot, then its legend line by line.
      const chunks = parts.map((part, i) => ({ ...part, keepWithNext: i < parts.length - 1 && (height <= maxHeight || i === 0) }));
      chunks[0]!.gap = 7;
      return chunks;
    }
    case 'checklist':
      return entry.compact ? [compactChecklist(entry, fit.lines)] : checklistChunks(entry.lines, model);
    case 'notes': {
      const title = headingChunk(entry.title, 2);
      const lines = Array.from(
        { length: Math.min(entry.lines, fit.lines) },
        (): Chunk => ({ height: RULED, shapes: [rule(MARGIN, RULED - 1, MARGIN + CONTENT_WIDTH)] }),
      );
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
          height: top + 30,
          gap: 10,
          shapes: names.flatMap((lines, i) => {
            const x = MARGIN + i * (width + 20);
            return [...block(lines, x, 9, 8.5, 11, { bold: true, colour: THEME.grey, tag: { type: 'P' } }), rule(x, top + 28, x + width, THEME.navy, 0.9)];
          }),
        });
      }
      return chunks;
    }
    case 'keyValues':
      return keyValueChunks(entry, labels.unknown);
    default:
      return [];
  }
}

type NotesBlock = Extract<Block, { kind: 'notes' }>;

function notesBeside(first: NotesBlock, second: NotesBlock, fit: Fit): Chunk {
  const shapes: Shape[] = [];
  let height = 0;
  [first, second].forEach((entry, column) => {
    const x = MARGIN + column * (HALF_WIDTH + COLUMN_SPACE);
    const count = Math.min(entry.lines, fit.lines);
    shapes.push(text(x, 10.5, fitText(entry.title, HALF_WIDTH, 10.5, true), 10.5, { bold: true, colour: THEME.blue, tag: { type: 'H3' } }));
    for (let i = 1; i <= count; i += 1) shapes.push(rule(x, 14 + i * RULED, x + HALF_WIDTH));
    height = Math.max(height, 15 + count * RULED);
  });
  return { height, shapes, gap: 8 };
}

function sectionChunks(section: ReportSection, model: ReportModel, maxHeight: number, fit: Fit): Chunk[] {
  const { blocks } = section;
  const chunks: Chunk[] = section.title ? [{ ...headingChunk(section.title, 1), keepWithNext: blocks.length > 0 }] : [];
  for (let i = 0; i < blocks.length; i += 1) {
    const entry = blocks[i]!;
    const next = blocks[i + 1];
    if (entry.kind === 'chart' && entry.half && next?.kind === 'chart' && next.half) {
      chunks.push(sideBySide(entry, next, model, fit));
      i += 1;
    } else if (entry.kind === 'notes' && entry.half && next?.kind === 'notes' && next.half) {
      chunks.push(notesBeside(entry, next, fit));
      i += 1;
    } else {
      const made = blockChunks(entry, model, maxHeight, fit);
      // what introduces a table, or the whole section, goes with it
      const last = made.length - 1;
      const introduces = blocks.slice(0, i).every((before) => before.kind === 'paragraph')
        || blocks.slice(i + 1).find((after) => after.kind !== 'paragraph')?.kind === 'table';
      if (entry.kind === 'paragraph' && last >= 0 && next && introduces) {
        made[last] = { ...made[last]!, keepWithNext: true };
      }
      chunks.push(...made);
    }
  }
  if (section.newPage && chunks[0]) chunks[0] = { ...chunks[0], breakBefore: true };
  return chunks;
}

/** The height of chunks poured one after the other; at the top of a page, the first gap goes. */
const heightOf = (chunks: readonly Chunk[], atTop: boolean): number => chunks
  .reduce((sum, chunk, i) => sum + chunk.height + (i === 0 && atTop ? 0 : chunk.gap ?? 0), 0);

/** The section in `room`, as little changed as can be; null when it cannot hold. */
function held(section: ReportSection, model: ReportModel, maxHeight: number, room: number, atTop: boolean): Chunk[] | null {
  const build = (fit: Fit) => sectionChunks(section, model, maxHeight, fit);
  const over = (chunks: readonly Chunk[]) => heightOf(chunks, atTop) - room;
  const charts = section.blocks.flatMap((entry) => (
    entry.kind === 'chart' && entry.chart.height !== undefined && entry.chart.minHeight !== undefined ? [entry.chart] : []));
  const slack = charts.reduce((sum, chart) => sum + chart.height! - chart.minHeight!, 0);
  const growth = charts.reduce((sum, chart) => sum + chart.height! * CHART_GROWTH, 0);

  let chunks = build(AS_WRITTEN);
  let excess = over(chunks);
  if (excess <= 0) {
    if (growth === 0) return chunks;
    const grown = build({ ...AS_WRITTEN, shrink: -Math.min(1, -excess / growth) });
    return over(grown) <= 0 ? grown : chunks;
  }
  for (let tight = 0; tight < TIGHT.length; tight += 1) {
    chunks = build({ ...AS_WRITTEN, tight });
    excess = over(chunks);
    if (excess <= 0) return chunks;
    const shrink = slack > 0 ? Math.min(1, (excess + 0.5) / slack) : 0;
    for (const lines of [Number.POSITIVE_INFINITY, 4, 3, 2]) {
      chunks = build({ shrink, lines, tight });
      if (over(chunks) <= 0) return chunks;
    }
  }
  return null;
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
  const bottom = PAGE_HEIGHT - 22 - footer.length * 9.5 - 8;
  const maxHeight = bottom - CONTENT_TOP - HEADING_RESERVE;

  const title = titleChunk(model);
  const chunks: Chunk[] = [title];
  model.sections.forEach((section, i) => {
    // only where the room is known: under the title, or at the top of a page
    if (!section.onePage || (i > 0 && !section.newPage)) {
      chunks.push(...sectionChunks(section, model, maxHeight, AS_WRITTEN));
      return;
    }
    const atTop = i > 0;
    const room = bottom - CONTENT_TOP - (atTop ? 0 : title.height);
    const tail = model.sections[i + 1]?.tail ? heightOf(sectionChunks(model.sections[i + 1]!, model, maxHeight, AS_WRITTEN), false) : 0;
    const withTail = tail > 0 && tail <= SHORT_TAIL ? held(section, model, maxHeight, room - tail, atTop) : null;
    chunks.push(...withTail ?? held(section, model, maxHeight, room, atTop) ?? sectionChunks(section, model, maxHeight, AS_WRITTEN));
  });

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
