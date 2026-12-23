import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  checkHealth, DEFAULT_HEALTH_SETTINGS, emptyHealthState, type HealthSample, type HealthState,
} from '../lib/health.js';
import { electricPower, heatingCurve } from '../lib/unit.js';

const HOUR = 3_600_000;

const sample = (time: number, tank: HealthSample['tank']): HealthSample => ({
  time,
  lastContact: time,
  pressure: null,
  flow: null,
  pumpRunning: null,
  compressorRunning: null,
  defrosting: null,
  cooling: false,
  waterOut: null,
  waterIn: null,
  waterTarget: null,
  tank,
});

describe('hot water under its target', () => {
  const cold = {
    on: true, scheduled: false, temperature: 40, target: 52,
  };
  const run = (state: HealthState, time: number, tank: HealthSample['tank']) => checkHealth(state, sample(time, tank), DEFAULT_HEALTH_SETTINGS);

  it('warns after 6 hours, and ends once the tank is back', () => {
    const first = run(emptyHealthState(), 0, cold);
    assert.deepEqual(run(first.state, 5 * HOUR, cold).raised, []);
    const late = run(first.state, 6 * HOUR, cold);
    assert.deepEqual(late.raised.map((issue) => issue.check), ['dhw_cold']);
    assert.deepEqual(run(late.state, 7 * HOUR, { ...cold, temperature: 45 }).resolved, []);
    assert.equal(run(late.state, 8 * HOUR, { ...cold, temperature: 50 }).resolved.length, 1);
  });

  it('expects nothing of a tank switched off or driven by a schedule', () => {
    for (const tank of [{ ...cold, on: false }, { ...cold, scheduled: true }]) {
      const first = run(emptyHealthState(), 0, tank);
      assert.deepEqual(run(first.state, 24 * HOUR, tank).raised, []);
    }
  });
});

describe('estimated electric power', () => {
  const running = {
    ouHz: 50, ouCurrent: 5, ouDischargePress: 25, ouSuctionPress: 10, ouDischargeTemperature: 70, pumpSpeed: 100, waterFlow: 10, fanRPM: 900, defrosting: 0,
  };

  it('counts the controllers and the pump with the compressor stopped', () => {
    assert.equal(electricPower({ ouHz: 0, pumpSpeed: 100, waterFlow: 0 }), 0.02);
  });

  it('stays in the range of the reported current', () => {
    // 35 + 90 + 50 x 15 = 875 W, under 5 A x 220 V: raised to it, plus 62 W indoors
    assert.equal(electricPower(running), 1.16);
  });

  it('is unknown without the frequency or, running, without the current', () => {
    assert.equal(electricPower({}), null);
    assert.equal(electricPower({ ouHz: 50 }), null);
  });
});

describe('heating curve', () => {
  it('reads the type, the fixed temperature and the eco offset', () => {
    assert.deepEqual(heatingCurve({ otcTypeHeatC1: 3, fixTempHeatC1: 40, ecoOffsetTempHeatC1: 3 }, 1), { type: 'fixed', fixed: 40, ecoOffset: 3 });
    assert.deepEqual(heatingCurve({ otcTypeHeatC2: 2, fixTempHeatC2: 40 }, 2), { type: 'gradient', fixed: null, ecoOffset: null });
    assert.equal(heatingCurve({}, 1), null);
  });
});
