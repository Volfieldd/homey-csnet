import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { coldestTemperature, followCycle, storedCycle } from '../lib/legionella.js';

const MINUTE = 60_000;

describe('anti-legionella cycle', () => {
  it('takes the coldest reported part of the tank', () => {
    assert.equal(coldestTemperature(56, 52), 52);
    assert.equal(coldestTemperature(null, 54), 54);
    assert.equal(coldestTemperature(null, undefined), null);
  });

  it('does nothing while no cycle runs', () => {
    assert.deepEqual(followCycle(null, false, 0, 50, 55), { cycle: null });
  });

  it('follows a cycle and reports it when it ends', () => {
    let { cycle } = followCycle(null, true, 0, 49, 55);
    assert.deepEqual(cycle, { startedAt: 0, target: 55, reached: 49 });
    ({ cycle } = followCycle(cycle, true, 30 * MINUTE, 55, 55));
    ({ cycle } = followCycle(cycle, true, 60 * MINUTE, 54, null));
    assert.deepEqual(cycle, { startedAt: 0, target: 55, reached: 55 });
    const end = followCycle(cycle, false, 95 * MINUTE, 53, 55);
    assert.equal(end.cycle, null);
    assert.deepEqual(end.report, {
      minutes: 95, temperature: 55, target: 55, reached: true,
    });
  });

  it('says when the setting was not reached, or cannot tell', () => {
    const low = followCycle({ startedAt: 0, target: 60, reached: 56 }, false, 360 * MINUTE, 56, 60);
    assert.equal(low.report?.reached, false);
    const unknown = followCycle({ startedAt: 0, target: null, reached: 56 }, false, MINUTE, 56, null);
    assert.equal(unknown.report?.reached, null);
  });

  it('reads a cycle back from the store, or nothing', () => {
    assert.deepEqual(storedCycle({ startedAt: 5, target: 55, reached: null }), { startedAt: 5, target: 55, reached: null });
    assert.deepEqual(storedCycle({ startedAt: 5, target: '55' }), { startedAt: 5, target: null, reached: null });
    assert.equal(storedCycle({ target: 55 }), null);
    assert.equal(storedCycle(null), null);
    assert.equal(storedCycle('cycle'), null);
  });
});
