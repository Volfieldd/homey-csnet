import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  activeIssues, checkHealth, DEFAULT_HEALTH_SETTINGS, emptyHealthState, healthSettings, healthStatus,
  pressureReference, storedIssues,
  type HealthResult, type HealthSample, type HealthSettings, type HealthState,
} from '../lib/health.js';

const MINUTE = 60_000;
const START = Date.UTC(2026, 11, 16, 8, 0);

/** A healthy unit heating, as read on 16 December 2026. */
function sample(minute: number, change: Partial<HealthSample> = {}): HealthSample {
  const time = START + minute * MINUTE;
  return {
    time,
    lastContact: time - MINUTE,
    pressure: 1.32,
    flow: 18.3,
    pumpRunning: true,
    compressorRunning: true,
    defrosting: false,
    cooling: false,
    waterOut: 39,
    waterIn: 32,
    waterTarget: 36,
    ...change,
  };
}

/** Run one poll a minute from `from` to `to` (included), and gather what was raised and resolved. */
function run(
  state: HealthState,
  from: number,
  to: number,
  change: Partial<HealthSample> | ((minute: number) => Partial<HealthSample>) = {},
  settings: HealthSettings = DEFAULT_HEALTH_SETTINGS,
): HealthResult {
  let current = state;
  const raised: HealthResult['raised'] = [];
  const resolved: HealthResult['resolved'] = [];
  for (let minute = from; minute <= to; minute += 1) {
    const result = checkHealth(current, sample(minute, typeof change === 'function' ? change(minute) : change), settings);
    current = result.state;
    raised.push(...result.raised);
    resolved.push(...result.resolved);
  }
  return { state: current, raised, resolved };
}

const checks = (issues: HealthResult['raised']) => issues.map((issue) => issue.check);

/** The tank being heated: the heating circuit's outlet probe stands in idle, cold water. */
const hotWater = {
  dhw: true, toTank: true, waterOut: 24, waterIn: 52, waterTarget: 55,
};

describe('checkHealth', () => {
  it('finds nothing wrong with a healthy unit', () => {
    const result = run(emptyHealthState(), 0, 240);
    assert.deepEqual(result.raised, []);
    assert.equal(healthStatus(result.state.active), 'ok');
  });

  it('raises a low pressure after 5 minutes, and ends it once refilled', () => {
    let result = run(emptyHealthState(), 0, 4, { pressure: 0.8 });
    assert.deepEqual(result.raised, [], 'not before 5 minutes');
    result = run(result.state, 5, 5, { pressure: 0.8 });
    assert.deepEqual(checks(result.raised), ['pressure_low']);
    assert.deepEqual(result.raised[0]?.values, { pressure: 0.8, min: 1 });
    assert.equal(result.raised[0]?.severity, 'problem');
    assert.equal(healthStatus(result.state.active), 'problem');

    result = run(result.state, 6, 10, { pressure: 1.02 });
    assert.deepEqual(result.resolved, [], 'just above the minimum is not enough');
    result = run(result.state, 11, 11, { pressure: 1.4 });
    assert.deepEqual(checks(result.resolved), ['pressure_low']);
    assert.equal(healthStatus(result.state.active), 'ok');
  });

  it('forgets an anomaly that does not last', () => {
    let result = run(emptyHealthState(), 0, 3, { pressure: 0.8 });
    result = run(result.state, 4, 4);
    result = run(result.state, 5, 9, { pressure: 0.8 });
    assert.deepEqual(result.raised, [], 'the 5 minutes start again');
  });

  it('raises a high pressure as a warning', () => {
    const result = run(emptyHealthState(), 0, 10, { pressure: 2.8 });
    assert.deepEqual(checks(result.raised), ['pressure_high']);
    assert.equal(result.raised[0]?.severity, 'warning');
    assert.equal(healthStatus(result.state.active), 'warning');
  });

  it('raises a fast pressure drop at the same water temperature, until the pressure is back', () => {
    let result = run(emptyHealthState(), 0, 90);
    result = run(result.state, 91, 99, { pressure: 1.1 });
    assert.deepEqual(result.raised, [], 'not before 10 minutes');
    result = run(result.state, 100, 101, { pressure: 1.1 });
    assert.deepEqual(checks(result.raised), ['pressure_drop']);
    assert.deepEqual(result.raised[0]?.values, { pressure: 1.1, reference: 1.32, drop: 0.22 });

    result = run(result.state, 102, 400, { pressure: 1.1 });
    assert.deepEqual(result.resolved, [], 'still low hours later');
    assert.equal(result.state.active.pressure_drop?.values.reference, 1.32);
    result = run(result.state, 401, 401, { pressure: 1.3 });
    assert.deepEqual(checks(result.resolved), ['pressure_drop']);
  });

  it('does not take water cooling down for a leak', () => {
    // hot water at 1.32 bar, then 15 °C cooler at 1.12 bar: expansion, not a leak
    let result = run(emptyHealthState(), 0, 90, { waterIn: 45 });
    result = run(result.state, 91, 150, { waterIn: 30, waterOut: 31, pressure: 1.12 });
    assert.deepEqual(result.raised, []);
  });

  it('waits for an hour of pressures before looking for a drop', () => {
    const { state } = run(emptyHealthState(), 0, 30);
    assert.equal(pressureReference(state, sample(31)), null);
    const result = run(state, 31, 45, { pressure: 0.9 });
    assert.deepEqual(checks(result.raised), ['pressure_low'], 'only the low pressure');
  });

  it('raises poor circulation while the pump runs, not when it stops', () => {
    let result = run(emptyHealthState(), 0, 10, { flow: 1.7 });
    assert.deepEqual(checks(result.raised), ['circulation']);
    result = run(emptyHealthState(), 0, 10, { flow: 0, pumpRunning: false, compressorRunning: false });
    assert.deepEqual(result.raised, []);
    result = run(emptyHealthState(), 0, 10, { flow: 1.7, pumpRunning: null, compressorRunning: true });
    assert.deepEqual(checks(result.raised), ['circulation'], 'the compressor tells when there are no flags');
  });

  it('raises a compressor that runs without making heat, after 45 minutes', () => {
    let result = run(emptyHealthState(), 0, 44, { waterOut: 32.5, waterIn: 32 });
    assert.deepEqual(result.raised, []);
    result = run(result.state, 45, 45, { waterOut: 32.5, waterIn: 32 });
    assert.deepEqual(checks(result.raised), ['no_heat']);
    assert.deepEqual(result.raised[0]?.values, { delta: 0.5, minutes: 45 });

    result = run(result.state, 46, 60, { compressorRunning: false, waterOut: 32, waterIn: 32 });
    assert.deepEqual(result.resolved, [], 'a stop proves nothing');
    result = run(result.state, 61, 61);
    assert.deepEqual(checks(result.resolved), ['no_heat']);
  });

  it('does not count defrosting or cooling as heating', () => {
    let result = run(emptyHealthState(), 0, 120, { waterOut: 30, waterIn: 32, defrosting: true });
    // two hours of defrost is a fault of its own, but not "no heat"
    assert.deepEqual(checks(result.raised), ['defrost_long']);
    result = run(emptyHealthState(), 0, 200, {
      cooling: true, waterOut: 12, waterIn: 15, waterTarget: 18,
    });
    assert.deepEqual(result.raised, []);
  });

  it('warns when the water stays far below its target for 2 hours', () => {
    let result = run(emptyHealthState(), 0, 119, { waterOut: 28, waterIn: 25, waterTarget: 36 });
    assert.deepEqual(result.raised, []);
    result = run(result.state, 120, 120, { waterOut: 28, waterIn: 25, waterTarget: 36 });
    assert.deepEqual(checks(result.raised), ['slow_heating']);
    assert.deepEqual(result.raised[0]?.values, { temperature: 28, target: 36, hours: 2 });
    result = run(result.state, 121, 121, { waterOut: 35, waterIn: 30, waterTarget: 36 });
    assert.deepEqual(checks(result.resolved), ['slow_heating']);
  });

  it('does not take a long hot water run for a lack of heat', () => {
    assert.deepEqual(run(emptyHealthState(), 0, 200, hotWater).raised, []);
  });

  it('starts the delays again after hot water', () => {
    // a moment without heat, an hour of hot water, then a few minutes with the outlet probe still cold
    const moments = (minute: number) => {
      if (minute < 2) return { waterOut: 32.5, waterIn: 32 };
      if (minute < 62) return hotWater;
      return minute < 65 ? { waterOut: 24, waterIn: 45 } : {};
    };
    assert.deepEqual(run(emptyHealthState(), 0, 100, moments).raised, []);
    // under the target before and after two hours of hot water: not two hours of it in a row
    const underTarget = (minute: number) => (minute > 10 && minute <= 130 ? hotWater : { waterOut: 28, waterIn: 25 });
    assert.deepEqual(run(emptyHealthState(), 0, 200, underTarget).raised, []);
  });

  it('keeps a problem of the heating circuit through hot water', () => {
    // as on a unit whose outlet probe reads the hot water
    const warmProbe = { ...hotWater, waterOut: 57 };
    let result = run(emptyHealthState(), 0, 45, { waterOut: 32.5, waterIn: 32 });
    assert.deepEqual(checks(result.raised), ['no_heat']);
    result = run(result.state, 46, 90, warmProbe);
    assert.deepEqual(result.resolved, []);
    result = run(result.state, 91, 91);
    assert.deepEqual(checks(result.resolved), ['no_heat']);
  });

  it('starts the 2 hours again after the compressor stops', () => {
    let result = run(emptyHealthState(), 0, 100, { waterOut: 28, waterIn: 25 });
    result = run(result.state, 101, 110, { compressorRunning: false });
    result = run(result.state, 111, 200, { waterOut: 28, waterIn: 25 });
    assert.deepEqual(result.raised, []);
  });

  it('warns about short cycles: more starts in an hour than allowed', () => {
    // 10 minutes on, 2 off: 5 starts an hour, allowed
    const cycle = (on: number, off: number) => (minute: number) => ({ compressorRunning: minute % (on + off) < on });
    let result = run(emptyHealthState(), 0, 180, cycle(10, 2));
    assert.deepEqual(result.raised, []);
    // 3 on, 3 off: 10 starts an hour
    result = run(result.state, 181, 260, cycle(3, 3));
    assert.deepEqual(checks(result.raised), ['short_cycling']);
    assert.equal(result.raised[0]?.values.limit, 6);
    result = run(result.state, 261, 400, cycle(30, 10));
    assert.deepEqual(checks(result.resolved), ['short_cycling']);
  });

  it('does not end short cycling before it has counted a whole hour', () => {
    const cycle = (minute: number) => ({ compressorRunning: minute % 4 < 2 });
    let result = run(emptyHealthState(), 0, 60, cycle);
    assert.deepEqual(checks(result.raised), ['short_cycling']);
    const raisedWith = result.state.active.short_cycling?.values.starts;
    assert.ok(Number(raisedWith) > 6);
    const restarted = { ...emptyHealthState(), active: result.state.active };
    result = run(restarted, 61, 100);
    assert.deepEqual(result.resolved, [], 'counting again after a restart');
    assert.equal(result.state.active.short_cycling?.values.starts, raisedWith, 'keeps the count that raised it');
    result = run(result.state, 101, 125);
    assert.deepEqual(checks(result.resolved), ['short_cycling']);
  });

  it('does not count the restarts made for hot water or after a defrost', () => {
    // 3 on, 3 off, but every run is for the tank
    const tank = (minute: number) => ({ compressorRunning: minute % 6 < 3, dhw: minute % 6 < 3 });
    assert.deepEqual(run(emptyHealthState(), 0, 120, tank).raised, []);
    const defrost = (minute: number) => ({ compressorRunning: minute % 6 >= 3, defrosting: minute % 6 < 3 });
    assert.ok(!checks(run(emptyHealthState(), 0, 120, defrost).raised).includes('short_cycling'));
  });

  it('raises a silent unit and judges nothing else on its old values', () => {
    // CSNet last heard from the unit 31 minutes before the first poll; its pressure looks low
    const result = run(emptyHealthState(), 0, 20, { lastContact: START - 31 * MINUTE, pressure: 0.5 });
    assert.deepEqual(checks(result.raised), ['unit_silent']);
    assert.ok((result.raised[0]?.values.minutes ?? 0) >= 31);
    const back = run(result.state, 21, 21);
    assert.deepEqual(checks(back.resolved), ['unit_silent']);
  });

  it('skips a check that is turned off, and drops it without a "resolved" event', () => {
    const off: HealthSettings = {
      ...DEFAULT_HEALTH_SETTINGS,
      enabled: { ...DEFAULT_HEALTH_SETTINGS.enabled, pressure_low: false },
    };
    let result = run(emptyHealthState(), 0, 10, { pressure: 0.8 }, off);
    assert.deepEqual(result.raised, []);
    result = run(emptyHealthState(), 0, 10, { pressure: 0.8 });
    result = run(result.state, 11, 11, { pressure: 0.8 }, off);
    assert.deepEqual(result.resolved, []);
    assert.deepEqual(result.state.active, {});
  });

  it('cannot tell without readings', () => {
    const unknown = {
      lastContact: null, pressure: null, flow: null, pumpRunning: null, compressorRunning: null, defrosting: null, waterOut: null, waterIn: null, waterTarget: null,
    };
    const result = run(emptyHealthState(), 0, 200, unknown);
    assert.deepEqual(result.raised, []);
  });
});

describe('health summary', () => {
  it('lists problems before warnings', () => {
    const result = run(emptyHealthState(), 0, 10, { pressure: 2.8, flow: 0 });
    assert.deepEqual(activeIssues(result.state.active).map((issue) => issue.check), ['circulation', 'pressure_high']);
    assert.equal(healthStatus(result.state.active), 'problem');
  });

  it('reads problems back from the store, leaving out anything malformed', () => {
    const active = storedIssues({
      pressure_low: { since: 5, values: { pressure: 0.8, min: 'x' }, severity: 'warning' },
      no_heat: { since: 'yesterday' },
      circulation: { since: 7 },
      unknown: { since: 1 },
      short_cycling: 'yes',
    });
    assert.deepEqual(active, {
      pressure_low: {
        check: 'pressure_low', severity: 'problem', since: 5, values: { pressure: 0.8 },
      },
      circulation: {
        check: 'circulation', severity: 'problem', since: 7, values: {},
      },
    });
    assert.deepEqual(storedIssues(null), {});
  });

  it('reads the settings, with defaults for what is missing or wrong', () => {
    assert.deepEqual(healthSettings({}), DEFAULT_HEALTH_SETTINGS);
    const settings = healthSettings({
      health_pressure_min: 0.8, health_pressure_max: 'high', health_flow_min: -3, health_pressure: false, health_short_cycling: false,
    });
    assert.equal(settings.pressureMin, 0.8);
    assert.equal(settings.pressureMax, 2.5);
    assert.equal(settings.flowMin, 5);
    assert.equal(settings.enabled.pressure_low, false);
    assert.equal(settings.enabled.pressure_drop, false);
    assert.equal(settings.enabled.short_cycling, false);
    assert.equal(settings.enabled.no_heat, true);
  });
});

describe('checkHealth: compressor, defrosts, backup heater', () => {
  it('warns when the discharge stays over its limit for 10 minutes, and ends 5 °C under it', () => {
    let result = run(emptyHealthState(), 0, 9, { discharge: 104 });
    assert.deepEqual(result.raised, []);
    result = run(result.state, 10, 10, { discharge: 104 });
    assert.deepEqual(checks(result.raised), ['discharge_high']);
    assert.deepEqual(result.raised[0]?.values, { temperature: 104, max: 100 });
    result = run(result.state, 11, 20, { discharge: 97 });
    assert.deepEqual(result.resolved, []);
    result = run(result.state, 21, 21, { discharge: 94 });
    assert.deepEqual(checks(result.resolved), ['discharge_high']);
  });

  it('warns about a defrost longer than 15 minutes, once', () => {
    let result = run(emptyHealthState(), 0, 30);
    result = run(result.state, 31, 46, { defrosting: true });
    assert.deepEqual(result.raised, [], '15 minutes is still fine');
    result = run(result.state, 47, 47, { defrosting: true });
    assert.deepEqual(checks(result.raised), ['defrost_long']);
    result = run(result.state, 48, 60, { defrosting: true });
    assert.deepEqual(result.raised, []);
    // over once no long defrost has been seen for 3 hours
    result = run(result.state, 61, 200);
    assert.deepEqual(result.resolved, []);
    result = run(result.state, 201, 250);
    assert.deepEqual(checks(result.resolved), ['defrost_long']);
  });

  it('accepts normal defrosts, warns when they come too often', () => {
    // a 5-minute defrost every 40 minutes: 3 in 2 hours
    let result = run(emptyHealthState(), 0, 240, (minute) => ({ defrosting: minute % 40 >= 35 }));
    assert.deepEqual(result.raised, []);
    // one every 20 minutes: 6 in 2 hours
    result = run(result.state, 241, 400, (minute) => ({ defrosting: minute % 20 >= 17 }));
    assert.deepEqual(checks(result.raised), ['defrost_frequent']);
    assert.equal(result.raised[0]?.values.limit, 4);
    result = run(result.state, 401, 600);
    assert.deepEqual(checks(result.resolved), ['defrost_frequent']);
  });

  it('warns when the backup heater runs an hour in mild weather only', () => {
    let result = run(emptyHealthState(), 0, 120, { backupHeater: true, outdoor: -8 });
    assert.deepEqual(result.raised, []);
    result = run(emptyHealthState(), 0, 60, { backupHeater: true, outdoor: 9 });
    assert.deepEqual(checks(result.raised), ['backup_heater']);
    assert.deepEqual(result.raised[0]?.values, { outdoor: 9, min: 5, minutes: 60 });
    result = run(result.state, 61, 61, { backupHeater: false, outdoor: 9 });
    assert.deepEqual(checks(result.resolved), ['backup_heater']);
  });

  it('looks for a refrigerant shortage only when asked, on a steady run', () => {
    const short = {
      discharge: 92, waterOut: 38, outdoor: 5, evaporator: -12,
    };
    const asked: HealthSettings = { ...DEFAULT_HEALTH_SETTINGS, enabled: { ...DEFAULT_HEALTH_SETTINGS.enabled, refrigerant: true } };
    let result = run(emptyHealthState(), 0, 120, short);
    assert.deepEqual(result.raised, [], 'off by default');
    // 15 minutes to settle, then an hour
    result = run(emptyHealthState(), 0, 74, short, asked);
    assert.deepEqual(result.raised, []);
    result = run(result.state, 75, 75, short, asked);
    assert.deepEqual(checks(result.raised), ['refrigerant']);
    assert.deepEqual(result.raised[0]?.values, {
      discharge: 92, water: 38, dischargeGap: 54, evaporator: -12, outdoor: 5, evaporatorGap: 17,
    });
    result = run(result.state, 76, 76, {
      discharge: 70, waterOut: 38, outdoor: 5, evaporator: -1,
    }, asked);
    assert.deepEqual(checks(result.resolved), ['refrigerant']);
  });

  it('does not look for a refrigerant shortage while the tank is heated', () => {
    const asked: HealthSettings = { ...DEFAULT_HEALTH_SETTINGS, enabled: { ...DEFAULT_HEALTH_SETTINGS.enabled, refrigerant: true } };
    // a cold day: the coil well under the air, the gas hot for the cold probe
    const cold = {
      ...hotWater, discharge: 80, outdoor: -2, evaporator: -18,
    };
    assert.deepEqual(run(emptyHealthState(), 0, 200, cold, asked).raised, []);
  });

  it('does not take a healthy run for a refrigerant shortage', () => {
    const asked: HealthSettings = { ...DEFAULT_HEALTH_SETTINGS, enabled: { ...DEFAULT_HEALTH_SETTINGS.enabled, refrigerant: true } };
    // real readings, 16 December 2026: discharge 66 °C, water 39 °C, coil 4 °C at 7 °C
    const result = run(emptyHealthState(), 0, 300, { discharge: 66, outdoor: 7, evaporator: 4 }, asked);
    assert.deepEqual(result.raised, []);
  });

  it('reads the new settings, with the refrigerant check off unless ticked', () => {
    const settings = healthSettings({ health_compressor: false, health_discharge_max: 90, health_backup_outdoor: -2 });
    assert.equal(settings.enabled.discharge_high, false);
    assert.equal(settings.enabled.defrost_frequent, false);
    assert.equal(settings.enabled.refrigerant, false);
    assert.equal(settings.dischargeMax, 90);
    assert.equal(settings.backupOutdoorMin, -2);
    assert.equal(healthSettings({ health_refrigerant: true }).enabled.refrigerant, true);
    assert.equal(healthSettings({ health_trends: false }).enabled.cop_trend, false);
    assert.equal(healthSettings({ health_discharge_max: 500 }).dischargeMax, 100);
  });

  it('raises a trend from the days given with the sample', () => {
    const history = Array.from({ length: 10 }, (_, index) => ({
      day: `2026-12-${String(6 + index).padStart(2, '0')}`,
      pressureLow: 1.6 - index * 0.03,
      flowAtFullSpeed: null,
      outdoor: null,
      compressorMinutes: 0,
      starts: 0,
      defrosts: 0,
      defrostMinutes: 0,
      backupMinutes: 0,
      heat: null,
      electricity: null,
    }));
    const result = run(emptyHealthState(), 0, 0, { history, today: '2026-12-16' });
    assert.deepEqual(checks(result.raised), ['pressure_trend']);
    assert.equal(result.raised[0]?.values.perWeek, 0.21);
    // 1.33 bar now, 0.03 bar a day: 1 bar in 11 days
    assert.equal(result.raised[0]?.values.days, 11);
  });
});
