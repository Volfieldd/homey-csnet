/*
 * One chart, laid out once as plain shapes that the PDF draws as they are and that are
 * written as SVG for the HTML. A line is never drawn across a hole, an unknown bar is
 * never a zero, and series differ by dash, marker or pattern, not by colour alone.
 */
import { localeOf, localNumber, percentSign } from './comments.js';
import { splitSegments, thinSegment } from './decimate.js';
import { textWidth, wrapText } from './fonts.js';
import { THEME } from './model.js';
import type {
  ChartSeries, ChartSpec, ReportFormat, ReportLabels,
} from './model.js';
import type { Point, Shape } from './pdf.js';

export interface ChartContext {
  labels: ReportLabels;
  format: ReportFormat;
}

/** A horizontal slice of a chart, its shapes counted from its own top. */
export interface ChartPart {
  height: number;
  shapes: Shape[];
}

export interface Tick {
  at: number;
  label: string;
}

const PLOT_HEIGHT = 150;
/** Narrower than this, a chart names its instants by their dates only. */
const NARROW = 300;
const MISSING = '#8A9AA8';
const GRID = '#DCE4EA';
const BAND_FILL = '#E6EEF4';
const ENVELOPE_FILL = '#D3E1EC';

type Marker = 'circle' | 'square' | 'triangle' | 'diamond';

const LINES: readonly { colour: string; width: number; dash: number[]; marker: Marker }[] = [
  {
    colour: THEME.navy, width: 1.3, dash: [], marker: 'circle',
  },
  {
    colour: THEME.blue, width: 1.3, dash: [5, 3], marker: 'square',
  },
  {
    colour: THEME.grey, width: 1.7, dash: [1.5, 2], marker: 'triangle',
  },
  {
    colour: THEME.navy, width: 1.3, dash: [8, 2, 1.5, 2], marker: 'diamond',
  },
];

/** Drawn in the plot and in the legend from this one style: orange is for thresholds only. */
const THRESHOLD = { colour: THEME.orange, width: 1.4, dash: [7, 3] };

type Pattern = 'solid' | 'diagonal' | 'horizontal' | 'cross' | 'none';

const BARS: readonly { colour: string; pattern: Pattern }[] = [
  { colour: THEME.navy, pattern: 'solid' },
  { colour: THEME.blue, pattern: 'diagonal' },
  { colour: THEME.grey, pattern: 'horizontal' },
  { colour: THEME.orange, pattern: 'cross' },
  { colour: THEME.navy, pattern: 'none' },
];

/** Every point of a shape moved by (dx, dy). */
export function offsetShapes(shapes: readonly Shape[], dx: number, dy: number): Shape[] {
  return shapes.map((shape): Shape => {
    switch (shape.type) {
      case 'path':
        return { ...shape, points: shape.points.map(([x, y]): Point => [x + dx, y + dy]) };
      case 'circle':
        return { ...shape, cx: shape.cx + dx, cy: shape.cy + dy };
      case 'clip':
        return {
          ...shape, x: shape.x + dx, y: shape.y + dy, shapes: offsetShapes(shape.shapes, dx, dy),
        };
      default:
        return { ...shape, x: shape.x + dx, y: shape.y + dy };
    }
  });
}

const segmentLine = (x1: number, y1: number, x2: number, y2: number, stroke: string, width: number, dash?: number[]): Shape => ({
  type: 'path', points: [[x1, y1], [x2, y2]], stroke, width, dash,
});

function hatch(x: number, y: number, w: number, h: number, pattern: 'diagonal' | 'horizontal' | 'cross', colour: string, spacing: number): Shape {
  const lines: Shape[] = [];
  if (pattern === 'horizontal') {
    for (let at = y + h - spacing; at > y; at -= spacing) lines.push(segmentLine(x, at, x + w, at, colour, 0.8));
  } else {
    for (let at = -h; at < w; at += spacing) {
      lines.push(segmentLine(x + at, y + h, x + at + h, y, colour, 0.6));
      if (pattern === 'cross') lines.push(segmentLine(x + at, y, x + at + h, y + h, colour, 0.6));
    }
  }
  return {
    type: 'clip', x, y, w, h, shapes: lines,
  };
}

function markerShape(marker: Marker, cx: number, cy: number, colour: string, scale = 1): Shape {
  const r = 2.4 * scale;
  if (marker === 'circle') {
    return {
      type: 'circle', cx, cy, r, fill: THEME.white, stroke: colour, width: 0.9 * scale,
    };
  }
  const corners: Record<Exclude<Marker, 'circle'>, Point[]> = {
    square: [[-2, -2], [2, -2], [2, 2], [-2, 2]],
    triangle: [[0, -3], [2.8, 2], [-2.8, 2]],
    diamond: [[0, -3.2], [3.2, 0], [0, 3.2], [-3.2, 0]],
  };
  return {
    type: 'path',
    points: corners[marker].map(([x, y]): Point => [cx + x * scale, cy + y * scale]),
    close: true,
    fill: marker === 'square' ? colour : THEME.white,
    stroke: colour,
    width: 0.9 * scale,
  };
}

/* Axes. */

export function niceStep(rough: number): number {
  const power = 10 ** Math.floor(Math.log10(rough));
  const factor = rough / power;
  return ([1, 2, 2.5, 5].find((step) => factor <= step + 1e-9) ?? 10) * power;
}

interface Scale {
  min: number;
  max: number;
  ticks: Tick[];
}

function linearScale(low: number, high: number, fixed: { min?: number; max?: number }, decimal: string, count = 5): Scale {
  let min = fixed.min ?? low;
  let max = fixed.max ?? high;
  if (!(max > min)) {
    const pad = Math.abs(min) > 0 ? Math.abs(min) * 0.1 : 1;
    if (fixed.min === undefined) min -= pad;
    if (fixed.max === undefined || !(max > min)) max = min + 2 * pad;
  }
  const step = niceStep((max - min) / count);
  if (fixed.min === undefined) min = Math.floor(min / step + 1e-9) * step;
  if (fixed.max === undefined) max = Math.ceil(max / step - 1e-9) * step;
  let decimals = 0;
  while (decimals < 6 && Math.abs(Math.round(step * 10 ** decimals) - step * 10 ** decimals) > 1e-6) decimals += 1;
  const ticks: Tick[] = [];
  for (let i = Math.ceil(min / step - 1e-9); i * step <= max + step * 1e-6; i += 1) {
    ticks.push({ at: i * step, label: (i * step).toFixed(decimals).replace('.', decimal) });
  }
  return { min, max, ticks };
}

/** Lowest and highest, or 0 and 1 without any value. */
const extent = (values: readonly number[]): [number, number] => (values.length === 0
  ? [0, 1]
  : [values.reduce((a, b) => Math.min(a, b)), values.reduce((a, b) => Math.max(a, b))]);

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const TIME_STEPS: readonly ['hour' | 'day' | 'month', number, number][] = [
  ['hour', 1, HOUR], ['hour', 2, 2 * HOUR], ['hour', 3, 3 * HOUR], ['hour', 6, 6 * HOUR], ['hour', 12, 12 * HOUR],
  ['day', 1, DAY], ['day', 2, 2 * DAY], ['day', 7, 7 * DAY], ['day', 14, 14 * DAY],
  ['month', 1, 30.5 * DAY], ['month', 2, 61 * DAY], ['month', 3, 92 * DAY], ['month', 6, 183 * DAY], ['month', 12, 366 * DAY],
];

/** Ticks of a time axis, on round hours, days or months of the reader's time zone. */
export function timeTicks(from: number, to: number, maxTicks: number, timeZone: string, language = 'en'): Tick[] {
  const options: Intl.DateTimeFormatOptions = {
    hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric',
  };
  let formatter: Intl.DateTimeFormat;
  try {
    formatter = new Intl.DateTimeFormat('en-US', { ...options, timeZone });
  } catch {
    formatter = new Intl.DateTimeFormat('en-US', { ...options, timeZone: 'UTC' });
  }
  const local = (time: number) => {
    const parts = Object.fromEntries(formatter.formatToParts(time).map((part) => [part.type, Number(part.value)]));
    return parts as Record<'year' | 'month' | 'day' | 'hour' | 'minute', number>;
  };
  const offset = (time: number) => {
    const p = local(time);
    return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute) - Math.floor(time / 60_000) * 60_000;
  };
  const instant = (wall: number) => wall - offset(wall - offset(wall));
  const two = (value: number) => String(value).padStart(2, '0');
  // the wall time read as UTC, to be written as the language writes a day or a month
  const days = new Intl.DateTimeFormat(localeOf(language), { day: '2-digit', month: '2-digit', timeZone: 'UTC' });
  const months = new Intl.DateTimeFormat(localeOf(language), { month: '2-digit', year: 'numeric', timeZone: 'UTC' });

  const [unit, n] = TIME_STEPS.find(([, , ms]) => (to - from) / ms <= Math.max(2, maxTicks)) ?? TIME_STEPS[TIME_STEPS.length - 1]!;
  const start = local(from);
  const ticks: Tick[] = [];
  let last = Number.NEGATIVE_INFINITY;
  for (let i = 0; i < 2000; i += 1) {
    let wall: number;
    if (unit === 'hour') wall = Date.UTC(start.year, start.month - 1, start.day, Math.floor(start.hour / n) * n + i * n);
    else if (unit === 'day') wall = Date.UTC(start.year, start.month - 1, start.day + i * n);
    else wall = Date.UTC(start.year, Math.floor((start.month - 1) / n) * n + i * n, 1);
    const at = instant(wall);
    if (at > to) break;
    if (at < from || at <= last) continue;
    last = at;
    const p = local(at);
    const civil = Date.UTC(p.year, p.month - 1, p.day);
    let label = days.format(civil);
    if (unit === 'month') label = months.format(civil);
    else if (unit === 'hour' && p.hour !== 0) label = `${two(p.hour)}:${two(p.minute)}`;
    ticks.push({ at, label });
  }
  return ticks;
}

/* Layout. */

interface LegendEntry {
  label: string;
  /** Drawn in a box 20 wide and 8 high whose top left corner is (x, y). */
  swatch(x: number, y: number): Shape[];
}

function legendParts(entries: readonly LegendEntry[], width: number): ChartPart[] {
  const parts: ChartPart[] = [];
  let shapes: Shape[] = [];
  let x = 0;
  let lines = 1;
  const flush = () => {
    if (shapes.length > 0) parts.push({ height: lines * 9 + 1.5, shapes });
    shapes = [];
    x = 0;
    lines = 1;
  };
  for (const entry of entries) {
    const text = wrapText(entry.label, width - 24, 8);
    const needed = 24 + Math.max(...text.map((line) => textWidth(line, 8)));
    if (x > 0 && (x + needed > width || text.length > 1)) flush();
    shapes.push(...entry.swatch(x, 1));
    for (const [i, line] of text.entries()) {
      shapes.push({
        type: 'text', x: x + 24, y: 8 + i * 9, text: line, size: 8, colour: THEME.navy,
      });
    }
    lines = text.length;
    x += needed + 14;
    if (text.length > 1) flush();
  }
  flush();
  return parts;
}

function barShapes(style: { colour: string; pattern: Pattern }, x: number, y: number, w: number, h: number): Shape[] {
  const frame: Shape = {
    type: 'rect', x, y, w, h, stroke: style.colour, width: 0.9,
  };
  if (style.pattern === 'solid') {
    return [{
      type: 'rect', x, y, w, h, fill: style.colour,
    }];
  }
  if (style.pattern === 'none') return [frame];
  return [hatch(x, y, w, h, style.pattern, style.colour, 3.5), frame];
}

function textParts(text: string, width: number, size: number, colour: string): ChartPart[] {
  return wrapText(text, width, size).map((line) => ({
    height: size + 1.5,
    shapes: [{
      type: 'text', x: 0, y: size, text: line, size, colour,
    }],
  }));
}

const finite = (value: number | null): value is number => value !== null && Number.isFinite(value);

function seriesValues(series: ChartSeries): number[] {
  return [
    ...series.points.map((point) => point[1]),
    ...(series.envelope ?? []).flatMap((point) => [point[1], point[2]]),
  ].filter(finite);
}

/** Each value held until the next point. */
const asSteps = (points: readonly Point[]): Point[] => points.flatMap(([x, y], i): Point[] => (
  i === 0 ? [[x, y]] : [[x, points[i - 1]![1]], [x, y]]));

/** What two charts side by side may say once below them: legend entries and facts on the data. */
export interface ChartCaption {
  legend: Map<string, LegendEntry>;
  facts: string[];
}

/** The lines of a caption over `width`. */
export function captionParts(caption: ChartCaption, width: number): ChartPart[] {
  return [
    ...legendParts([...caption.legend.values()], width),
    ...(caption.facts.length > 0 ? textParts(caption.facts.join('  ·  '), width, 7, THEME.grey) : []),
  ];
}

/**
 * The chart in slices: the plot first, then the legend, the facts on the data and the note.
 * The legend labels and facts named in `without` are left to the caller to print; `caption`
 * receives all of them.
 */
export function layoutChart(
  spec: ChartSpec,
  width: number,
  context: ChartContext,
  without: ReadonlySet<string> = new Set(),
  caption?: ChartCaption,
): ChartPart[] {
  const { labels, format } = context;
  const { x: axis } = spec;
  const plotHeight = spec.height ?? PLOT_HEIGHT;
  const narrow = width < NARROW;
  const shapes: Shape[] = [];
  // one entry a label
  const legend = new Map<string, LegendEntry>();
  const addLegend = (entry: LegendEntry) => legend.set(entry.label, entry);
  let top = 0;
  for (const line of wrapText(spec.title, width, 10, true)) {
    shapes.push({
      type: 'text', x: 0, y: top + 10, text: line, size: 10, bold: true, colour: THEME.navy,
    });
    top += 12;
  }
  // One row above the plot for the units of both axes and the flags of the instants.
  const unitLine = top + 9;
  if (spec.unit) {
    shapes.push({
      type: 'text', x: 0, y: unitLine, text: spec.unit, size: 7.5, colour: THEME.grey,
    });
  }
  if (spec.y2) {
    shapes.push({
      type: 'text', x: width, y: unitLine, text: spec.y2.unit, size: 7.5, colour: THEME.grey, anchor: 'end',
    });
  }
  const markers = [...(spec.markers ?? [])].sort((a, b) => a.at - b.at);
  top += 13;

  const thresholds = spec.thresholds ?? [];
  const bands = spec.bands ?? [];
  const onRight = (series: ChartSeries) => spec.y2 !== undefined && series.axis === 'right';
  const leftSeries = spec.series.filter((series) => !onRight(series));
  const rightSeries = spec.series.filter(onRight);
  const hasData = spec.series.some((series) => seriesValues(series).length > 0);
  const hasBars = spec.series.some((series) => series.style === 'bars');
  const values = [
    ...leftSeries.flatMap(seriesValues),
    ...thresholds.map((threshold) => threshold.value),
    ...bands.flatMap((band) => [band.from, band.to]),
    ...(hasBars ? [0] : []),
  ].filter(Number.isFinite);
  let [lowest, highest] = extent(values);
  // A threshold that would sit on the frame gets a little room.
  const room = (highest - lowest) * 0.05;
  if (!hasBars && thresholds.some((threshold) => threshold.value === lowest)) lowest -= room;
  if (thresholds.some((threshold) => threshold.value === highest)) highest += room;
  const yScale = linearScale(lowest, highest, spec.y ?? {}, format.decimal);
  const yTicks = hasData ? yScale.ticks : [];
  const rightScale = spec.y2 ? linearScale(...extent(rightSeries.flatMap(seriesValues)), spec.y2, format.decimal, 4) : null;
  const rightTicks = hasData && rightScale ? rightScale.ticks : [];
  const left = Math.max(24, ...yTicks.map((tick) => textWidth(tick.label, 8) + 6));
  const right = width - (rightScale ? Math.max(24, ...rightTicks.map((tick) => textWidth(tick.label, 8) + 6)) : 8);
  const plotW = right - left;
  const bottom = top + plotHeight;
  const scaled = (scale: Scale) => (value: number) => bottom - ((value - scale.min) / (scale.max - scale.min)) * plotHeight;
  const py = scaled(yScale);
  const pyRight = rightScale ? scaled(rightScale) : py;
  const yOf = (series: ChartSeries) => (onRight(series) ? pyRight : py);

  /* The horizontal axis. */
  let px: (value: number) => number;
  let xTicks: Tick[] = [];
  let domain: [number, number];
  let slot = 0;
  if (axis.kind === 'category') {
    const count = Math.max(1, axis.categories.length);
    slot = plotW / count;
    domain = [-0.5, count - 0.5];
    px = (value) => left + (value + 0.5) * slot;
    xTicks = axis.categories.map((label, at) => ({ at, label }));
  } else {
    let from: number;
    let to: number;
    if (axis.kind === 'time') {
      ({ from, to } = axis);
      if (!(to > from)) to = from + 1;
      xTicks = timeTicks(from, to, Math.floor(plotW / 48), format.timeZone, format.language);
    } else {
      const xs = spec.series.flatMap((series) => series.points.map((point) => point[0])).filter(Number.isFinite);
      const scale = linearScale(...extent(xs), { min: axis.from, max: axis.to }, format.decimal, narrow ? 5 : 8);
      from = scale.min;
      to = scale.max;
      xTicks = scale.ticks;
    }
    domain = [from, to];
    px = (value) => left + ((value - from) / (to - from)) * plotW;
  }

  const inX = (value: number) => Math.min(right, Math.max(left, px(value)));
  const gaps = (spec.gaps ?? []).filter((gap) => gap.to > domain[0] && gap.from < domain[1]);

  /* Behind the data: bands, missing data, grid. */
  for (const band of bands) {
    const y1 = py(Math.min(yScale.max, Math.max(band.from, band.to)));
    const y2 = py(Math.max(yScale.min, Math.min(band.from, band.to)));
    if (y2 <= y1) continue;
    shapes.push({
      type: 'rect', x: left, y: y1, w: plotW, h: y2 - y1, fill: BAND_FILL,
    });
    // solid edges: a dashed line in the plot is a threshold
    for (const at of [y1, y2]) shapes.push(segmentLine(left, at, right, at, THEME.rule, 0.6));
  }
  for (const gap of gaps) {
    const x1 = inX(gap.from);
    const w = Math.max(0.8, inX(gap.to) - x1);
    shapes.push(hatch(x1, top, w, plotHeight, 'diagonal', MISSING, 5));
    shapes.push({
      type: 'rect', x: x1, y: top, w, h: plotHeight, stroke: MISSING, width: 0.6, dash: [1.5, 1.5],
    });
  }
  for (const tick of yTicks) {
    shapes.push(segmentLine(left, py(tick.at), right, py(tick.at), GRID, 0.5));
    shapes.push({
      type: 'text', x: left - 4, y: py(tick.at) + 2.8, text: tick.label, size: 8, colour: THEME.grey, anchor: 'end',
    });
  }
  for (const tick of rightTicks) {
    shapes.push(segmentLine(right, pyRight(tick.at), right + 3, pyRight(tick.at), THEME.grey, 0.7));
    shapes.push({
      type: 'text', x: right + 5, y: pyRight(tick.at) + 2.8, text: tick.label, size: 8, colour: THEME.grey,
    });
  }

  /* The data. */
  const plot: Shape[] = [];
  const drawnLines = spec.series.filter((series) => (series.style ?? 'line') === 'line' && series.points.some((point) => finite(point[1])));
  const barSeries = spec.series.filter((series) => series.style === 'bars');
  const thresholdValues = thresholds.map((threshold) => threshold.value);
  const markTimes = markers.map((marker) => marker.at);
  // Two buckets of four readings at most for each point of width.
  const bucket = (domain[1] - domain[0]) / (plotW * 2);

  let enveloped = 0;
  spec.series.forEach((series) => {
    if (!series.envelope) return;
    const at = yOf(series);
    const fill = enveloped === 0 ? ENVELOPE_FILL : undefined;
    enveloped += 1;
    const holes = spec.gaps ?? [];
    const low = splitSegments(series.envelope.map((p) => [p[0], p[2] === null ? null : p[1]] as const), series.maxGap, holes);
    const high = splitSegments(series.envelope.map((p) => [p[0], p[1] === null ? null : p[2]] as const), series.maxGap, holes);
    low.forEach((segment, i) => {
      let upper = thinSegment(high[i]!, domain[0], bucket).map(([x, y]): Point => [px(x), at(y)]);
      let lower = thinSegment(segment, domain[0], bucket).map(([x, y]): Point => [px(x), at(y)]);
      if (segment.length === 1) {
        plot.push(segmentLine(px(segment[0]![0]), at(segment[0]![1]), px(segment[0]![0]), at(high[i]![0]![1]), THEME.grey, 1.5));
        return;
      }
      if (series.step) {
        upper = asSteps(upper);
        lower = asSteps(lower);
      }
      plot.push({
        type: 'path',
        points: [...upper, ...lower.reverse()],
        close: true,
        fill,
        stroke: THEME.grey,
        width: 0.4,
        dash: [1, 1.5],
      });
    });
  });

  const drawnThresholds = thresholds.filter((threshold) => threshold.value >= yScale.min && threshold.value <= yScale.max);
  for (const threshold of drawnThresholds) {
    plot.push(segmentLine(left, py(threshold.value), right, py(threshold.value), THRESHOLD.colour, THRESHOLD.width, THRESHOLD.dash));
  }

  barSeries.forEach((series, index) => {
    const style = BARS[index % BARS.length]!;
    const xs = series.points.map((point) => point[0]).sort((a, b) => a - b);
    const spacing = xs.slice(1).reduce((least, x, i) => Math.min(least, px(x) - px(xs[i]!) || least), 12);
    const group = axis.kind === 'category' ? slot * 0.75 : spacing * 0.8;
    const w = group / barSeries.length;
    const base = py(Math.min(yScale.max, Math.max(yScale.min, 0)));
    for (const [x, y] of series.points) {
      if (x < domain[0] || x > domain[1]) continue;
      const bx = px(x) - group / 2 + index * w;
      if (!finite(y)) {
        // Unknown, which is not zero.
        plot.push({
          type: 'text', x: bx + w / 2, y: base - 3, text: '?', size: 8, colour: THEME.grey, anchor: 'middle',
        });
        continue;
      }
      const end = py(Math.min(yScale.max, Math.max(yScale.min, y)));
      // A zero still shows, as a thin mark on its baseline.
      const h = Math.abs(base - end);
      plot.push(...barShapes(style, bx, h < 0.8 ? base - 0.8 : Math.min(base, end), Math.max(0.5, w - 1), Math.max(0.8, h)));
    }
    addLegend({ label: series.label, swatch: (x, y) => barShapes(style, x, y, 14, 8) });
  });

  let lineIndex = 0;
  let pointIndex = 0;
  for (const series of spec.series) {
    if (series.style === 'bars') continue;
    if (series.style === 'points') {
      const style = LINES[(drawnLines.length + pointIndex) % LINES.length]!;
      pointIndex += 1;
      const seen = new Set<string>();
      for (const [x, y] of series.points) {
        if (!finite(y) || x < domain[0] || x > domain[1]) continue;
        // One mark per point and a half of paper.
        const cell = `${Math.round(px(x) / 1.5)}:${Math.round(py(y) / 1.5)}`;
        if (seen.has(cell)) continue;
        seen.add(cell);
        plot.push(markerShape(style.marker, px(x), py(y), style.colour, narrow ? 0.65 : 1));
      }
      addLegend({ label: series.label, swatch: (x, y) => [markerShape(style.marker, x + 10, y + 4, style.colour)] });
      continue;
    }
    if (!drawnLines.includes(series)) continue;
    const at = yOf(series);
    const style = LINES[lineIndex % LINES.length]!;
    // Lines that share a plot also carry marks, shifted so that they do not sit on each other.
    const marked = drawnLines.length > 1;
    let nextMark = left + 12 + lineIndex * 19;
    lineIndex += 1;
    const segments = splitSegments(series.points, series.maxGap, spec.gaps ?? []);
    for (const segment of segments) {
      const kept = thinSegment(segment, domain[0], bucket, { thresholds: onRight(series) ? [] : thresholdValues, marks: markTimes });
      const points = kept.map(([x, y]): Point => [px(x), at(y)]);
      if (points.length === 1) {
        plot.push({
          type: 'circle', cx: points[0]![0], cy: points[0]![1], r: 1.4, fill: style.colour,
        });
        continue;
      }
      plot.push({
        type: 'path', points: series.step ? asSteps(points) : points, stroke: style.colour, width: style.width, dash: style.dash,
      });
      if (!marked) continue;
      for (const [x, y] of points) {
        if (x < nextMark) continue;
        plot.push(markerShape(style.marker, x, y, style.colour));
        nextMark = x + 60;
      }
    }
    addLegend({
      label: series.label,
      swatch: (x, y) => [
        segmentLine(x, y + 4, x + 20, y + 4, style.colour, style.width, style.dash),
        ...(marked ? [markerShape(style.marker, x + 10, y + 4, style.colour)] : []),
      ],
    });
  }
  shapes.push({
    type: 'clip', x: left - 3, y: top - 3, w: plotW + 6, h: plotHeight + 6, shapes: plot,
  });

  // Thresholds and bands are named once, in the legend: nothing written over the data.
  if (drawnThresholds.length > 0) {
    addLegend({
      label: drawnThresholds.map((threshold) => threshold.label).join('  ·  '),
      swatch: (x, y) => [segmentLine(x, y + 4, x + 20, y + 4, THRESHOLD.colour, THRESHOLD.width, THRESHOLD.dash)],
    });
  }
  for (const band of bands) {
    addLegend({
      label: band.label,
      swatch: (x, y) => [
        {
          type: 'rect', x, y, w: 20, h: 8, fill: BAND_FILL,
        },
        segmentLine(x, y, x + 20, y, THEME.rule, 0.6),
        segmentLine(x, y + 8, x + 20, y + 8, THEME.rule, 0.6),
      ],
    });
  }
  if (spec.series.some((series) => series.envelope)) {
    addLegend({
      label: labels.minMax,
      swatch: (x, y) => [{
        type: 'rect', x, y, w: 20, h: 8, fill: ENVELOPE_FILL, stroke: THEME.grey, width: 0.4, dash: [1, 1.5],
      }],
    });
  }
  if (gaps.length > 0) {
    addLegend({
      label: labels.missingData,
      swatch: (x, y) => [
        hatch(x, y, 20, 8, 'diagonal', MISSING, 5),
        {
          type: 'rect', x, y, w: 20, h: 8, stroke: MISSING, width: 0.6, dash: [1.5, 1.5],
        },
      ],
    });
  }

  /* Instants: a numbered flag above the plot, named in the legend. */
  let flagEnd = Math.max(left - 1, spec.unit ? textWidth(spec.unit, 7.5) + 2 : 0);
  const numbers = new Map<string, number>();
  const flags = markers.filter((item) => item.at >= domain[0] && item.at <= domain[1]).map((marker) => {
    const name = (narrow ? marker.short : undefined) ?? marker.label;
    // the same instant named twice keeps one number and one entry
    const known = numbers.get(marker.label);
    const number = String(known ?? numbers.size + 1);
    numbers.set(marker.label, Number(number));
    const at = px(marker.at);
    const w = textWidth(number, 7.5, true) + 5;
    const x = Math.max(flagEnd + 1, at - w / 2);
    flagEnd = x + w;
    return {
      marker, name, known, number, at, w, x,
    };
  });
  // flags crowded at the end move left: none passes the plot, into the chart beside
  let limit = right;
  for (let i = flags.length - 1; i >= 0; i -= 1) {
    flags[i]!.x = Math.min(flags[i]!.x, limit - flags[i]!.w);
    limit = flags[i]!.x - 1;
  }
  for (const {
    marker, name, known, number, at, w, x,
  } of flags) {
    const flag = (x: number, y: number): Shape[] => [
      {
        type: 'rect', x, y, w, h: 10, fill: THEME.navy,
      },
      {
        type: 'text', x: x + w / 2, y: y + 7.7, text: number, size: 7.5, bold: true, colour: THEME.white, anchor: 'middle',
      },
    ];
    shapes.push(segmentLine(at, top, at, bottom, THEME.navy, 0.9, [2.5, 2]));
    shapes.push(...flag(x, top - 11.5));
    if (known === undefined) legend.set(`${number} ${marker.label}`, { label: name, swatch: (lx, ly) => flag(lx + 10 - w / 2, ly - 1) });
  }

  shapes.push({
    type: 'rect', x: left, y: top, w: plotW, h: plotHeight, stroke: THEME.grey, width: 0.7,
  });
  if (!hasData) {
    shapes.push({
      type: 'text', x: left + plotW / 2, y: top + plotHeight / 2, text: labels.noData, size: 10, colour: THEME.grey, anchor: 'middle',
    });
  }

  /* Labels of the horizontal axis: wrapped in their slot, or one in k when too narrow. */
  let height = bottom + 4;
  if (axis.kind === 'category') {
    const every = slot >= 34 ? 1 : Math.ceil(34 / slot);
    let most = 1;
    xTicks.forEach((tick, i) => {
      if (i % every !== 0) return;
      const lines = wrapText(tick.label, slot * every - 3, 7.5);
      most = Math.max(most, lines.length);
      lines.forEach((line, row) => shapes.push({
        type: 'text', x: px(tick.at), y: bottom + 10 + row * 9, text: line, size: 7.5, colour: THEME.grey, anchor: 'middle',
      }));
    });
    height += most * 9 + 2;
  } else {
    for (const tick of xTicks) {
      const half = textWidth(tick.label, 8) / 2;
      shapes.push(segmentLine(px(tick.at), bottom, px(tick.at), bottom + 3, THEME.grey, 0.7));
      shapes.push({
        type: 'text', x: Math.min(width - half, Math.max(half, px(tick.at))), y: bottom + 11, text: tick.label, size: 8, colour: THEME.grey, anchor: 'middle',
      });
    }
    height += 10;
    if (axis.kind === 'linear') {
      shapes.push({
        type: 'text', x: left + plotW / 2, y: bottom + 21, text: axis.label, size: 8, colour: THEME.grey, anchor: 'middle',
      });
      height += 10;
    }
  }

  const { meta } = spec;
  const fact = (name: string, value: string) => `${name}${labels.colon}${value}`;
  const facts = [
    fact(labels.source, meta.source),
    fact(labels.period, meta.period),
    fact(labels.resolution, meta.resolution),
    fact(labels.points, localNumber(format.language ?? 'en', meta.points, 0)),
    // Rounded down: a coverage is never overstated.
    fact(labels.coverage, meta.coverage === null ? labels.unknown
      : `${Math.floor(meta.coverage * 100 + 1e-9)}${percentSign(format.language ?? 'en')}${meta.rating ? ` (${meta.rating})` : ''}`),
    fact(labels.exclusions, meta.exclusions.length > 0 ? meta.exclusions.join('; ') : labels.none),
  ];
  if (caption) {
    for (const [label, entry] of legend) caption.legend.set(label, entry);
    caption.facts.push(...facts);
  }
  return [
    { height: height + 4, shapes },
    ...captionParts({
      legend: new Map([...legend].filter(([label]) => !without.has(label))),
      facts: facts.filter((item) => !without.has(item)),
    }, width),
    ...(spec.note ? textParts(spec.note, width, 7.5, THEME.navy) : []),
  ];
}

/* SVG. */

export function escapeHtml(text: string): string {
  const entities: Record<string, string> = {
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', '\'': '&#39;',
  };
  return text.replace(/[&<>"']/g, (char) => entities[char]!);
}

const round = (value: number): number => Math.round(value * 100) / 100;

export function shapesToSvg(shapes: readonly Shape[]): string {
  return shapes.map((shape): string => {
    if (shape.type === 'text') {
      return `<text x="${round(shape.x)}" y="${round(shape.y)}" font-size="${shape.size}" fill="${escapeHtml(shape.colour ?? '#000000')}"`
        + `${shape.bold ? ' font-weight="bold"' : ''}${shape.anchor && shape.anchor !== 'start' ? ` text-anchor="${shape.anchor}"` : ''}>`
        + `${escapeHtml(shape.text)}</text>`;
    }
    if (shape.type === 'clip') {
      // A nested SVG clips without an id, so that charts cannot clash in one page.
      const box = `${round(shape.x)} ${round(shape.y)} ${round(shape.w)} ${round(shape.h)}`;
      return `<svg x="${round(shape.x)}" y="${round(shape.y)}" width="${round(shape.w)}" height="${round(shape.h)}" viewBox="${box}" overflow="hidden">`
        + `${shapesToSvg(shape.shapes)}</svg>`;
    }
    const dash = shape.type !== 'circle' && shape.dash && shape.dash.length > 0 ? ` stroke-dasharray="${shape.dash.join(' ')}"` : '';
    const paint = ` fill="${shape.fill ? escapeHtml(shape.fill) : 'none'}"`
      + `${shape.stroke ? ` stroke="${escapeHtml(shape.stroke)}" stroke-width="${shape.width ?? 1}" stroke-linejoin="round"${dash}` : ''}`;
    if (shape.type === 'rect') {
      return `<rect x="${round(shape.x)}" y="${round(shape.y)}" width="${round(shape.w)}" height="${round(shape.h)}"${paint}/>`;
    }
    if (shape.type === 'circle') return `<circle cx="${round(shape.cx)}" cy="${round(shape.cy)}" r="${shape.r}"${paint}/>`;
    const d = shape.points.map(([x, y], i) => `${i === 0 ? 'M' : 'L'}${round(x)} ${round(y)}`).join('');
    return `<path d="${d}${shape.close ? 'Z' : ''}"${paint}/>`;
  }).join('');
}

/** The whole chart as one inline SVG, `width` units wide. */
export function chartToSvg(spec: ChartSpec, width: number, context: ChartContext): string {
  let height = 0;
  const body = layoutChart(spec, width, context).map((part) => {
    const svg = shapesToSvg(offsetShapes(part.shapes, 0, height));
    height += part.height;
    return svg;
  }).join('');
  return `<svg viewBox="0 0 ${round(width)} ${round(height)}" role="img" aria-label="${escapeHtml(spec.title)}"`
    + ` font-family="Helvetica, Arial, sans-serif">${body}</svg>`;
}
