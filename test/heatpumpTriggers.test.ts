import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { describe, it } from 'node:test';
import { fixture } from './helpers/fakeCsnet.js';

// the 'homey' module only exists on a Homey: the device classes need no more than these
const HOMEY = 'export default { Device: class {}, Driver: class {}, App: class {} };';
const STUB = `data:text/javascript,${encodeURIComponent(HOMEY)}`;
registerHooks({
  resolve: (specifier, context, next) => (specifier === 'homey' ? { url: STUB, shortCircuit: true } : next(specifier, context)),
});

describe('capability options', () => {
  // as on a Homey, for a device paired before the app set any
  it('are set on a capability that never had any', async () => {
    // eslint-disable-next-line node/no-unsupported-features/es-syntax
    const { default: HeatPumpDevice } = await import('../drivers/heatpump/device.js');
    const set: unknown[] = [];
    const device = Object.create(HeatPumpDevice.prototype) as Record<string, unknown>;
    Object.assign(device, {
      hasCapability: () => true,
      getCapabilityOptions: (id: string) => {
        throw new Error(`Invalid Capability: ${id}`);
      },
      setCapabilityOptions: async (id: string, options: unknown) => {
        set.push([id, options]);
      },
    });
    const ensureOptions = device.ensureOptions as (id: string, options: unknown) => Promise<void>;
    await ensureOptions.call(device, 'measure_water', { units: 'L/min' });
    assert.deepEqual(set, [['measure_water', { units: 'L/min' }]]);
  });
});

describe('heat pump reading Flow cards', () => {
  it('see the cycle figures computed in the same poll', async () => {
    // imported here, once the hook above is in place
    // eslint-disable-next-line node/no-unsupported-features/es-syntax
    const { default: HeatPumpDevice } = await import('../drivers/heatpump/device.js');
    const values = new Map<string, unknown>([['csnet_starts_per_hour', 2], ['csnet_run_duration', 7]]);
    const triggered: unknown[] = [];
    const nothing = async () => {};
    const device = Object.create(HeatPumpDevice.prototype) as Record<string, unknown>;
    Object.assign(device, {
      getStore: () => ({ indoorId: 6996 }),
      hasCapability: (id: string) => values.has(id),
      getCapabilityValue: (id: string) => values.get(id),
      homey: {
        flow: {
          getDeviceTriggerCard: (card: string) => ({
            trigger: async (_device: unknown, _tokens: unknown, state: { reading: string; previous: number; value: number }) => {
              if (card === 'heatpump_reading_changed') triggered.push([state.reading, state.previous, state.value]);
            },
          }),
        },
      },
      // the app's `app` getter reads homey.app
      show: nothing,
      showWater: nothing,
      change: nothing,
      showOptionalReadings: nothing,
      showAlarm: nothing,
      showEnergy: nothing,
      publishWidgetState: nothing,
      widgetState: () => ({}),
      watchHealth: async () => {
        values.set('csnet_starts_per_hour', 3);
        values.set('csnet_run_duration', 9);
      },
    });
    (device.homey as Record<string, unknown>).app = { record: nothing };

    const applySnapshot = device.applySnapshot as (snapshot: unknown) => Promise<string | null>;
    await applySnapshot.call(device, {
      devices: fixture('ha-yutaki-s/installation_devices.json'),
      elements: { zones: [] },
      energy: null,
    });

    assert.deepEqual(triggered, [['starts_per_hour', 2, 3], ['run_duration', 7, 9]]);
  });
});
