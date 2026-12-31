import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  copTrend, countedEveryUse, dayCop, daysBetween, emptyTrendState, flowTrend, linearFit, median, percentile,
  pressureTrend, recordTrend, storedTrends, summarize, TREND_DAYS, type DaySummary, type TrendSample, type TrendState,
} from '../lib/trends.js';

const MINUTE = 60_000;
const START = Date.UTC(2026, 11, 16, 0, 0);

function sample(minute: number, change: Partial<TrendSample> = {}): TrendSample {
  const time = START + minute * MINUTE;
  return {
    time,
    day: new Date(time).toISOString().slice(0, 10),
    pressure: 1.3,
    waterIn: 30,
    flow: 18.3,
    pumpSpeed: 60,
    pumpRunning: true,
    outdoor: 5,
    compressorRunning: true,
    defrosting: false,
    backupHeater: false,
    heatingHeatToday: null,
    heatingElectricityToday: null,
    ...change,
  };
}

function day(date: string, change: Partial<DaySummary> = {}): DaySummary {
  return {
    day: date,
    pressureLow: null,
    pressureWater: null,
    flows: [],
    outdoor: null,
    compressorMinutes: 0,
    starts: 0,
    defrosts: 0,
    defrostMinutes: 0,
    backupMinutes: 0,
    heatingHeat: null,
    heatingElectricity: null,
    ...change,
  };
}

/** `count` days ending the day before 2026-12-20, oldest first. */
function days(count: number, make: (index: number) => Partial<DaySummary>): DaySummary[] {
  return Array.from({ length: count }, (_, index) => {
    const date = new Date(Date.UTC(2026, 11, 20 - count + index)).toISOString().slice(0, 10);
    return day(date, make(index));
  });
}

const TODAY = '2026-12-20';

describe('trend helpers', () => {
  it('computes percentiles, medians, day gaps and lines', () => {
    assert.equal(percentile([], 0.5), null);
    assert.equal(median([3, 1, 2]), 2);
    assert.equal(percentile([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], 0.1), 2);
    assert.equal(daysBetween('2026-12-30', '2027-01-02'), 3);
    const fit = linearFit([{ x: 0, y: 2 }, { x: 1, y: 1.9 }, { x: 2, y: 1.8 }]);
    assert.ok(fit && Math.abs(fit.slope + 0.1) < 1e-9 && Math.abs(fit.last - 1.8) < 1e-9);
    assert.equal(linearFit([{ x: 1, y: 1 }]), null);
  });
});

describe('recordTrend', () => {
  it('sums up a day: lowest pressure, flow at each pump speed, running time, starts, defrosts', () => {
    let state: TrendState = emptyTrendState();
    for (let minute = 0; minute < 24 * 60; minute += 1) {
      const hour = Math.floor(minute / 60);
      state = recordTrend(state, sample(minute, {
        // pressure follows the water: 1.2 bar at night, 1.4 by day
        pressure: hour < 8 ? 1.2 : 1.4,
        // the compressor runs 45 minutes an hour, with a 5-minute defrost every 2 hours
        compressorRunning: minute % 60 < 45,
        defrosting: minute % 120 >= 40 && minute % 120 < 45,
        backupHeater: hour === 6,
        outdoor: hour < 12 ? 2 : 8,
        heatingHeatToday: minute / 60,
        heatingElectricityToday: minute / 180,
      }));
    }
    assert.equal(state.history.length, 0);
    state = recordTrend(state, sample(24 * 60));
    assert.equal(state.history.length, 1);
    const summary = state.history[0]!;
    assert.equal(summary.day, '2026-12-16');
    assert.equal(summary.pressureLow, 1.2);
    assert.equal(summary.pressureWater, 30);
    // a defrost has a flow of its own: not counted
    assert.deepEqual(summary.flows, [{ speed: 60, flow: 18.3, readings: 1380 }]);
    assert.equal(summary.outdoor, 5);
    assert.equal(summary.compressorMinutes, 24 * 45);
    assert.equal(summary.starts, 23);
    assert.equal(summary.defrosts, 12);
    assert.equal(summary.defrostMinutes, 60);
    assert.equal(summary.backupMinutes, 60);
    assert.equal(summary.heatingHeat, 1439 / 60);
    assert.equal(dayCop(summary), 3);
    assert.equal(state.current?.day, '2026-12-17');
  });

  it('takes the flow of space heating only: hot water and cooling have their own', () => {
    let state = emptyTrendState();
    for (let minute = 0; minute < 180; minute += 1) {
      state = recordTrend(state, sample(minute, minute < 60 ? {} : { flow: 9, dhw: minute < 120, cooling: minute >= 120 }));
    }
    state = recordTrend(state, sample(24 * 60));
    assert.deepEqual(state.history[0]?.flows, [{ speed: 60, flow: 18.3, readings: 60 }]);
  });

  it('counts a gap in the polls for 15 minutes at most', () => {
    let state = recordTrend(emptyTrendState(), sample(0));
    state = recordTrend(state, sample(120));
    assert.equal(state.current?.compressorMinutes, 15);
  });

  it('leaves out the flow of a stopped or slow pump', () => {
    let state = recordTrend(emptyTrendState(), sample(0, { pumpRunning: false }));
    state = recordTrend(state, sample(1, { pumpSpeed: 10 }));
    assert.deepEqual(state.current?.flows, {});
  });

  it('keeps 45 days and ignores a clock going back', () => {
    let state = emptyTrendState();
    for (let index = 0; index < 60; index += 1) state = recordTrend(state, sample(index * 24 * 60));
    assert.equal(state.history.length, TREND_DAYS);
    const before = state.history.length;
    state = recordTrend(state, sample(-24 * 60));
    assert.equal(state.history.length, before);
  });

  it('reads back what the store holds, and drops what is malformed', () => {
    const energy = { heatingHeatToday: 20, heatingElectricityToday: 6 };
    let state = recordTrend(emptyTrendState(), sample(0, energy));
    state = recordTrend(state, sample(24 * 60, energy));
    const restored = storedTrends(JSON.parse(JSON.stringify(state)));
    assert.deepEqual(restored.history, state.history);
    assert.equal(restored.current?.day, state.current?.day);
    assert.deepEqual([restored.current?.heatingHeat, restored.current?.heatingElectricity], [20, 6]);
    assert.equal(restored.current?.last, null);
    assert.deepEqual(storedTrends({ history: [{ day: 'yesterday' }, 3], current: { day: 12 } }), emptyTrendState());
    assert.deepEqual(storedTrends(null), emptyTrendState());
    assert.equal(summarize(storedTrends({ current: { day: '2026-12-16', pressures: [1.1, 'x', 1.2] } }).current!).pressureLow, 1.11);
  });

  it('keeps the return water temperature of the lowest pressures', () => {
    const cold = { pressure: 1.1, waterIn: 25 };
    let state = emptyTrendState();
    // more readings than a day keeps: both lists must thin out alike
    for (let half = 0; half < 2 * 24 * 60; half += 1) {
      state = recordTrend(state, sample(half / 2, half % 480 < 120 ? cold : { pressure: 1.4, waterIn: 38 }));
    }
    assert.equal(state.current?.pressures.length, state.current?.waters.length);
    const restored = storedTrends(JSON.parse(JSON.stringify(state)));
    assert.deepEqual(restored.current?.waters, state.current?.waters);
    const summary = summarize(restored.current!);
    assert.deepEqual([summary.pressureLow, summary.pressureWater], [1.1, 25]);
    // a unit without a return temperature, or a day begun by an earlier version
    const old = storedTrends({ current: { day: '2026-12-16', pressures: [1.1, 1.2] } }).current!;
    assert.deepEqual(old.waters, [null, null]);
    assert.equal(summarize(old).pressureWater, null);
  });

  it('leaves out the energy stored with hot water counted in', () => {
    const stored = { history: [{ day: '2026-12-16', heat: 57, electricity: 8 }] };
    const old = storedTrends(stored);
    assert.equal(old.history[0]?.heatingHeat, null);
    assert.equal(dayCop(old.history[0]!), null);
    assert.equal(countedEveryUse(stored), true);
    assert.equal(countedEveryUse(old), false);
    assert.equal(countedEveryUse(null), false);
  });
});

describe('pressureTrend', () => {
  it('warns of a slow leak and tells when the pressure will be too low', () => {
    const history = days(10, (index) => ({ pressureLow: 1.5 - index * 0.02 }));
    const verdict = pressureTrend(history, TODAY, 1);
    assert.equal(verdict.hit, true);
    assert.deepEqual(verdict.values, {
      perWeek: 0.14, pressure: 1.32, min: 1, days: 16,
    });
  });

  it('accepts a steady pressure, or one that moves with the weather', () => {
    assert.equal(pressureTrend(days(14, (index) => ({ pressureLow: 1.3 + (index % 2) * 0.04 })), TODAY, 1).hit, false);
    assert.equal(pressureTrend(days(14, () => ({ pressureLow: 1.3 })), TODAY, 1).ok, true);
  });

  it('does not tell before 5 days, nor on old days', () => {
    assert.equal(pressureTrend(days(4, (index) => ({ pressureLow: 1.5 - index * 0.1 })), TODAY, 1).hit, null);
    assert.equal(pressureTrend(days(10, (index) => ({ pressureLow: 1.5 - index * 0.02 })), '2027-01-10', 1).hit, null);
  });

  it('does not take water that cools down for a leak', () => {
    // the end of a cold spell: 1 K less a day, and the pressure that goes with it
    const cooling = days(10, (index) => ({ pressureLow: 1.5 - index * 0.02, pressureWater: 40 - index }));
    assert.equal(pressureTrend(cooling, TODAY, 1).hit, null);
    // the heating stops
    const stopped = days(14, (index) => (index < 7 ? { pressureLow: 1.45, pressureWater: 32 } : { pressureLow: 1.25, pressureWater: 20 }));
    const verdict = pressureTrend(stopped, TODAY, 1);
    assert.deepEqual([verdict.hit, verdict.ok], [false, true]);
  });

  it('finds a leak among days with the water as warm', () => {
    const history = days(14, (index) => (index % 2
      ? { pressureLow: 1.5 - index * 0.02, pressureWater: 31 } : { pressureLow: 1.9 - index * 0.02, pressureWater: 40 }));
    const verdict = pressureTrend(history, TODAY, 1);
    assert.equal(verdict.hit, true);
    assert.equal(verdict.values.perWeek, 0.14);
  });

  it('starts afresh after days kept without the water temperature', () => {
    const old = days(10, (index) => ({ pressureLow: 1.5 - index * 0.02, pressureWater: index < 7 ? null : 30 }));
    assert.equal(pressureTrend(old, TODAY, 1).hit, null);
  });

  it('does not warn when the pressure is far from the minimum', () => {
    const history = days(10, (index) => ({ pressureLow: 2.5 - index * 0.011 }));
    assert.equal(pressureTrend(history, TODAY, 1).hit, false);
  });
});

describe('flowTrend', () => {
  const at = (speed: number, flow: number, readings = 600) => ({ speed, flow, readings });

  it('warns when the flow at one pump speed falls a fifth below the earlier days at it', () => {
    const history = days(9, (index) => ({ flows: [at(75, index < 7 ? 30 : 23)] }));
    const verdict = flowTrend(history, TODAY);
    assert.equal(verdict.hit, true);
    assert.deepEqual(verdict.values, {
      flow: 23, reference: 30, drop: 23, speed: 75,
    });
  });

  it('does not take a change of pump speed for a fault, whatever the flow does with it', () => {
    // 100 % then 60 %: the flow falls by half, which is not proportional to the speed either
    const history = days(12, (index) => ({ flows: [index < 8 ? at(100, 40) : at(60, 20)] }));
    assert.equal(flowTrend(history, TODAY).hit, null, 'no earlier days at 60 %: it says nothing');
    // back and forth between two speeds: each is compared with itself
    const mixed = days(16, (index) => ({ flows: [index % 2 ? at(100, 40) : at(60, 20)] }));
    assert.equal(flowTrend(mixed, TODAY).ok, true);
  });

  it('keeps the frozen reference and speed instead of absorbing the fault', () => {
    // 30 L/min, then 22 for good: two weeks later the earlier days are at 22 too
    const history = days(20, (index) => ({ flows: [at(75, index < 7 ? 30 : 22)] }));
    assert.equal(flowTrend(history, TODAY).ok, true, 'without it the fault hides itself');
    const frozen = { reference: 30, speed: 75 };
    const verdict = flowTrend(history, TODAY, frozen);
    assert.equal(verdict.ok, false);
    assert.equal(verdict.hit, true);
    assert.equal(flowTrend(days(20, () => ({ flows: [at(75, 29)] })), TODAY, frozen).ok, true);
    const few = days(12, (index) => ({ flows: [at(index < 8 ? 75 : 85, index < 8 ? 22 : 30)] }));
    assert.equal(flowTrend(few.slice(0, 11), '2026-12-12', frozen).resolution, undefined, 'a few days at another speed close nothing');
    const moved = flowTrend(days(20, () => ({ flows: [at(85, 22)] })), TODAY, frozen);
    assert.deepEqual([moved.hit, moved.ok, moved.resolution], [false, true, 'quiet'], 'the step is no longer used');
  });

  it('accepts small changes, needs earlier days, and forgets the ones too old', () => {
    assert.equal(flowTrend(days(9, (index) => ({ flows: [at(75, index < 7 ? 30 : 28)] })), TODAY).hit, false);
    assert.equal(flowTrend(days(5, (index) => ({ flows: [at(75, index < 3 ? 30 : 20)] })), TODAY).hit, null);
    const old = days(40, (index) => {
      if (index < 7) return { flows: [at(75, 30)] };
      return index >= 38 ? { flows: [at(75, 20)] } : {};
    });
    assert.equal(flowTrend(old, TODAY).hit, null);
  });

  it('judges the speed most used lately among those it can compare', () => {
    const history = days(10, (index) => ({
      flows: [at(60, 20, 30), at(85, index < 8 ? 36 : 24, 900)],
    }));
    assert.equal(flowTrend(history, TODAY).values.speed, 85);
  });
});

describe('copTrend', () => {
  it('compares the last days with earlier days at the same outdoor temperature', () => {
    const history = days(20, (index) => {
      if (index >= 17) return { outdoor: 4, heatingHeat: 60, heatingElectricity: 24 }; // COP 2.5
      return index % 2 === 0
        ? { outdoor: 5, heatingHeat: 70, heatingElectricity: 20 } // COP 3.5 at about the same temperature
        : { outdoor: -6, heatingHeat: 50, heatingElectricity: 25 }; // COP 2 in the cold: not compared
    });
    const verdict = copTrend(history, TODAY);
    assert.equal(verdict.hit, true);
    assert.deepEqual(verdict.values, {
      cop: 2.5, reference: 3.5, drop: 29, outdoor: 4,
    });
  });

  it('keeps the frozen reference and cannot tell at another outdoor temperature', () => {
    const history = days(20, () => ({ outdoor: 5, heatingHeat: 50, heatingElectricity: 20 })); // COP 2.5 for good
    assert.equal(copTrend(history, TODAY).ok, true, 'without it the fault hides itself');
    const verdict = copTrend(history, TODAY, { reference: 3.5, outdoor: 4 });
    assert.equal(verdict.ok, false);
    assert.equal(verdict.values.outdoor, 4);
    assert.equal(copTrend(history, TODAY, { reference: 3.5, outdoor: -6 }).ok, null);
  });

  it('does not blame the cold for a lower COP', () => {
    const history = days(20, (index) => (index >= 17
      ? { outdoor: -6, heatingHeat: 50, heatingElectricity: 25 }
      : { outdoor: index % 2 === 0 ? 5 : -5, heatingHeat: index % 2 === 0 ? 70 : 52, heatingElectricity: index % 2 === 0 ? 20 : 25 }));
    assert.equal(copTrend(history, TODAY).hit, false);
  });

  it('leaves out days with little to heat, mostly standby', () => {
    assert.equal(dayCop(day(TODAY, { heatingHeat: 0, heatingElectricity: 2 })), null);
    assert.equal(dayCop(day(TODAY, { heatingHeat: 9, heatingElectricity: 3 })), null);
    // a day on the backup heaters is a heating day
    assert.equal(dayCop(day(TODAY, { heatingHeat: 39, heatingElectricity: 40 })), 39 / 40);
    // one mild day at COP 1.3 after days at 3.5
    const history = days(13, (index) => (index === 12
      ? { outdoor: 11, heatingHeat: 4, heatingElectricity: 3 }
      : { outdoor: 11, heatingHeat: 28, heatingElectricity: 8 }));
    assert.equal(copTrend(history, TODAY).hit, false);
  });

  it('compares days with a similar heating need', () => {
    const lessToHeat = (heatingHeat: number) => days(20, (index) => (index >= 17
      ? { outdoor: 11, heatingHeat: 12, heatingElectricity: 4 } // COP 3
      : { outdoor: 11, heatingHeat, heatingElectricity: heatingHeat / 4 })); // COP 4
    // the end of the season: the standby weighs more, nothing to compare with
    assert.equal(copTrend(lessToHeat(56), TODAY).hit, null);
    assert.equal(copTrend(lessToHeat(14), TODAY).hit, true);
  });

  it('leaves out days with little electricity', () => {
    assert.equal(dayCop(day(TODAY, { heatingHeat: 12, heatingElectricity: 1 })), null);
    const history = days(20, () => ({ outdoor: 5, heatingHeat: 12, heatingElectricity: 1 }));
    assert.equal(copTrend(history, TODAY).hit, null);
  });
});

describe('flow by pump speed step', () => {
  it('keeps the steps apart, drops those hardly held, and reads them back', () => {
    let state: TrendState = emptyTrendState();
    for (let minute = 0; minute < 60; minute += 1) {
      state = recordTrend(state, sample(minute, minute < 40 ? { pumpSpeed: 74, flow: 30 } : { pumpSpeed: 100, flow: 37 }));
    }
    state = recordTrend(state, sample(60, { pumpSpeed: 85, flow: 33 }));
    assert.deepEqual(Object.keys(storedTrends(JSON.parse(JSON.stringify(state))).current!.flows), ['75', '85', '100']);
    assert.deepEqual(summarize(state.current!).flows, [{ speed: 75, flow: 30, readings: 40 }, { speed: 100, flow: 37, readings: 20 }]);
  });

  it('reads an earlier version\u2019s days, without their flow brought to full speed', () => {
    const stored = storedTrends({ history: [{ day: '2026-12-10', flowAtFullSpeed: 30, pressureLow: 1.4 }], current: { day: '2026-12-11', flows: [30, 31] } });
    assert.deepEqual(stored.history[0]!.flows, []);
    assert.equal(stored.history[0]!.pressureLow, 1.4);
    assert.deepEqual(stored.current!.flows, {});
  });
});
