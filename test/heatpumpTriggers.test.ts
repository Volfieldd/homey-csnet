import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { describe, it, type TestContext } from 'node:test';
import { OperationStatus, ZoneType } from '../lib/csnet/constants.js';
import { emptyCycleState } from '../lib/cycles.js';
import { emptyHealthState, type HealthState } from '../lib/health.js';
import { emptyTrendState } from '../lib/trends.js';
import { METRIC_UNITS } from '../lib/units.js';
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

describe('heat pump monitoring of hot water', () => {
  const MINUTE = 60_000;

  /**
   * What the monitoring has raised after two readings 121 min apart of a unit whose compressor
   * runs with a cold outlet probe (24 °C, return 52 °C, target 55 °C).
   */
  async function raised(context: TestContext, operationStatus: number, tankHeater: boolean): Promise<string[]> {
    // imported here, once the hook above is in place
    // eslint-disable-next-line node/no-unsupported-features/es-syntax
    const { default: HeatPumpDevice } = await import('../drivers/heatpump/device.js');
    const nothing = async () => {};
    const device = Object.create(HeatPumpDevice.prototype) as Record<string, unknown>;
    Object.assign(device, {
      health: { ...emptyHealthState(), cycles: emptyCycleState() },
      trends: emptyTrendState(),
      trendsSavedAt: 0,
      cyclesSavedAt: 0,
      getStore: () => ({ indoorId: 6996 }),
      getSettings: () => ({}),
      getName: () => 'Heat pump',
      hasCapability: () => false,
      getCapabilityValue: () => null,
      setStoreValue: nothing,
      setWarning: nothing,
      unsetWarning: nothing,
      log: () => {},
      error: () => {},
      show: nothing,
      showOptional: nothing,
      showComputed: nothing,
      showWater: nothing,
      change: nothing,
      showOptionalReadings: nothing,
      showAlarm: nothing,
      showEnergy: nothing,
      publishWidgetState: nothing,
      widgetState: () => ({}),
      homey: {
        __: (key: string) => key,
        i18n: { getLanguage: () => 'en' },
        clock: { getTimezone: () => 'Europe/Paris' },
        flow: { getDeviceTriggerCard: () => ({ trigger: nothing }) },
        notifications: { createNotification: nothing },
        app: { record: nothing, units: METRIC_UNITS, getService: () => ({ pollInterval: MINUTE }) },
      },
    });

    const devices = fixture('ha-yutaki-s/installation_devices.json') as {
      data: Array<{ lastComm: number; indoors: Array<{ heatingStatus: Record<string, number> }> }>;
    };
    const gateway = devices.data[0]!;
    const status = gateway.indoors[0]!.heatingStatus;
    Object.assign(status, { waterOutletTemp: 24, waterInletTemp: 52, waterTempSetting: 55 });
    // bit 7: the tank's electric heater
    if (tankHeater) status.systemStatus2Flags = (status.systemStatus2Flags ?? 0) + 128;
    const tank = {
      parentId: 6996, zoneType: ZoneType.DHW, operationStatus, onOff: 1, alarmCode: 0,
    };

    const applySnapshot = device.applySnapshot as (snapshot: unknown) => Promise<string | null>;
    for (let poll = 0; poll < 2; poll += 1) {
      gateway.lastComm = Date.now();
      await applySnapshot.call(device, { devices, elements: { zones: [tank] }, energy: null });
      context.mock.timers.tick(121 * MINUTE);
    }
    return Object.keys((device.health as HealthState).active).filter((check) => ['no_heat', 'slow_heating'].includes(check));
  }

  const start = { apis: ['Date' as const], now: Date.UTC(2026, 11, 16, 8, 0) };

  it('does not judge the heating water while the tank zone is heating', async (context) => {
    context.mock.timers.enable(start);
    assert.deepEqual(await raised(context, OperationStatus.DHW_ON, false), []);
  });

  it('still judges it otherwise, the tank heater running or not', async (context) => {
    context.mock.timers.enable(start);
    assert.deepEqual(await raised(context, OperationStatus.DHW_OFF, false), ['no_heat', 'slow_heating']);
    assert.deepEqual(await raised(context, OperationStatus.DHW_OFF, true), ['no_heat', 'slow_heating']);
  });
});
