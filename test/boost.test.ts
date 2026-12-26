import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { dhwBoostStop, endBoost, startBoost } from '../lib/boost.js';

const ROOM = { min: 5, max: 30, step: 0.5 };
const WATER = { min: 20, max: 55, step: 1 };

describe('heating boost', () => {
  it('raises the target and keeps what it added', () => {
    assert.deepEqual(startBoost(20.5, null, 0.5, ROOM), { target: 21, applied: 0.5 });
  });

  it('takes off exactly what it added at the end', () => {
    assert.equal(endBoost(21, 0.5, ROOM), 20.5);
  });

  it('replaces a running boost instead of adding to it', () => {
    assert.deepEqual(startBoost(21, 0.5, 0.5, ROOM), { target: 21, applied: 0.5 });
    assert.deepEqual(startBoost(21, 0.5, 1.5, ROOM), { target: 22, applied: 1.5 });
  });

  it('keeps a change made during the boost', () => {
    // boosted 20 -> 20.5, then set to 22 by hand: back to 21.5
    assert.equal(endBoost(22, 0.5, ROOM), 21.5);
  });

  it('adds nothing at the top of the range, so the end takes nothing off', () => {
    assert.deepEqual(startBoost(30, null, 0.5, ROOM), { target: 30, applied: 0 });
    assert.equal(endBoost(30, 0, ROOM), null);
  });

  it('only adds what fits under the maximum', () => {
    assert.deepEqual(startBoost(29.5, null, 2, ROOM), { target: 30, applied: 0.5 });
    assert.equal(endBoost(30, 0.5, ROOM), 29.5);
  });

  it('rounds to whole degrees on a water-controlled circuit and still comes back', () => {
    assert.deepEqual(startBoost(40, null, 0.5, WATER), { target: 41, applied: 1 });
    assert.equal(endBoost(41, 1, WATER), 40);
  });

  it('does nothing without a target or a boost', () => {
    assert.equal(startBoost(null, null, 0.5, ROOM), null);
    assert.equal(startBoost(20, null, Number.NaN, ROOM), null);
    assert.equal(endBoost(21, null, ROOM), null);
    assert.equal(endBoost(null, 0.5, ROOM), null);
  });

  it('keeps no floating point noise', () => {
    assert.deepEqual(startBoost(20.1, null, 0.2, { min: 5, max: 30, step: 0.1 }), { target: 20.3, applied: 0.2 });
  });
});

describe('hot water boost auto-off', () => {
  const cold = { current: 45, target: 54 };
  const hot = { current: 54, target: 54 };

  it('never stops with both rules off', () => {
    assert.equal(dhwBoostStop({ whenHot: false, maxMinutes: 0 }, hot, 1000), null);
  });

  it('stops once the tank is at its target', () => {
    assert.equal(dhwBoostStop({ whenHot: true, maxMinutes: 0 }, cold, 10), null);
    assert.equal(dhwBoostStop({ whenHot: true, maxMinutes: 0 }, hot, 10), 'hot');
  });

  it('stops after the maximum duration, hot or not', () => {
    assert.equal(dhwBoostStop({ whenHot: true, maxMinutes: 60 }, cold, 59), null);
    assert.equal(dhwBoostStop({ whenHot: true, maxMinutes: 60 }, cold, 60), 'timeout');
  });

  it('does not call the water hot without both temperatures', () => {
    assert.equal(dhwBoostStop({ whenHot: true, maxMinutes: 0 }, { current: null, target: 54 }, 10), null);
    assert.equal(dhwBoostStop({ whenHot: true, maxMinutes: 0 }, { current: 54, target: null }, 10), null);
  });
});
