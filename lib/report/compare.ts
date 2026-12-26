/*
 * The comparison a detailed report may hold: two periods, before and after an
 * intervention, or two pump speeds, on established heating of the same outdoor and water
 * target classes only. A difference is shown, never called an improvement.
 */
import {
  compareByPumpSpeed, compareCells, mergeCells, PERIOD_METRICS, type Cells, type Comparison, type ComparisonMetric,
} from '../analytics/comparison.js';
import { classOf, PUMP_EDGES } from '../analytics/statistics.js';
import type { Intervention } from '../monitoring/interventions.js';
import type { Quantity } from '../units.js';
import { addDays, daysBetween } from './chartData.js';
import type { Format } from './comments.js';
import type { Block } from './model.js';
import type { ComparisonRequest } from './request.js';

export type ComparisonPlan =
  | { mode: 'periods' | 'intervention'; before: string[]; after: string[]; intervention: { day: string; type: string } | null }
  | { mode: 'pump_speed'; first: string; second: string };

/** The days a comparison reads; null without one, or when its intervention is unknown. */
export function planComparison(
  request: ComparisonRequest | null,
  interventions: readonly Intervention[],
  dayOf: (time: number) => string,
): ComparisonPlan | null {
  if (!request) return null;
  if (request.mode === 'pump_speed') {
    return { mode: 'pump_speed', first: classOf(request.first, PUMP_EDGES), second: classOf(request.second, PUMP_EDGES) };
  }
  if (request.mode === 'periods') {
    return {
      mode: 'periods',
      before: daysBetween(request.before.from, request.before.to),
      after: daysBetween(request.after.from, request.after.to),
      intervention: null,
    };
  }
  const done = interventions.find((item) => item.id === request.interventionId);
  if (!done) return null;
  const day = dayOf(done.time);
  return {
    mode: 'intervention',
    // the day of the intervention itself belongs to neither side
    before: daysBetween(addDays(day, -request.days), addDays(day, -1)),
    after: daysBetween(addDays(day, 1), addDays(day, request.days)),
    intervention: { day, type: done.type },
  };
}

export const comparisonDays = (plan: ComparisonPlan | null): string[] => (
  plan && plan.mode !== 'pump_speed' ? [...plan.before, ...plan.after] : []);

const cellsOf = (cells: ReadonlyMap<string, Cells>, days: readonly string[]): Cells => days.reduce<Cells>(
  (all, day) => (cells.has(day) ? mergeCells(all, cells.get(day)!) : all),
  {},
);

export function runComparison(plan: ComparisonPlan, cells: ReadonlyMap<string, Cells>, periodDays: readonly string[]): Comparison {
  if (plan.mode === 'pump_speed') {
    // the same class twice is nothing to compare
    if (plan.first === plan.second) return compareCells({}, {});
    const days = periodDays.map((day) => cells.get(day)).filter((day): day is Cells => day !== undefined);
    return compareByPumpSpeed(days, plan.first, plan.second);
  }
  return compareCells(cellsOf(cells, plan.before), cellsOf(cells, plan.after));
}

const METRIC_QUANTITIES: Readonly<Partial<Record<ComparisonMetric, Quantity>>> = {
  flow: 'flow',
  flowMedian: 'flow',
  pressure: 'pressure',
  waterOut: 'temperature',
  waterIn: 'temperature',
  roomTemperature: 'temperature',
  outdoor: 'temperature',
  exchangerRise: 'temperature_delta',
  outletRise: 'temperature_delta',
  waterAboveTarget: 'temperature_delta',
};
const METRIC_SYMBOLS: Readonly<Partial<Record<ComparisonMetric, string>>> = {
  compressorHz: 'Hz', pumpSpeed: '%', estimatedHeatKw: 'kW',
};

/** What the sample sizes of a metric count. */
function unitOf(metric: ComparisonMetric): 'readings' | 'runs' | 'stops' | 'days' {
  if (metric === 'medianRunMinutes') return 'runs';
  if (metric === 'medianStopMinutes') return 'stops';
  return (PERIOD_METRICS as readonly string[]).includes(metric) ? 'days' : 'readings';
}

export function comparisonBlocks(format: Format, plan: ComparisonPlan, result: Comparison): Block[] {
  const { t, tr } = format;
  const range = (days: readonly string[]) => `${format.day(days[0]!)} – ${format.day(days[days.length - 1]!)}`;
  let context: string;
  if (plan.mode === 'pump_speed') {
    context = tr('comparison.pump_speed', { first: format.classLabel(plan.first, '%'), second: format.classLabel(plan.second, '%') });
  } else if (plan.intervention) {
    context = tr('comparison.intervention', {
      type: t(`interventions.type.${plan.intervention.type}`),
      date: format.day(plan.intervention.day),
      before: range(plan.before),
      after: range(plan.after),
    });
  } else context = tr('comparison.periods', { before: range(plan.before), after: range(plan.after) });

  const blocks: Block[] = [
    { kind: 'paragraph', text: context },
    {
      kind: 'paragraph',
      // the caution travels with the figures, never alone on a page after them
      text: `${format.tn('comparison.samples', result.matchedCells, {
        before: format.number(result.beforeHours), after: format.number(result.afterHours),
      })} ${tr('comparison.caution')}`,
      small: true,
    },
  ];
  const insufficient = result.status === 'insufficient_data';
  if (insufficient) blocks.push({ kind: 'paragraph', text: tr('comparison.insufficient') });
  // without enough matched heating, only what the whole days tell is left
  const shown = result.metrics.filter((item) => !insufficient || item.before !== null || item.after !== null);
  if (shown.length === 0) return blocks;
  const rows = shown.map((item) => {
    const quantity = METRIC_QUANTITIES[item.metric];
    const symbol = quantity ? format.symbol(quantity) : METRIC_SYMBOLS[item.metric] ?? '';
    const show = (value: number | null, signed = false) => {
      if (value === null) return tr('comparison.not_enough');
      const text = quantity ? format.plain(value, quantity)! : format.number(value, 2);
      return signed && value > 0 ? `+${text}` : text;
    };
    let relative = '–';
    if (item.relative !== null) relative = `${item.relative > 0 ? '+' : ''}${format.percentOf(format.number(item.relative * 100))}`;
    return [
      `${t(`analytics.metric.${item.metric}`)}${symbol ? ` (${symbol})` : ''}`,
      show(item.before),
      show(item.after),
      item.difference === null ? '–' : show(item.difference, true),
      relative,
      `${format.number(item.nBefore, 0)} / ${format.number(item.nAfter, 0)} ${tr(`comparison.unit_${unitOf(item.metric)}`)}`,
      t(`analytics.confidence.${item.confidence}`),
    ];
  });
  blocks.push({
    kind: 'table',
    columns: [
      { label: tr('comparison.metric'), width: 32 },
      { label: tr('comparison.before'), width: 9, align: 'right' },
      { label: tr('comparison.after'), width: 9, align: 'right' },
      { label: tr('comparison.difference'), width: 10, align: 'right' },
      { label: tr('comparison.relative'), width: 11, align: 'right' },
      { label: tr('comparison.size'), width: 18, align: 'right' },
      { label: tr('comparison.confidence'), width: 11 },
    ],
    rows,
  });
  return blocks;
}
