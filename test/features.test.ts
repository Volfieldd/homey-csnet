import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { describe, it } from 'node:test';

import {
  checkHealth, DEFAULT_HEALTH_SETTINGS, emptyHealthState, type HealthSample, type HealthState,
} from '../lib/health.js';
import { electricPower, heatingCurve } from '../lib/unit.js';

const HOUR = 3_600_000;

// the 'homey' module only exists on a Homey: the device classes need no more than these
const STUB = `data:text/javascript,${encodeURIComponent('export default { Device: class {}, Driver: class {}, App: class {} };')}`;
registerHooks({
  resolve: (specifier, context, next) => (specifier === 'homey' ? { url: STUB, shortCircuit: true } : next(specifier, context)),
});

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

describe('anti-legionella follow-up', () => {
  // -67 and -127: no probe; 255: the tank probe marker
  it('leaves out the markers of absent tank probes', async () => {
    // eslint-disable-next-line node/no-unsupported-features/es-syntax
    const { default: DhwDevice } = await import('../drivers/dhw/device.js');
    for (const [top, bottom, current, expected] of [[-67, 58, 50, 58], [255, 61, 50, 61], [-127, -67, 57, 57], [255, 255, -67, null]]) {
      let kept: { reached: number | null } | null = null;
      const device = Object.create(DhwDevice.prototype) as Record<string, unknown>;
      Object.assign(device, {
        getCapabilityValue: () => null,
        getStoreValue: () => null,
        setStoreValue: async (_key: string, value: { reached: number | null }) => {
          kept = value;
        },
        show: async () => {},
      });
      const follow = device.followLegionella as (zone: unknown, snapshot: unknown) => Promise<void>;
      await follow.call(device, { parentId: 1, currentTemperature: current }, {
        devices: {
          data: [{
            indoors: [{
              id: 1,
              heatingStatus: {
                topTempDHW: top, bottomTempDHW: bottom, antiLegionellaSettingDHW: 60, antiLegionellaStatusDHW: 1,
              },
            }],
          }],
        },
      });
      assert.equal((kept as { reached: number | null } | null)?.reached, expected, `${top} ${bottom} ${current}`);
    }
  });
});
