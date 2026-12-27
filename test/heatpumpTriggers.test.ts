import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { registerHooks } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  describe, it, mock, type TestContext,
} from 'node:test';
import { HistoryStore } from '../lib/history/store.js';
import { Journal } from '../lib/journal.js';
import { Maintenance } from '../lib/maintenance/maintenance.js';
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
        clock: { getTimezone: () => 'Europe/Paris' },
        flow: {
          getDeviceTriggerCard: (card: string) => ({
            trigger: async (_device: unknown, _tokens: unknown, state: { reading: string; previous: number; value: number }) => {
              if (card === 'heatpump_reading_changed') triggered.push([state.reading, state.previous, state.value]);
            },
          }),
        },
      },
      // the app's `app` getter reads homey.app
      currentValue: () => null,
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
    const folder = await mkdtemp(join(tmpdir(), 'csnet-hot-water-'));
    context.after(() => rm(folder, { recursive: true, force: true }));
    const settings = new Map<string, unknown>();
    const maintenance = new Maintenance({
      host: {
        settings: {
          get: (key) => settings.get(key), set: (key, value) => settings.set(key, value), unset: (key) => settings.delete(key),
        },
        units: () => [{
          id: 6996, name: 'Heat pump', unitModel: 1, ouCapacityCode: 40,
        }],
        t: (key: string) => key,
        language: () => 'en',
        timeZone: () => 'Europe/Paris',
        appVersion: () => '1.0.0',
        displayUnits: () => METRIC_UNITS,
        now: () => Date.now(),
        pollIntervalMs: () => MINUTE,
        error: (message, err) => assert.fail(`${message} ${err as string}`),
      },
      journal: new Journal(join(folder, 'journal')),
      history: new HistoryStore(join(folder, 'history')),
      createReports: () => ({}) as never,
    });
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
        app: {
          // the two readings are one series only with a reading interval as long as the time between them
          maintenance, pollInterval: 121 * MINUTE, record: nothing, units: METRIC_UNITS, getService: () => ({ pollInterval: MINUTE }),
        },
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

interface Fake {
  [key: string]: unknown;
  registerListeners(): Promise<void>;
  applySnapshot(snapshot: unknown): Promise<string | null>;
  forgetMonitoring(): Promise<void>;
}

describe('a whole reading of the heat pump', () => {
  it('logs what it finds, notifies it, keeps the reading and survives a restart', async (context) => {
    // eslint-disable-next-line node/no-unsupported-features/es-syntax
    const { default: HeatPumpDevice } = await import('../drivers/heatpump/device.js');
    const folder = await mkdtemp(join(tmpdir(), 'csnet-device-'));
    context.after(() => rm(folder, { recursive: true, force: true }));
    const settings = new Map<string, unknown>([['journal', true]]);
    const store = new Map<string, unknown>();
    const capabilities = new Map<string, unknown>();
    const notifications: string[] = [];
    const triggered: string[] = [];
    let now = Date.parse('2026-01-15T08:00:00Z');
    mock.timers.enable({ apis: ['Date'], now });
    context.after(() => mock.timers.reset());

    const t = (key: string) => key;
    const journal = new Journal(join(folder, 'journal'));
    const maintenance = new Maintenance({
      host: {
        settings: {
          get: (key) => settings.get(key), set: (key, value) => settings.set(key, value), unset: (key) => settings.delete(key),
        },
        units: () => [{
          id: 6996, name: 'Heat pump', unitModel: 1, ouCapacityCode: 40,
        }],
        t,
        language: () => 'en',
        timeZone: () => 'Europe/Paris',
        appVersion: () => '1.0.0',
        displayUnits: () => METRIC_UNITS,
        now: () => Date.now(),
        pollIntervalMs: () => 60_000,
        error: (message, err) => assert.fail(`${message} ${err as string}`),
      },
      journal,
      history: new HistoryStore(join(folder, 'history')),
      createReports: () => ({}) as never,
    });
    const app = {
      maintenance, pollInterval: 60_000, hasCredentials: false, units: METRIC_UNITS, record: maintenance.record.bind(maintenance),
    };

    const start = async () => {
      const device = new (HeatPumpDevice as unknown as new () => Fake)();
      Object.assign(device, {
        getStore: () => ({ indoorId: 6996 }),
        getStoreValue: (key: string) => store.get(key) ?? null,
        setStoreValue: async (key: string, value: unknown) => store.set(key, JSON.parse(JSON.stringify(value))),
        unsetStoreValue: async (key: string) => store.delete(key),
        hasCapability: (id: string) => capabilities.has(id),
        addCapability: async (id: string) => capabilities.set(id, null),
        removeCapability: async (id: string) => capabilities.delete(id),
        getCapabilityValue: (id: string) => capabilities.get(id) ?? null,
        setCapabilityValue: async (id: string, value: unknown) => capabilities.set(id, value),
        getCapabilityOptions: () => ({}),
        setCapabilityOptions: async () => {},
        getSettings: () => ({}),
        getName: () => 'Heat pump',
        getId: () => 'device',
        getAvailable: () => true,
        setWarning: async () => {},
        unsetWarning: async () => {},
        log: () => {},
        error: (...args: unknown[]) => assert.fail(args.join(' ')),
        homey: {
          app,
          __: t,
          i18n: { getLanguage: () => 'en' },
          clock: { getTimezone: () => 'Europe/Paris' },
          api: { realtime: async () => {} },
          flow: { getDeviceTriggerCard: (card: string) => ({ trigger: async () => triggered.push(card) }) },
          notifications: { createNotification: async ({ excerpt }: { excerpt: string }) => notifications.push(excerpt) },
        },
      });
      for (const id of ['alarm_generic', 'csnet_alarm_code']) capabilities.set(id, capabilities.get(id) ?? null);
      await device.registerListeners();
      return device;
    };

    const installation = fixture('ha-yutaki-s/installation_devices.json') as { data: { lastComm: number; indoors: {
      id: number; heatingStatus: Record<string, unknown>;
    }[] }[] };
    const indoor = installation.data.flatMap((item) => item.indoors).find((item) => item.id === 6996)!;
    // 0.6 bar, and an alarm 70
    indoor.heatingStatus.waterPressure = 30;
    indoor.heatingStatus.alarmNumber = 70;
    const read = async (device: Fake, minute: number) => {
      mock.timers.setTime(now + minute * 60_000);
      for (const item of installation.data) item.lastComm = Date.now();
      await device.applySnapshot({
        devices: installation, devicesAt: Date.now(), at: Date.now(), elements: { zones: [] }, energy: null,
      });
    };

    const device = await start();
    for (let minute = 0; minute <= 3; minute += 1) await read(device, minute);
    assert.deepEqual(maintenance.data.eventsOf(6996).map((event) => [event.code, event.level]).sort(), [['alarm:70', 1], ['pressure_low', 2]]);
    assert.equal(notifications.length, 2);
    assert.ok(triggered.includes('heatpump_health_problem'));
    assert.equal(capabilities.get('csnet_health'), 'problem');
    assert.equal((await journal.days()).length, 1);
    assert.equal(maintenance.events({ unit: '6996' }).length, 2);

    // restarted: nothing is notified twice, and the alarm that goes ends its event
    const again = await start();
    now += 4 * 60_000;
    indoor.heatingStatus.alarmNumber = 0;
    for (let minute = 0; minute <= 1; minute += 1) await read(again, minute);
    assert.equal(maintenance.data.eventsOf(6996).find((event) => event.code === 'alarm:70')?.state, 'RESOLVED');
    // the end is told once it has lasted
    assert.deepEqual(notifications.slice(2), []);
    for (let minute = 2; minute <= 17; minute += 1) await read(again, minute);
    assert.deepEqual(notifications.slice(2), ['health.notify.resolved']);

    // CSNet losing the cloud shows no alarm on the device, but the log has it
    indoor.heatingStatus.alarmNumber = -1;
    await read(again, 18);
    assert.equal(capabilities.get('alarm_generic'), false);
    assert.equal(maintenance.data.eventsOf(6996).find((event) => event.code === 'alarm:-1')?.level, 4);

    // the data deleted: the monitoring's memory goes with it
    assert.ok(store.size > 0);
    await again.forgetMonitoring();
    assert.deepEqual([...store.keys()], []);
  });
});

describe('heating curve text', () => {
  it('writes its decimals as the report does, also for a language the app does not speak', async () => {
    // eslint-disable-next-line node/no-unsupported-features/es-syntax
    const { default: HeatPumpDevice } = await import('../drivers/heatpump/device.js');
    for (const [language, expected] of [['en', '40.5'], ['sv', '40.5'], ['fr', '40,5'], ['de', '40,5']] as const) {
      let shown = '';
      const device = Object.create(HeatPumpDevice.prototype) as Record<string, unknown>;
      Object.defineProperty(device, 'units', { value: METRIC_UNITS });
      Object.assign(device, {
        homey: { __: (key: string) => key, i18n: { getLanguage: () => language } },
        showOptional: async () => false,
        show: async (_id: string, value: string) => {
          shown = value;
        },
      });
      const showCurve = device.showCurve as (...args: unknown[]) => Promise<void>;
      await showCurve.call(device, 'csnet_curve', { type: 'fixed', fixed: 40.5, ecoOffset: 0 }, true);
      assert.ok(shown.includes(expected), `${language}: ${shown}`);
    }
  });
});
