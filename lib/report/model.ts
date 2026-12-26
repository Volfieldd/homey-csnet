/*
 * The maintenance report, independent of how it is drawn: the PDF and the HTML renderers
 * read the same model. Every text in it is already in the reader's language; the words the
 * renderers add themselves are in `labels`. null is "not known" and is shown as such.
 */

/** Colours of the report. Nothing is told by colour alone: it must read in black and white. */
export const THEME = {
  navy: '#112E45',
  blue: '#185F98',
  grey: '#455D70',
  background: '#EDF4F8',
  orange: '#B66820',
  rule: '#B8C7D3',
  white: '#FFFFFF',
} as const;

/** The words the renderers write themselves, translated under `report.render.<name>`. */
export const LABEL_NAMES = [
  'page', 'continued', 'colon', 'unknown', 'none',
  'checkPoint', 'conform', 'toFix', 'notChecked',
  'fact', 'date', 'duration', 'value', 'reference', 'state', 'hypothesis', 'check',
  'priorityHigh', 'priorityMedium', 'priorityLow', 'priorityInfo',
  'source', 'period', 'resolution', 'points', 'coverage', 'exclusions', 'noData', 'missingData', 'minMax',
] as const;

/** `page` holds the marks {page} and {pages}; `colon` is what stands between a word and its value. */
export type ReportLabels = Record<typeof LABEL_NAMES[number], string>;

export function reportLabels(translate: (key: string) => string): ReportLabels {
  return Object.fromEntries(LABEL_NAMES.map((name) => [name, translate(`report.render.${name}`)])) as ReportLabels;
}

export interface ReportFormat {
  /** Decimal separator of the chart axes. */
  decimal: string;
  /** How the charts write dates, counts and percentages; English when left out. */
  language?: string;
  /** IANA time zone of the time axes. */
  timeZone: string;
}

export interface KeyValue {
  key: string;
  value: string | null;
}

export type StateLevel = 'ok' | 'watch' | 'act' | 'unknown';

export interface KpiCard {
  label: string;
  value: string | null;
  unit?: string;
  note?: string;
  /** Drawn as a shape of its own for each level, next to its words. */
  state?: { level: StateLevel; label: string };
}

export type Priority = 'high' | 'medium' | 'low' | 'info';

export const ITEM_FIELDS = ['fact', 'date', 'duration', 'value', 'reference', 'state', 'hypothesis', 'check'] as const;

/** A finding or an action; fields left out are not shown. */
export type Item = {
  title: string;
  priority?: Priority;
} & Partial<Record<typeof ITEM_FIELDS[number], string>>;

export interface TableColumn {
  label: string;
  /** Relative width. */
  width: number;
  align?: 'left' | 'right' | 'center';
}

/** A point of a series; a null value breaks the line. */
export type ChartPoint = readonly [number, number | null];

export interface ChartSeries {
  label: string;
  /** In ascending x. On a category axis x is the category's index. */
  points: readonly ChartPoint[];
  /** Two points further apart (in x units) are not joined; null: only a null value breaks the line. */
  maxGap: number | null;
  /** 'line' by default. */
  style?: 'line' | 'points' | 'bars';
  /** 'right': read on the second axis (ChartSpec.y2). Lines only. */
  axis?: 'right';
  /** A line that holds its value until the next point: settings, speed steps. */
  step?: boolean;
  /** [x, minimum, maximum], drawn as a band behind the series; broken like the points. */
  envelope?: readonly (readonly [number, number | null, number | null])[];
}

export type ChartAxis =
  /** ms since 1970. */
  | { kind: 'time'; from: number; to: number }
  | { kind: 'category'; categories: readonly string[] }
  | { kind: 'linear'; label: string; from?: number; to?: number };

export interface ChartSpec {
  title: string;
  unit: string | null;
  x: ChartAxis;
  /** Ends of the value axis; taken from the data when left out. */
  y?: { min?: number; max?: number };
  /** A second value axis on the right, with its own unit. */
  y2?: { unit: string; min?: number; max?: number };
  /** Height of the plot in points; 150 when left out. */
  height?: number;
  /** How low the plot may go for a section to hold on its page. */
  minHeight?: number;
  series: readonly ChartSeries[];
  bands?: readonly { from: number; to: number; label: string }[];
  thresholds?: readonly { value: number; label: string }[];
  /** Interventions and other instants, in x units; `short` is used on a narrow chart. */
  markers?: readonly { at: number; label: string; short?: string }[];
  /** Stretches without data, hatched; no line is drawn across them. */
  gaps?: readonly { from: number; to: number }[];
  meta: {
    source: string;
    period: string;
    resolution: string;
    /** Number of usable points. */
    points: number;
    /** 0..1, or null when unknown. */
    coverage: number | null;
    /** The quality of the data in a word ('High', 'Partial'…), translated. */
    rating?: string;
    exclusions: readonly string[];
  };
  note?: string;
}

export type Block =
  /** Cards, three to a row. */
  | { kind: 'kpis'; cards: readonly KpiCard[] }
  | { kind: 'heading'; text: string }
  | { kind: 'paragraph'; text: string; small?: boolean; compact?: boolean }
  /** `compact`: a few lines a finding in the PDF, long texts cut; the HTML keeps them whole. */
  | { kind: 'items'; items: readonly Item[]; compact?: boolean }
  | { kind: 'table'; columns: readonly TableColumn[]; rows: readonly (readonly (string | null)[])[] }
  /** Two `half` charts that follow each other stand side by side. */
  | { kind: 'chart'; chart: ChartSpec; half?: boolean }
  /**
   * Lines with three empty boxes to tick by hand: conform, to fix, not checked. `compact`:
   * one box a line, under `title`, with the ruled space of `notes` beside the list.
   */
  | {
    kind: 'checklist'; lines: readonly string[]; compact?: boolean; title?: string;
    notes?: { title: string; lines: number };
  }
  /** Ruled space to write in; two `half` blocks that follow each other stand side by side. */
  | { kind: 'notes'; title: string; lines: number; half?: boolean }
  | { kind: 'signature'; fields: readonly string[] }
  /** `columns` 2: short entries go two to a row. */
  | { kind: 'keyValues'; entries: readonly KeyValue[]; columns?: 2 };

export interface ReportSection {
  /** '' for no heading. */
  title: string;
  newPage?: boolean;
  /** Meant to hold on one page: its charts and writing lines give way first. */
  onePage?: boolean;
  /** Follows a `onePage` section: held on the same page when short, else it flows on. */
  tail?: boolean;
  blocks: readonly Block[];
}

export interface ReportModel {
  /** 'en', 'fr', 'nl', 'de' */
  language: string;
  format: ReportFormat;
  labels: ReportLabels;
  title: {
    title: string;
    subtitle?: string;
    facts: readonly KeyValue[];
    /** E.g. that the report is no certificate. */
    notice?: string;
  };
  header: { left: string; right: string };
  footer: { text: string };
  sections: readonly ReportSection[];
  /** For the file's information only; never invented when left out. */
  createdAt?: number;
}
