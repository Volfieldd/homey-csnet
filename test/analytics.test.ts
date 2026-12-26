/* Synthetic readings only: no value here comes from a real installation. */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  analyseRuns, classifyStops, detectShortCycling, summariseRuns,
} from '../lib/analytics/compressor.js';
import {
  compareAround, compareByPumpSpeed, compareCells, establishedCells, totalsCell,
} from '../lib/analytics/comparison.js';
import {
  digestDay, mergeDigests, summarise, type Digest,
} from '../lib/analytics/digest.js';
import { analyseEnergy, summariseEnergy } from '../lib/analytics/energy.js';
import { buildSeries, derivePhases, TRANSITION_MS } from '../lib/analytics/phases.js';
import {
  addValue, emptyHistogram, histogramSummary, mergeHistograms, summaryOf,
} from '../lib/analytics/statistics.js';
import type { Sample } from '../lib/history/types.js';

const MIN = 60_000;
const DAY0 = Date.UTC(2030, 0, 1);

function synthetic(minute: number, patch: Partial<Sample> = {}): Sample {
  const running = patch.compressorRunning === undefined ? true : patch.compressorRunning;
  const time = DAY0 + minute * MIN;
  return {
    time,
    unit: 1,
    lastContact: time,
    acquiredAt: time,
    dataQuality: 'ok',
    compressorRunning: running,
    compressorHz: running ? 40 : 0,
    compressorA: running ? 4 : 0,
    waterOut: 34,
    waterIn: 30,
    waterTarget: 36,
    exchangerOut: 34,
    flow: 20,
    pumpSpeed: 55,
    pumpRunning: true,
    pressure: 1.5,
    outdoor: 3,
    outdoorAverage: null,
    defrost: false,
    cooling: false,
    heatKw: null,
    electricKw: null,
    backupHeater: false,
    dhwHeater: false,
    discharge: null,
    evaporator: null,
    gas: null,
    liquid: null,
    dischargePressure: null,
    suctionPressure: null,
    c1: { status: 'heat_thermo_on', temperature: 19, target: 20 },
    c2: null,
    dhw: { status: 'dhw_off', temperature: 48, target: 50 },
    dhwBoost: false,
    dhwTop: null,
    dhwBottom: null,
    antiLegionella: false,
    electricityTotal: null,
    heatTotal: null,
    electricityToday: null,
    heatToday: null,
    electricityMonth: null,
    heatMonth: null,
    copMonth: null,
    copYear: null,
    alarmCode: 0,
    alarmText: null,
    heatingCurve: null,
    operatingMode: 'heat',
    ...patch,
  };
}

/** Minutes 0..length-1; the patch of each may depend on its minute. */
const day = (length: number, patch: (minute: number) => Partial<Sample> = () => ({})) => (
  Array.from({ length }, (_, minute) => synthetic(minute, patch(minute))));
const cycle = (on: number, off: number, length: number) => day(length, (m) => ({ compressorRunning: m % (on + off) >= off }));
const runsOf = (samples: Sample[]) => summariseRuns(analyseRuns(buildSeries(samples), 'heating').aggregate);
const causes = (samples: Sample[]) => {
  const series = buildSeries(samples);
  return classifyStops(series, analyseRuns(series, 'heating').ends);
};

describe('statistics', () => {
  it('gives exact quantiles of lists and of merged histograms', () => {
    assert.equal(summaryOf([4, 1, 3, 2]).median, 2.5);
    assert.equal(summaryOf([]).median, null);
    const a = emptyHistogram(0.01);
    const b = emptyHistogram(0.01);
    [1.2, 1.22].forEach((v) => addValue(a, v));
    [1.24, 1.26].forEach((v) => addValue(b, v));
    const merged = histogramSummary(mergeHistograms(a, b));
    assert.equal(merged.median, 1.23);
    assert.equal(merged.min, 1.2);
    assert.equal(merged.max, 1.26);
    assert.equal(merged.n, 4);
  });
});

describe('phases', () => {
  it('derives from the raw values, with transitions and stale readings', () => {
    const samples = [
      synthetic(0),
      synthetic(1, { dhw: { status: 'dhw_on', temperature: 45, target: 50 } }),
      synthetic(2, { dhwBoost: true, dhw: { status: 'dhw_on', temperature: 45, target: 50 } }),
      synthetic(3, { antiLegionella: true }),
      synthetic(4),
      synthetic(4 + TRANSITION_MS / MIN),
      synthetic(20, { defrost: true }),
      synthetic(30, { compressorRunning: false }),
      synthetic(31, { dataQuality: 'carried_over' }),
      synthetic(32, { lastContact: DAY0 }),
      synthetic(33, { compressorHz: 0 }),
      synthetic(34, { cooling: true }),
    ];
    assert.deepEqual(derivePhases(samples), [
      'heating', 'dhw', 'dhw_boost', 'legionella', 'transition', 'heating', 'defrost', 'standby', 'offline', 'offline', 'unknown', 'cooling',
    ]);
  });
});

describe('compressor', () => {
  it('measures 6 min on / 6 min off and finds the short cycling', () => {
    const samples = cycle(6, 6, 180);
    const summary = runsOf(samples);
    assert.equal(summary.runMinutes.median, 6);
    assert.equal(summary.stopMinutes.median, 6);
    assert.equal(summary.starts, 15);
    assert.equal(summary.observableHours, 2.98);
    assert.equal(summary.startsPerObservableHour, 5.03);
    assert.equal(summary.shortShare.under5, 0);
    assert.equal(summary.shortShare.under10, 1);
    assert.equal(summary.runHistogram['5-10'], summary.completeRuns);
    const episodes = detectShortCycling(buildSeries(samples));
    assert.equal(episodes.length, 1);
    assert.equal(episodes[0]!.medianRunMinutes, 6);
    assert.equal(episodes[0]!.veryShortRuns, 0);
  });

  it('reports the very short runs of 4 min on / 10 min off apart', () => {
    const samples = cycle(4, 10, 180);
    assert.equal(runsOf(samples).shortShare.under5, 1);
    const [episode] = detectShortCycling(buildSeries(samples));
    assert.equal(episode!.veryShortRuns, episode!.completeRuns);
  });

  it('sees no short cycling in a long run', () => {
    const samples = day(180, (m) => ({ compressorRunning: m >= 10 && m < 170 }));
    const summary = runsOf(samples);
    assert.equal(summary.starts, 1);
    assert.equal(summary.completeRuns, 1);
    assert.equal(summary.runMinutes.max, 160);
    assert.equal(summary.runHistogram['>=60'], 1);
    assert.deepEqual(detectShortCycling(buildSeries(samples)), []);
  });

  it('counts nothing across a loss of communication', () => {
    const samples = day(40, (m) => ({ compressorRunning: m >= 5 && m < 35 }))
      .map((s, m) => (m >= 15 && m < 20 ? { ...s, dataQuality: 'carried_over' as const } : s));
    const summary = runsOf(samples);
    assert.equal(summary.starts, 1);
    assert.equal(summary.completeRuns, 0);
    assert.equal(summary.interruptedRuns, 1);
    const hole = runsOf(day(40, (m) => ({ compressorRunning: m >= 25 })).filter((_, m) => m < 20 || m >= 30));
    assert.equal(hole.starts, 0);
  });

  it('does not count a compressor already on after a restart', () => {
    const summary = runsOf(day(20, (m) => ({ compressorRunning: m < 8 })));
    assert.equal(summary.starts, 0);
    assert.equal(summary.completeRuns, 0);
  });

  it('breaks the series when the frequency contradicts the flag', () => {
    const summary = runsOf(day(30, (m) => ({ compressorRunning: m >= 5 && m < 25, ...(m === 10 ? { compressorHz: 0 } : {}) })));
    assert.equal(summary.completeRuns, 0);
    assert.equal(summary.starts, 1);
  });

  it('derives the longest gap from the reading interval of an incomplete series', () => {
    const slow = [0, 5, 10, 15, 20, 45, 50].map((m, i) => synthetic(m, { compressorRunning: i === 1 || i === 2 || i >= 5 }));
    const series = buildSeries(slow);
    assert.equal(series.intervalMs, 5 * MIN);
    const summary = summariseRuns(analyseRuns(series, 'heating').aggregate);
    assert.equal(summary.starts, 1);
    assert.equal(summary.runMinutes.median, 10);
  });

  it('keeps hot water out of the heating runs, and names the stop', () => {
    const samples = day(40, (m) => ({
      compressorRunning: m >= 5 && m < 30,
      ...(m >= 20 && m < 32 ? { dhw: { status: 'dhw_on', temperature: 45, target: 50 } } : {}),
    }));
    assert.equal(runsOf(samples).completeRuns, 0);
    const [stop] = causes(samples);
    assert.equal(stop!.cause, 'dhw_transition');
    assert.equal(stop!.kind, 'interrupted');
    assert.equal(summariseRuns(analyseRuns(buildSeries(samples), 'all').aggregate).completeRuns, 1);
  });

  it('keeps a defrost out of the heating runs, and names the stop', () => {
    const samples = day(40, (m) => ({ compressorRunning: m >= 5, defrost: m >= 20 && m < 25 }));
    const summary = runsOf(samples);
    assert.equal(summary.starts, 1);
    assert.equal(summary.completeRuns, 0);
    assert.equal(causes(samples)[0]!.cause, 'defrost');
  });

  it('does not count a start across a change of mode', () => {
    const samples = day(40, (m) => ({
      compressorRunning: m >= 5,
      ...(m >= 20 ? { cooling: true, operatingMode: 'cool' } : {}),
    }));
    assert.equal(runsOf(samples).completeRuns, 0);
    assert.equal(causes(samples)[0]!.cause, 'user_action');
  });

  it('gives each stop a cause with its facts and what is missing', () => {
    const stopAt = (patch: (m: number) => Partial<Sample>) => causes(day(40, (m) => ({ compressorRunning: m < 20, ...patch(m) })))[0]!;
    const target = stopAt((m) => ({ waterOut: m >= 17 ? 38 : 34, compressorHz: [40, 60, 0][Math.floor(m / 10)] ?? 0 }));
    assert.equal(target.cause, 'water_target_reached');
    assert.equal(target.facts[0]!.values.delta, 2);
    const floor = stopAt((m) => ({ waterOut: m >= 17 ? 38 : 34, compressorHz: [60, 30, 0][Math.floor(m / 10)] ?? 0 }));
    assert.equal(floor.cause, 'min_power_above_demand');
    assert.equal(floor.confidence, 'low');
    assert.equal(stopAt((m) => ({ alarmCode: m >= 19 ? 70 : 0 })).cause, 'native_alarm');
    assert.equal(stopAt((m) => ({ c1: { status: m >= 20 ? 'heat_demand_off' : 'heat_thermo_on', temperature: 19, target: 20 } })).cause, 'room_demand_satisfied');
    assert.equal(stopAt((m) => ({ flow: m >= 17 && m < 20 ? 8 : 20 })).cause, 'insufficient_flow_possible');
    const unknown = stopAt(() => ({}));
    assert.equal(unknown.cause, 'undetermined');
    assert.ok(unknown.missing.includes('analytics.missing.stop_code'));
    assert.equal(unknown.hypothesis, 'analytics.stop_cause.undetermined.hypothesis');
  });
});

describe('energy', () => {
  const counters = (values: [number | null, number | null][]) => analyseEnergy(
    '2030-01-01',
    buildSeries(values.map(([electricityToday, heatToday], m) => synthetic(m, { electricityToday, heatToday }))),
  );

  it('takes the period COP from the sums of the days that hold together', () => {
    const summary = summariseEnergy([counters([[1, 3], [2, 8]]), counters([[5, 10], [10, 30]]), counters([[0, 4]])]);
    assert.equal(summary.csnet.cop, 3.17);
    assert.equal(summary.csnet.days, 2);
    assert.equal(summary.csnet.excludedDays.heat_without_electricity, 1);
  });

  it('leaves out resets, desynchronised, missing and stale counters', () => {
    assert.equal(counters([[5, 10], [1, 2]]).excluded, 'reset');
    assert.equal(counters([[null, null]]).excluded, 'no_data');
    assert.equal(counters([[5, null]]).excluded, 'no_data');
    const late: [number | null, number | null][] = Array.from({ length: 45 }, (_, m) => [m, m < 5 ? m : null]);
    assert.equal(counters(late).excluded, 'desynchronised');
    assert.equal(counters(Array.from({ length: 150 }, () => [0, 0])).excluded, 'stale');
  });

  it('leaves out a day whose counters were not read up to its end', () => {
    const series = buildSeries(day(120, (m) => ({ electricityToday: 2, heatToday: 6 + Math.floor(m / 60) })));
    assert.equal(analyseEnergy('2030-01-01', series, null, DAY0 + 150 * MIN).excluded, null);
    assert.equal(analyseEnergy('2030-01-01', series, null, DAY0 + 24 * 60 * MIN).excluded, 'incomplete');
  });

  it('keeps the meter and the estimates apart', () => {
    const series = buildSeries(day(61, () => ({ electricKw: 1, heatKw: 3 })));
    const energy = analyseEnergy('2030-01-01', series, 1.4);
    assert.equal(energy.estimate.electricityKwh, 1);
    assert.equal(energy.estimate.heatKwh, 3);
    assert.equal(energy.meterKwh, 1.4);
    assert.equal(energy.csnet, null);
  });
});

describe('digest', () => {
  const options = { day: '2030-01-01', pressureRange: { min: 1, max: 2.5 } };
  const samples = day(240, (m) => ({
    compressorRunning: (m >= 10 && m < 100) || m >= 130,
    defrost: m >= 50 && m < 70,
    pressure: m >= 200 && m < 210 ? 0.8 : 1.5,
    dhwHeater: m >= 110 && m < 120,
    backupHeater: m >= 140 && m < 150,
    outdoor: 7,
    ...(m >= 110 && m < 120 ? { dhw: { status: 'dhw_on', temperature: 40, target: 50 } } : {}),
  }));

  it('turns a day into JSON and summarises it', () => {
    const digest = digestDay(samples, options);
    assert.deepEqual(JSON.parse(JSON.stringify(digest)), digest);
    const summary = summarise(digest, { dhwHeaterKw: 3 })!;
    assert.equal(summary.defrost.episodes, 1);
    assert.equal(summary.defrost.longObservations.length, 1);
    assert.equal(summary.defrost.minutes.median, 20);
    assert.equal(summary.defrost.recoveryMinutes.median, 0);
    assert.equal(summary.hydraulic.pressureRange.belowMinutes, 10);
    assert.equal(summary.hydraulic.pressureRange.episodes[0]!.extreme, 0.8);
    assert.equal(summary.hydraulic.flowByPumpSpeed[0]!.label, '50..60');
    assert.equal(summary.dhw.cycles, 1);
    assert.equal(summary.dhw.reheatMinutes.median, 10);
    assert.deepEqual(summary.dhw.dhwHeater, { minutes: 10, starts: 1, kwh: 0.5 });
    assert.deepEqual(summary.dhw.backupHeater, {
      minutes: 10, starts: 1, minutesAbove5: 10, minutesUnknownOutdoor: 0, kwh: null,
    });
    assert.equal(summary.thermal.exchangerRise.median, 4);
    assert.equal(summary.thermal.estimatedHeatKw.exchanger.median, 5.6);
    assert.deepEqual(summary.thermal.waterLaw.heating.map((p) => [p.outdoor, p.target]), [[7, 36]]);
  });

  it('never takes the unit outlet for the exchanger outlet', () => {
    const summary = summarise(digestDay(day(60, () => ({ exchangerOut: null })), options))!;
    assert.equal(summary.thermal.exchangerRise.n, 0);
    assert.equal(summary.thermal.estimatedHeatKw.exchanger.median, null);
    assert.ok(summary.thermal.outletRise.n > 0);
  });

  it('adds days up, and refuses two units', () => {
    const first = digestDay(samples, options);
    const second = digestDay(samples.map((s) => ({ ...s, time: s.time + 1440 * MIN, lastContact: s.time + 1440 * MIN })), { ...options, day: '2030-01-02' });
    const summary = summarise([first, second])!;
    assert.deepEqual(summary.days, ['2030-01-01', '2030-01-02']);
    assert.equal(summary.compressor.heating.starts, 2 * summarise(first)!.compressor.heating.starts);
    assert.equal(summary.hydraulic.pressure.n, 480);
    assert.equal(mergeDigests([]), null);
    assert.equal(mergeDigests([first, digestDay([], { day: '2030-01-03' })])!.unit, 1);
    assert.throws(() => mergeDigests([first, { ...second, unit: 2 } as Digest]));
  });

  it('counts a run across midnight once, with the end of the day before', () => {
    const all = cycle(20, 20, 120);
    const whole = summarise(digestDay(all, options))!.compressor.heating;
    const halves = summarise([
      digestDay(all.slice(0, 70), options),
      digestDay(all.slice(70), { day: '2030-01-02', context: all.slice(0, 70) }),
    ])!.compressor.heating;
    assert.equal(halves.completeRuns, whole.completeRuns);
    assert.equal(halves.starts, whole.starts);
    assert.equal(halves.observableHours, whole.observableHours);
  });
});

describe('comparison', () => {
  const heating = (length: number, patch: (m: number) => Partial<Sample>) => buildSeries(day(length, patch));

  it('compares matched classes and states the sizes', () => {
    const result = compareAround(day(600, (m) => ({ flow: m < 300 ? 20 : 25 })), DAY0 + 300 * MIN);
    assert.equal(result.status, 'ok');
    const flow = result.metrics.find((m) => m.metric === 'flow')!;
    assert.deepEqual([flow.before, flow.after, flow.difference, flow.relative], [20, 25, 5, 0.25]);
    assert.equal(flow.nBefore, 290);
    // one class only: not more than low
    assert.equal(flow.confidence, 'low');
    const two = compareAround(day(1200, (m) => ({ outdoor: m % 600 < 300 ? 3 : 8 })), DAY0 + 600 * MIN);
    assert.equal(two.matchedCells, 2);
    assert.equal(two.confidence, 'medium');
  });

  it('says nothing with too little or unmatched data', () => {
    const short = compareCells(establishedCells(heating(60, () => ({}))), establishedCells(heating(600, () => ({}))));
    assert.equal(short.status, 'insufficient_data');
    assert.ok(short.metrics.every((m) => m.difference === null && m.before === null));
    const apart = compareCells(establishedCells(heating(300, () => ({ outdoor: -7 }))), establishedCells(heating(300, () => ({ outdoor: 12 }))));
    assert.equal(apart.status, 'insufficient_data');
    assert.equal(apart.matchedCells, 0);
  });

  it('compares two observed pump speeds', () => {
    const cells = establishedCells(heating(600, (m) => ({ pumpSpeed: m < 300 ? 45 : 75, flow: m < 300 ? 18 : 24 })));
    const result = compareByPumpSpeed([cells], '40..50', '70..80');
    assert.equal(result.metrics.find((m) => m.metric === 'flow')!.difference, 6);
  });

  it('takes the whole-day figures from the days held at one pump speed only', () => {
    const cellsOfDay = (n: number, speed: (minute: number) => number) => {
      const series = buildSeries(Array.from({ length: 720 }, (_, m) => synthetic(n * 1440 + m, {
        pumpSpeed: speed(m), compressorRunning: m % 60 >= 10,
      })));
      return { ...establishedCells(series), ...totalsCell(series, analyseRuns(series, 'heating').aggregate, analyseEnergy('2030-01-01', series)) };
    };
    const days = [cellsOfDay(0, () => 55), cellsOfDay(1, () => 75), cellsOfDay(2, (m) => (m < 360 ? 55 : 75))];
    const result = compareByPumpSpeed(days, '50..60', '70..80');
    const metric = (id: string) => result.metrics.find((m) => m.metric === id)!;
    assert.ok(metric('startsPerHour').before! > 0 && metric('startsPerHour').after! > 0);
    assert.ok(metric('medianRunMinutes').before! > 0);
    // one whole day a side: the day split between the two belongs to neither
    assert.deepEqual([metric('outdoor').nBefore, metric('outdoor').nAfter], [1, 1]);
    const mixed = compareByPumpSpeed([days[2]!], '50..60', '70..80');
    assert.equal(mixed.metrics.find((m) => m.metric === 'startsPerHour')!.before, null);
  });
});

describe('counts behind the shares', () => {
  it('counts the short runs themselves, which a rounded share cannot give back', () => {
    const { aggregate } = analyseRuns(buildSeries(day(10)), 'heating');
    aggregate.runs = Array.from({ length: 1500 }, (_, i) => ({
      start: DAY0, minutes: i === 0 ? 3 : 20, outdoor: null, waterTarget: null, pumpSpeed: null,
    }));
    const summary = summariseRuns(aggregate);
    assert.equal(summary.shortShare.under5, 0.001);
    assert.deepEqual(summary.shortCount, { under5: 1, under10: 1, under15: 1 });
  });
});
