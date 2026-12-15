import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  DHW_ZONE_LIMITS, ROOM_ZONE_LIMITS, targetZones, zoneLimits, zoneOf,
} from '../lib/targetZones.js';

describe('widget ranges', () => {
  it('splits 30-60 °C into eco, comfort and hot', () => {
    assert.deepEqual(targetZones(30, 60), [
      { id: 'eco', from: 30, to: 45 },
      { id: 'comfort', from: 45, to: 55 },
      { id: 'hot', from: 55, to: 60 },
    ]);
  });

  it('adds the very hot range above the last limit', () => {
    const zones = targetZones(30, 75);
    assert.deepEqual(zones.at(-1), { id: 'very_hot', from: 60, to: 75 });
    assert.equal(zones.length, 4);
  });

  it('drops ranges with no room and never overlaps limits out of order', () => {
    assert.deepEqual(targetZones(50, 60).map((zone) => zone.id), ['comfort', 'hot']);
    assert.deepEqual(targetZones(30, 60, { eco: 50, comfort: 40, hot: 70 }), [
      { id: 'eco', from: 30, to: 50 },
      { id: 'hot', from: 50, to: 60 },
    ]);
    assert.deepEqual(targetZones(60, 60), []);
  });

  it('puts a limit in the range it starts', () => {
    const zones = targetZones(30, 60);
    assert.equal(zoneOf(30, zones), 'eco');
    assert.equal(zoneOf(44.5, zones), 'eco');
    assert.equal(zoneOf(45, zones), 'comfort');
    assert.equal(zoneOf(60, zones), 'hot');
    assert.equal(zoneOf(20, zones), 'eco');
    assert.equal(zoneOf(null, zones), null);
    assert.equal(zoneOf(50, []), null);
  });

  it('reads the limits from the widget settings', () => {
    assert.deepEqual(zoneLimits(), DHW_ZONE_LIMITS);
    assert.deepEqual(zoneLimits({ eco: '40', comfort: 52, hot: 'x' }), { eco: 40, comfort: 52, hot: 60 });
    assert.deepEqual(zoneLimits({ eco: '', comfort: null }), DHW_ZONE_LIMITS);
  });

  it('splits a room range around 19-23 °C by default for heating', () => {
    assert.deepEqual(targetZones(5, 35, zoneLimits({}, ROOM_ZONE_LIMITS)).map((zone) => [zone.id, zone.from, zone.to]), [
      ['eco', 5, 19], ['comfort', 19, 21], ['hot', 21, 23], ['very_hot', 23, 35],
    ]);
    assert.deepEqual(zoneLimits({ eco: 18 }, ROOM_ZONE_LIMITS), { eco: 18, comfort: 21, hot: 23 });
  });
});
