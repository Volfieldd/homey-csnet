import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { describe, it } from 'node:test';
import type { HealthState } from '../lib/health.js';
import { emptyTrendState, type TrendState } from '../lib/trends.js';

// the 'homey' module only exists on a Homey: the device classes need no more than these
const HOMEY = 'export default { Device: class {}, Driver: class {}, App: class {} };';
const STUB = `data:text/javascript,${encodeURIComponent(HOMEY)}`;
registerHooks({
  resolve: (specifier, context, next) => (specifier === 'homey' ? { url: STUB, shortCircuit: true } : next(specifier, context)),
});

describe('heat pump efficiency trend', () => {
  it('records the space heating alone, not the hot water', async (context) => {
    context.mock.timers.enable({ apis: ['Date'], now: Date.UTC(2026, 11, 15, 12, 0) });
    // imported here, once the hook above is in place
    // eslint-disable-next-line node/no-unsupported-features/es-syntax
    const { default: HeatPumpDevice } = await import('../drivers/heatpump/device.js');
    const nothing = async () => {};
    const device = Object.create(HeatPumpDevice.prototype) as Record<string, unknown>;
    Object.assign(device, {
      trends: emptyTrendState(),
      trendsSavedAt: 0,
      getCapabilityValue: () => null,
      setStoreValue: nothing,
      show: nothing,
      showComputed: nothing,
      log: () => {},
      error: () => {},
      homey: { clock: { getTimezone: () => 'UTC' } },
    });
    const record = (day: number) => ({
      time: {
        year: 2026, month: 12, day, hour: 0,
      },
      input: {
        spaceHeating: 6, spaceCooling: 0, dhw: 2, swp: 0,
      },
      capacity: {
        spaceHeating: 20, spaceCooling: 0, dhw: 5, swp: 0,
      },
    });
    const showEnergy = device.showEnergy as (energy: unknown[], indoorId: number) => Promise<void>;
    // the first record of each list holds what came before it
    await showEnergy.call(device, [{ indoorId: 6996, monthly: [record(1), record(1)], daily: [record(1), record(15)] }], 6996);
    const recordTrends = device.recordTrends as (readings: unknown, time: number, today: string) => Promise<void>;
    const readings = {
      waterPressure: null,
      waterFlow: null,
      pumpSpeed: null,
      pumpRunning: null,
      outdoorTemperature: 5,
      compressorRunning: true,
      defrosting: false,
      backupHeater: false,
    };
    await recordTrends.call(device, readings, Date.now(), '2026-12-15');

    const { current } = device.trends as TrendState;
    assert.deepEqual([current?.heatingHeat, current?.heatingElectricity], [20, 6]);
  });
});

describe('a warning raised when the COP counted hot water', () => {
  const issues = {
    cop_trend: {
      check: 'cop_trend', severity: 'warning', since: 1, values: { cop: 2.5, reference: 3.5 },
    },
    pressure_drop: {
      check: 'pressure_drop', severity: 'problem', since: 1, values: {},
    },
  };

  async function started(trends: unknown) {
    // imported here, once the hook above is in place
    // eslint-disable-next-line node/no-unsupported-features/es-syntax
    const { default: HeatPumpDevice } = await import('../drivers/heatpump/device.js');
    const saved: unknown[] = [];
    const device = Object.create(HeatPumpDevice.prototype) as Record<string, unknown>;
    Object.assign(device, {
      ensureCapability: async () => {},
      getStoreValue: (key: string) => ({ health: issues, trends })[key] ?? null,
      setStoreValue: async (key: string, value: unknown) => {
        saved.push([key, Object.keys(value as object)]);
      },
      error: () => {},
    });
    const registerListeners = device.registerListeners as () => Promise<void>;
    await registerListeners.call(device);
    return { kept: Object.keys((device.health as HealthState).active), saved };
  }

  it('ends at the update, the other problems stay', async () => {
    const { kept, saved } = await started({ history: [{ day: '2026-12-14', heat: 57, electricity: 8 }] });
    assert.deepEqual(kept, ['pressure_drop']);
    assert.deepEqual(saved, [['health', ['pressure_drop']]]);
  });

  it('stays when it was raised on space heating alone', async () => {
    const { kept, saved } = await started({ history: [{ day: '2026-12-14', heatingHeat: 40, heatingElectricity: 10 }] });
    assert.deepEqual(kept.sort(), ['cop_trend', 'pressure_drop']);
    assert.deepEqual(saved, []);
  });
});
