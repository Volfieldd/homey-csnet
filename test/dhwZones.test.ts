import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  DHW_ZONE_LIMITS, dhwZoneLimits, dhwZoneOf, dhwZones,
} from '../lib/dhwZones.js';

describe('hot water widget ranges', () => {
  it('splits 30-60 °C into eco, comfort and hot', () => {
    assert.deepEqual(dhwZones(30, 60), [
      { id: 'eco', from: 30, to: 45 },
      { id: 'comfort', from: 45, to: 55 },
      { id: 'hot', from: 55, to: 60 },
    ]);
  });

  it('adds the very hot range above the last limit', () => {
    const zones = dhwZones(30, 75);
    assert.deepEqual(zones.at(-1), { id: 'very_hot', from: 60, to: 75 });
    assert.equal(zones.length, 4);
  });

  it('drops ranges with no room and never overlaps limits out of order', () => {
    assert.deepEqual(dhwZones(50, 60).map((zone) => zone.id), ['comfort', 'hot']);
    assert.deepEqual(dhwZones(30, 60, { eco: 50, comfort: 40, hot: 70 }), [
      { id: 'eco', from: 30, to: 50 },
      { id: 'hot', from: 50, to: 60 },
    ]);
    assert.deepEqual(dhwZones(60, 60), []);
  });

  it('puts a limit in the range it starts', () => {
    const zones = dhwZones(30, 60);
    assert.equal(dhwZoneOf(30, zones), 'eco');
    assert.equal(dhwZoneOf(44.5, zones), 'eco');
    assert.equal(dhwZoneOf(45, zones), 'comfort');
    assert.equal(dhwZoneOf(60, zones), 'hot');
    assert.equal(dhwZoneOf(20, zones), 'eco');
    assert.equal(dhwZoneOf(null, zones), null);
    assert.equal(dhwZoneOf(50, []), null);
  });

  it('reads the limits from the widget settings', () => {
    assert.deepEqual(dhwZoneLimits(), DHW_ZONE_LIMITS);
    assert.deepEqual(dhwZoneLimits({ eco: '40', comfort: 52, hot: 'x' }), { eco: 40, comfort: 52, hot: 60 });
    assert.deepEqual(dhwZoneLimits({ eco: '', comfort: null }), DHW_ZONE_LIMITS);
  });
});
