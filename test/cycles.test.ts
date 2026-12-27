import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { checkHealth, DEFAULT_HEALTH_SETTINGS, emptyHealthState } from '../lib/health.js';
import {
  compressorState, cycleStats, emptyCycleState, medianRunMinutes, recordCycle, startsPerHour, storedCycles,
  type CycleSample, type CycleState,
} from '../lib/cycles.js';

const MINUTE = 60_000;

/** One reading a minute; `minutes` is inclusive. */
function run(state: CycleState, from: number, to: number, change: (minute: number) => Partial<CycleSample>): CycleState {
  let current = state;
  for (let minute = from; minute <= to; minute += 1) {
    current = recordCycle(current, {
      time: minute * MINUTE, running: false, excluded: false, ...change(minute),
    });
  }
  return current;
}

const on = (...ranges: [number, number][]) => (minute: number) => ({ running: ranges.some(([a, b]) => minute >= a && minute < b) });

describe('compressor cycles', () => {
  it('wants the flag and the frequency to agree', () => {
    assert.equal(compressorState(true, 40), true);
    assert.equal(compressorState(false, 0), false);
    assert.equal(compressorState(true, 0), null);
    assert.equal(compressorState(false, 40), null);
    assert.equal(compressorState(true, null), true);
    assert.equal(compressorState(null, null), null);
  });

  // the worked example of the specification: hot water 10-12, defrost 19-20, hole 22-23
  it('counts only the starts seen while heating, in unbroken series', () => {
    let state = emptyCycleState();
    const signal = on([2, 6], [10, 16], [19, 22], [25, 30]);
    const change = (minute: number) => ({
      ...signal(minute), excluded: (minute >= 10 && minute <= 12) || (minute >= 19 && minute <= 20),
    });
    state = run(state, 0, 21, change);
    state = run(state, 24, 32, change);
    assert.deepEqual(state.starts, [2 * MINUTE, 25 * MINUTE]);
    assert.deepEqual(state.runs.map((item) => item.minutes), [4, 5]);
    assert.equal(cycleStats(state, 32 * MINUTE, 3_600_000).countedMs, 22 * MINUTE);
    assert.equal(medianRunMinutes(state, 32 * MINUTE), 4.5);
  });

  it('does not take a compressor found running after a hole for a start', () => {
    let state = run(emptyCycleState(), 0, 3, () => ({ running: false }));
    state = run(state, 10, 15, () => ({ running: true }));
    assert.deepEqual(state.starts, []);
  });

  // the flag comes on a poll before the frequency does
  it('keeps the start when the flag is on at 0 Hz for one reading', () => {
    let state = run(emptyCycleState(), 0, 2, () => ({ running: false }));
    state = recordCycle(state, {
      time: 3 * MINUTE, running: compressorState(true, 0), unsettled: true, excluded: false,
    });
    state = run(state, 4, 8, () => ({ running: true }));
    assert.deepEqual(state.starts, [4 * MINUTE]);
    // and the same at the stop: the run is not lost
    state = recordCycle(state, {
      time: 9 * MINUTE, running: compressorState(true, 0), unsettled: true, excluded: false,
    });
    state = run(state, 10, 10, () => ({ running: false }));
    assert.deepEqual(state.runs, [{ end: 10 * MINUTE, minutes: 6 }]);
  });

  it('breaks the series when the two signals disagree twice in a row', () => {
    let state = run(emptyCycleState(), 0, 2, () => ({ running: false }));
    state = run(state, 3, 4, () => ({ running: null, unsettled: true }));
    state = run(state, 5, 6, () => ({ running: true }));
    assert.deepEqual(state.starts, []);
  });

  it('accepts a slower reading interval when told', () => {
    let state = recordCycle(emptyCycleState(), { time: 0, running: false, excluded: false });
    state = recordCycle(state, {
      time: 2 * MINUTE, running: true, excluded: false, maxGapMs: 3 * MINUTE,
    });
    assert.equal(state.starts.length, 1);
  });

  it('gives a rate only after an hour of counted time', () => {
    const signal = (minute: number) => ({ running: minute % 20 >= 10 });
    assert.equal(startsPerHour(run(emptyCycleState(), 0, 59, signal), 59 * MINUTE), null);
    assert.equal(startsPerHour(run(emptyCycleState(), 0, 120, signal), 120 * MINUTE), 3);
  });

  it('forgets what is older than a day', () => {
    let state = run(emptyCycleState(), 0, 30, on([5, 10]));
    state = run(state, 2_000, 2_005, () => ({ running: false }));
    assert.deepEqual(state.starts, []);
    assert.deepEqual(state.runs, []);
    assert.equal(medianRunMinutes(state, 2_005 * MINUTE), null);
  });

  it('counts that start through the monitoring', () => {
    let health = emptyHealthState();
    const readings: [boolean, number][] = [[false, 0], [false, 0], [true, 0], [true, 40], [true, 40]];
    readings.forEach(([compressorRunning, compressorFrequency], minute) => {
      health = checkHealth(health, {
        time: minute * MINUTE,
        lastContact: minute * MINUTE,
        pressure: null,
        flow: null,
        pumpRunning: true,
        compressorRunning,
        compressorFrequency,
        defrosting: false,
        cooling: false,
        waterOut: null,
        waterIn: null,
        waterTarget: null,
      }, DEFAULT_HEALTH_SETTINGS).state;
    });
    assert.deepEqual(health.cycles.starts, [3 * MINUTE]);
  });

  it('reads back its state, leaving out what is malformed', () => {
    const state = run(emptyCycleState(), 0, 30, on([5, 10]));
    assert.deepEqual(storedCycles(JSON.parse(JSON.stringify(state))), state);
    assert.deepEqual(storedCycles(null), emptyCycleState());
    assert.deepEqual(storedCycles({ starts: ['x', 1], runs: [{ end: 1 }], counted: [[1]] }), { ...emptyCycleState(), starts: [1] });
  });
});
