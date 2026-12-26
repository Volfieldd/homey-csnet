import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  cop, dateParts, energySummary, unitRecords,
} from '../lib/energy.js';

function record(year: number, month: number, day: number, input: number, capacity: number, dhwInput = 0, dhwCapacity = 0) {
  return {
    time: {
      year, month, day, hour: 0,
    },
    input: {
      spaceHeating: input, spaceCooling: 0, dhw: dhwInput, swp: 0,
    },
    capacity: {
      spaceHeating: capacity, spaceCooling: 0, dhw: dhwCapacity, swp: 0,
    },
  };
}

// Shaped like the real answer: the first record of each list holds everything before it
const ENERGY = [{
  indoorId: 751,
  monthly: [
    record(2024, 12, 1, 4095, 21364, 1857, 4006),
    record(2025, 11, 1, 386, 2084, 82, 295),
    record(2025, 12, 1, 599, 3284, 95, 347),
    record(2026, 1, 1, 794, 4092, 93, 345),
    record(2026, 11, 1, 291, 1757, 57, 229),
    record(2026, 12, 15, 136, 903, 29, 109),
  ],
  daily: [
    record(2026, 10, 15, 9024, 48125, 4370, 9931),
    record(2026, 12, 14, 5, 40, 1, 3),
    record(2026, 12, 15, 6, 50, 2, 7),
  ],
  hourly: [],
}];

const TODAY = { year: 2026, month: 12, day: 15 };

describe('energySummary', () => {
  it('adds up the totals, today, this month and the last 12 months', () => {
    const summary = energySummary(ENERGY, 751, TODAY);
    assert.ok(summary);
    assert.deepEqual(summary.total, {
      electricity: 4095 + 386 + 599 + 794 + 291 + 136 + 1857 + 82 + 95 + 93 + 57 + 29,
      heat: 21364 + 2084 + 3284 + 4092 + 1757 + 903 + 4006 + 295 + 347 + 345 + 229 + 109,
    });
    assert.deepEqual(summary.today, { electricity: 8, heat: 57 });
    assert.deepEqual(summary.todayHeating, { electricity: 6, heat: 50 }, 'hot water left out');
    assert.deepEqual(summary.month, { electricity: 165, heat: 1012 });
    // January to December 2026: the months of 2025 are out
    assert.deepEqual(summary.year, { electricity: 794 + 93 + 291 + 57 + 165, heat: 4092 + 345 + 1757 + 229 + 1012 });
  });

  it('counts space heating alone for the efficiency trend: no hot water, cooling or pool', () => {
    const uses = {
      spaceHeating: 5, spaceCooling: 2, dhw: 3, swp: 4,
    };
    const time = {
      year: 2026, month: 12, day: 15, hour: 0,
    };
    const list = [record(2024, 1, 1, 0, 0), { time, input: uses, capacity: uses }];
    const unit = { indoorId: 751, monthly: list, daily: list };
    const summary = energySummary([unit], 751, TODAY);
    assert.deepEqual(summary?.today, { electricity: 14, heat: 14 });
    assert.deepEqual(summary?.todayHeating, { electricity: 5, heat: 5 });
  });

  it('has nothing for a day or month without records', () => {
    const summary = energySummary(ENERGY, 751, { year: 2027, month: 2, day: 1 });
    assert.equal(summary?.today, null);
    assert.equal(summary?.todayHeating, null);
    assert.equal(summary?.month, null);
  });

  it('never counts the first record as a period', () => {
    const summary = energySummary(ENERGY, 751, { year: 2024, month: 12, day: 1 });
    assert.equal(summary?.month, null);
  });

  it('finds the unit, or the only one', () => {
    assert.ok(unitRecords(ENERGY, 751));
    assert.ok(unitRecords(ENERGY, 1), 'the only unit');
    assert.equal(unitRecords([...ENERGY, { indoorId: 752 }], 1), null);
    assert.equal(energySummary(null, 751, TODAY), null);
  });
});

describe('cop', () => {
  it('divides heat by electricity, one decimal', () => {
    assert.equal(cop({ electricity: 165, heat: 1012 }), 6.1);
    assert.equal(cop({ electricity: 0, heat: 3 }), null);
    assert.equal(cop(null), null);
  });
});

describe('dateParts', () => {
  it('uses the time zone', () => {
    const late = new Date('2026-12-15T23:30:00Z');
    assert.deepEqual(dateParts(late, 'UTC'), { year: 2026, month: 12, day: 15 });
    assert.deepEqual(dateParts(late, 'Europe/Paris'), { year: 2026, month: 12, day: 16 });
  });
});
