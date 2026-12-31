import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  activeIssues, checkHealth, DEFAULT_HEALTH_SETTINGS, emptyHealthState, healthSettings, healthStatus,
  pressureReference, storedIssues, RULE_REFERENCES, HEALTH_CHECKS, healthMemory, isUnitSilent,
  observableStartsPerHour, storedHealthMemory,
  type HealthResult, type HealthSample, type HealthSettings, type HealthState,
} from '../lib/health.js';
import { referenceById } from '../lib/manufacturer/references.js';
import type { ModelProfile } from '../lib/manufacturer/types.js';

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
  step = 1,
): HealthResult {
  let current = state;
  const all: Omit<HealthResult, 'state'> = {
    raised: [], resolved: [], aggravated: [], observed: [], observationsEnded: [], measured: [], met: [], candidates: [], pending: [], fresh: true,
  };
  for (let minute = from; minute <= to; minute += step) {
    const result = checkHealth(current, sample(minute, typeof change === 'function' ? change(minute) : change), settings);
    current = result.state;
    all.raised.push(...result.raised);
    all.resolved.push(...result.resolved);
    all.aggravated.push(...result.aggravated);
    all.observed.push(...result.observed);
    all.observationsEnded.push(...result.observationsEnded);
    all.measured = result.measured;
    all.met = result.met;
    all.candidates = result.candidates;
    all.pending = result.pending;
    all.fresh = result.fresh;
  }
  return { state: current, ...all };
}

const checks = (issues: HealthResult['raised']) => issues.map((issue) => issue.check);
/** Every check raised or observed. */
const seenChecks = (result: HealthResult) => checks([...result.raised, ...result.observed]);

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

  it('raises a low pressure on two readings a minute apart, and ends it once refilled for 5 minutes', () => {
    let result = run(emptyHealthState(), 0, 0, { pressure: 0.8 });
    assert.deepEqual(result.raised, [], 'not on one reading');
    result = run(result.state, 1, 1, { pressure: 0.8 });
    assert.deepEqual(checks(result.raised), ['pressure_low']);
    assert.deepEqual(result.raised[0]?.values, { pressure: 0.8, min: 1 });
    assert.equal(result.raised[0]?.severity, 'problem');
    assert.equal(result.raised[0]?.level, 2);
    assert.equal(healthStatus(result.state.active), 'problem');

    result = run(result.state, 6, 10, { pressure: 1.02 });
    assert.deepEqual(result.resolved, [], 'just above the minimum is not enough');
    result = run(result.state, 11, 15, { pressure: 1.4 });
    assert.deepEqual(result.resolved, [], 'back for 5 minutes first');
    result = run(result.state, 16, 16, { pressure: 1.4 });
    assert.deepEqual(checks(result.resolved), ['pressure_low']);
    assert.equal(healthStatus(result.state.active), 'ok');
  });

  it('forgets an anomaly that does not last', () => {
    let result = run(emptyHealthState(), 0, 0, { pressure: 0.8 });
    result = run(result.state, 1, 1);
    result = run(result.state, 2, 2, { pressure: 0.8 });
    assert.deepEqual(result.raised, [], 'the confirmation starts again');
  });

  it('keeps a pressure over the maximum of the settings as an observation', () => {
    let result = run(emptyHealthState(), 0, 9, { pressure: 2.8 });
    assert.deepEqual(result.observed, []);
    result = run(result.state, 10, 10, { pressure: 2.8 });
    assert.deepEqual(checks(result.observed), ['pressure_high']);
    assert.equal(result.observed[0]?.level, 4);
    assert.deepEqual(result.raised, []);
    assert.equal(healthStatus(result.state.active), 'ok');
    result = run(result.state, 11, 21, { pressure: 2.2 });
    assert.deepEqual(checks(result.observationsEnded), ['pressure_high']);
  });

  it('signals 3 bar at once, confirms it a minute later, with hysteresis and a return duration', () => {
    let result = run(emptyHealthState(), 0, 0, { pressure: 3 });
    assert.deepEqual(checks(result.raised), ['pressure_high']);
    assert.equal(result.raised[0]?.level, 2);
    assert.equal(result.raised[0]?.confidence, 'medium');
    result = run(result.state, 1, 1, { pressure: 3.02 });
    assert.equal(result.state.active.pressure_high?.confidence, 'high');
    assert.equal(result.state.active.pressure_high?.values.confirmed, 1);
    result = run(result.state, 2, 30, { pressure: 2.96 });
    assert.deepEqual(result.resolved, [], 'within the hysteresis');
    result = run(result.state, 31, 40, { pressure: 2.8 });
    assert.deepEqual(result.resolved, []);
    result = run(result.state, 41, 41, { pressure: 2.8 });
    assert.deepEqual(checks(result.resolved), ['pressure_high']);
  });

  it('observes a fall of 0.2 bar, and closes it as stabilised after an hour of still pressure', () => {
    let result = run(emptyHealthState(), 0, 90);
    result = run(result.state, 91, 94, { pressure: 1.1 });
    assert.deepEqual(result.observed, [], 'the median of 10 minutes has not fallen yet');
    result = run(result.state, 95, 100, { pressure: 1.1 });
    assert.deepEqual(checks(result.observed), ['pressure_drop']);
    assert.deepEqual(result.observed[0]?.values, { pressure: 1.1, reference: 1.32, drop: 0.22 });
    assert.deepEqual(result.raised, [], 'level 4 is history only');

    result = run(result.state, 101, 150, { pressure: 1.1 });
    assert.deepEqual(result.observationsEnded, []);
    result = run(result.state, 151, 151, { pressure: 1.1 });
    assert.equal(result.observationsEnded[0]?.resolution, 'stabilised');
    assert.equal(result.state.episodes.pressure_drop?.length, 1, 'kept in the history');
    result = run(result.state, 152, 400, { pressure: 1.1 });
    assert.deepEqual(result.observed, [], 'the reference was rebuilt');
  });

  it('closes a fall as recovered when the pressure comes back', () => {
    let result = run(emptyHealthState(), 0, 90);
    result = run(result.state, 91, 100, { pressure: 1.1 });
    result = run(result.state, 101, 112, { pressure: 1.3 });
    assert.equal(result.observationsEnded[0]?.resolution, 'recovered');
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
    assert.deepEqual(seenChecks(result), ['pressure_low'], 'only the low pressure');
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
    // two hours of defrost is worth noting, but is not "no heat"
    assert.deepEqual(seenChecks(result), ['defrost_long']);
    result = run(emptyHealthState(), 0, 200, {
      cooling: true, waterOut: 12, waterIn: 15, waterTarget: 18,
    });
    assert.deepEqual(seenChecks(result), []);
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

  it('observes a silent unit at 30 minutes, raises the loss at 2 hours, judges nothing on old values', () => {
    // CSNet last heard from the unit 31 minutes before the first poll; its pressure looks low
    const silent = { lastContact: START - 31 * MINUTE, pressure: 0.5 };
    let result = run(emptyHealthState(), 0, 20, silent);
    assert.deepEqual(checks(result.observed), ['unit_silent']);
    assert.deepEqual(result.raised, []);
    assert.equal(isUnitSilent(result.state), true);
    assert.equal(result.fresh, false);
    result = run(result.state, 21, 89, silent);
    assert.deepEqual(checks(result.raised), ['unit_silent']);
    assert.equal(result.raised[0]?.level, 2);
    assert.equal(result.raised[0]?.values.minutes, 120);
    assert.equal(result.state.observations.unit_silent, undefined);
    const back = run(result.state, 90, 90);
    assert.deepEqual(checks(back.resolved), ['unit_silent']);
  });

  it('skips a check that is turned off, and drops it without a "resolved" event', () => {
    const off: HealthSettings = {
      ...DEFAULT_HEALTH_SETTINGS,
      enabled: { ...DEFAULT_HEALTH_SETTINGS.enabled, pressure_low: false },
    };
    let result = run(emptyHealthState(), 0, 10, { pressure: 0.8 }, off);
    assert.deepEqual(result.raised, []);
    assert.equal(result.state.active.pressure_low, undefined);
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
    const result = run(emptyHealthState(), 0, 120, { flow: 0, waterOut: 28, waterIn: 25 });
    assert.deepEqual(activeIssues(result.state.active).map((issue) => issue.check), ['circulation', 'slow_heating']);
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
  it('observes a discharge over its limit for 10 minutes, and ends it 5 °C under', () => {
    let result = run(emptyHealthState(), 0, 9, { discharge: 104 });
    assert.deepEqual(result.observed, []);
    result = run(result.state, 10, 10, { discharge: 104 });
    assert.deepEqual(checks(result.observed), ['discharge_high']);
    assert.deepEqual(result.observed[0]?.values, { temperature: 104, max: 100 });
    assert.deepEqual(result.raised, []);
    result = run(result.state, 11, 20, { discharge: 97 });
    assert.deepEqual(result.observationsEnded, []);
    result = run(result.state, 21, 21, { discharge: 94 });
    assert.deepEqual(checks(result.observationsEnded), ['discharge_high']);
  });

  it('makes a level 3 problem of a third high discharge in 7 days, and ends it 7 days later', () => {
    let result = run(emptyHealthState(), 0, 10, { discharge: 104 });
    for (const from of [200, 400]) {
      result = run(result.state, from - 100, from - 100, { discharge: 90 });
      result = run(result.state, from, from + 10, { discharge: 104 });
    }
    assert.deepEqual(checks(result.raised), ['discharge_high']);
    assert.equal(result.raised[0]?.level, 3);
    assert.equal(result.raised[0]?.values.recurrence, 3);
    result = run(result.state, 500, 500, { discharge: 80 });
    assert.deepEqual(result.resolved, [], 'the repetition is still there');
    result = run(result.state, 420 + 7 * 1440, 420 + 7 * 1440, { discharge: null });
    assert.deepEqual(result.resolved, [], 'missing data ends nothing');
    result = run(result.state, 421 + 7 * 1440, 421 + 7 * 1440, { discharge: 80 });
    assert.equal(result.resolved[0]?.resolution, 'quiet');
  });

  it('observes a defrost longer than 15 minutes, once', () => {
    let result = run(emptyHealthState(), 0, 30);
    result = run(result.state, 31, 46, { defrosting: true });
    assert.deepEqual(result.observed, [], '15 minutes is still fine');
    result = run(result.state, 47, 47, { defrosting: true });
    assert.deepEqual(checks(result.observed), ['defrost_long']);
    result = run(result.state, 48, 60, { defrosting: true });
    assert.deepEqual(result.observed, []);
    // over once no long defrost has been seen for 3 hours
    result = run(result.state, 61, 200);
    assert.deepEqual(result.observationsEnded, []);
    result = run(result.state, 201, 250);
    assert.deepEqual(checks(result.observationsEnded), ['defrost_long']);
  });

  it('accepts normal defrosts, observes when they come too often', () => {
    // a 5-minute defrost every 40 minutes: 3 in 2 hours
    let result = run(emptyHealthState(), 0, 240, (minute) => ({ defrosting: minute % 40 >= 35 }));
    assert.deepEqual(seenChecks(result), []);
    // one every 20 minutes: 6 in 2 hours
    result = run(result.state, 241, 400, (minute) => ({ defrosting: minute % 20 >= 17 }));
    assert.deepEqual(checks(result.observed), ['defrost_frequent']);
    assert.equal(result.observed[0]?.values.limit, 4);
    result = run(result.state, 401, 600);
    assert.deepEqual(checks(result.observationsEnded), ['defrost_frequent']);
  });

  it('does not report a defrost open across a hole as a long one', () => {
    const poll = { maxGapMs: 95_000 };
    let result = run(emptyHealthState(), 0, 0, { ...poll, defrosting: true });
    result = run(result.state, 60, 65, { ...poll, defrosting: true });
    assert.deepEqual(result.observed, []);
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
      pressureWater: null,
      flows: [],
      outdoor: null,
      compressorMinutes: 0,
      starts: 0,
      defrosts: 0,
      defrostMinutes: 0,
      backupMinutes: 0,
      heatingHeat: null,
      heatingElectricity: null,
    }));
    const result = run(emptyHealthState(), 0, 0, { history, today: '2026-12-16' });
    assert.deepEqual(checks(result.raised), ['pressure_trend']);
    assert.equal(result.raised[0]?.values.perWeek, 0.21);
    // 1.33 bar now, 0.03 bar a day: 1 bar in 11 days
    assert.equal(result.raised[0]?.values.days, 11);
  });
});

describe('defects of the first monitoring rules (audit)', () => {
  const POLL = { maxGapMs: 95_000 };

  it('detects an exact 0.20 bar fall despite floating point', () => {
    // 1.32 - 1.12 is 0.19999999999999996
    let result = run(emptyHealthState(), 0, 90, POLL);
    result = run(result.state, 91, 110, { ...POLL, pressure: 1.12 });
    assert.ok(seenChecks(result).includes('pressure_drop'));
  });

  it('is not fooled by one high reading', () => {
    let result = run(emptyHealthState(), 0, 70, POLL);
    result = run(result.state, 71, 71, { ...POLL, pressure: 1.9 });
    result = run(result.state, 72, 500, POLL);
    assert.deepEqual(seenChecks(result), []);
    assert.equal(result.state.active.pressure_drop, undefined);
  });

  it('does not flap when the starts hover around the limit', () => {
    // one start every 9 minutes: 6 or 7 in the last hour
    const result = run(emptyHealthState(), 0, 240, (minute) => ({ ...POLL, compressorRunning: minute % 9 < 5 }));
    assert.equal(checks(result.raised).filter((check) => check === 'short_cycling').length, 1);
    assert.deepEqual(checks(result.resolved), []);
  });

  it('does not let a confirmation timer survive a data gap', () => {
    let result = run(emptyHealthState(), 0, 0, { ...POLL, pressure: 0.8 });
    result = run(result.state, 300, 300, { ...POLL, pressure: 0.8 });
    assert.deepEqual(result.raised, []);
  });

  it('does not end a long defrost problem only because the defrosts were forgotten', () => {
    let result = run(emptyHealthState(), 0, 5);
    const active = storedIssues({ defrost_long: { since: START, values: { minutes: 25, limit: 15 } } });
    result = run({ ...emptyHealthState(), active }, 6, 8);
    assert.deepEqual(result.resolved, []);
  });

  it('does not end a flow trend because the fault became the usual flow', () => {
    const days = (count: number) => Array.from({ length: count }, (_, index) => ({
      day: new Date(Date.UTC(2026, 11, 1 + index)).toISOString().slice(0, 10),
      pressureLow: null,
      pressureWater: null,
      flows: [{ speed: 75, flow: index < 7 ? 30 : 22, readings: 600 }],
      outdoor: null,
      compressorMinutes: 0,
      starts: 0,
      defrosts: 0,
      defrostMinutes: 0,
      backupMinutes: 0,
      heatingHeat: null,
      heatingElectricity: null,
    }));
    let result = run(emptyHealthState(), 0, 0, { history: days(9), today: '2026-12-10' });
    assert.deepEqual(checks(result.raised), ['flow_trend']);
    result = run(result.state, 1, 1, { history: days(20), today: '2026-12-21' });
    assert.deepEqual(checks(result.resolved), []);
  });
});

const PROFILE: ModelProfile = {
  id: 'synthetic-test',
  name: 'Synthetic test profile',
  series: null,
  refrigerant: null,
  hp: 5,
  nominalKw: null,
  indoorRefs: [],
  outdoorRefs: [],
  generic: false,
  limits: {
    pressureMinBar: 1,
    pressureMaxBar: 3,
    pressureSwitchOpenBar: null,
    pressureSwitchCloseBar: null,
    safetyValveBar: 3,
    flowMinLpm: 18.3,
    flowNominalLpm: 40,
    flowMaxLpm: 46.7,
    flowProtectionLpm: 12,
    minWaterVolumeL: null,
  },
  references: { flowMinLpm: 'synthetic.flow_min', flowProtectionLpm: 'synthetic.flow_protection', flowMaxLpm: 'synthetic.flow_max' },
  version: 'test',
};

const CONFIRMED: HealthSettings = { ...DEFAULT_HEALTH_SETTINGS, profile: PROFILE, identification: 'confirmed' };
const POLLED = { maxGapMs: 95_000 };

describe('required hydraulic cases', () => {
  /** A run at one pressure per poll, with the device's gap rule. */
  const pressures = (state: HealthState, from: number, to: number, pressure: number | ((minute: number) => number), more: Partial<HealthSample> = {}) => (
    run(state, from, to, (minute) => ({ ...POLLED, ...more, pressure: typeof pressure === 'number' ? pressure : pressure(minute) })));
  const nothing = (result: HealthResult) => {
    assert.deepEqual(seenChecks(result), []);
    assert.deepEqual(result.state.active, {});
  };

  it('stable 1.8 bar: nothing', () => {
    nothing(pressures(emptyHealthState(), 0, 600, (minute) => 1.8 + (minute % 2) * 0.02));
  });

  it('an isolated 2.8 spike back to 2.0 leaves nothing', () => {
    for (const length of [1, 8]) {
      nothing(pressures(emptyHealthState(), 0, 400, (minute) => (minute >= 120 && minute < 120 + length ? 2.8 : 2)));
    }
  });

  it('stabilises after an intervention without going back to the old maximum', () => {
    let result = pressures(emptyHealthState(), 0, 90, 2.2);
    result = pressures(result.state, 91, 250, 1.6);
    assert.equal(result.raised[0]?.level, 2);
    assert.equal(result.resolved[0]?.resolution, 'stabilised');
    assert.equal(result.resolved.length, 1);
    nothing(pressures(result.state, 251, 500, 1.6));
  });

  it('a slow fall over days is not a sudden one: the daily trend reports it', () => {
    const result = pressures(emptyHealthState(), 0, 3 * 1440, (minute) => Math.round((1.8 - minute * 0.00007) * 50) / 50);
    nothing(result);
    const history = Array.from({ length: 10 }, (_, index) => ({
      day: `2026-12-${String(6 + index).padStart(2, '0')}`,
      pressureLow: 1.8 - index * 0.04,
      pressureWater: null,
      flows: [],
      outdoor: null,
      compressorMinutes: 0,
      starts: 0,
      defrosts: 0,
      defrostMinutes: 0,
      backupMinutes: 0,
      heatingHeat: null,
      heatingElectricity: null,
    }));
    const trend = run(emptyHealthState(), 0, 0, { history, today: '2026-12-16' });
    assert.equal(trend.raised[0]?.check, 'pressure_trend');
    assert.equal(trend.raised[0]?.level, 3);
  });

  it('a sudden fall of 0.6 bar is an anomaly to check now', () => {
    let result = pressures(emptyHealthState(), 0, 120, 1.8);
    result = pressures(result.state, 121, 135, 1.2);
    assert.deepEqual(checks(result.raised), ['pressure_drop']);
    assert.equal(result.raised[0]?.level, 2);
    assert.equal(result.raised[0]?.severity, 'problem');
    assert.equal(result.raised[0]?.origin, 'STATISTICAL_DEVIATION');
  });

  it('two falls in 7 days make a level 3 problem, ended once a week has passed', () => {
    let result = pressures(emptyHealthState(), 0, 90, 1.8);
    result = pressures(result.state, 91, 200, 1.54);
    assert.deepEqual(result.raised, []);
    result = pressures(result.state, 201, 290, 1.54);
    result = pressures(result.state, 291, 320, 1.3);
    assert.deepEqual(checks(result.raised), ['pressure_drop']);
    assert.equal(result.raised[0]?.level, 3);
    assert.equal(result.raised[0]?.values.recurrence, 2);
    result = pressures(result.state, 321, 420, 1.3);
    assert.deepEqual(result.resolved, []);
    result = pressures(result.state, 8 * 1440, 8 * 1440 + 1, 1.3);
    assert.deepEqual(result.resolved, [], 'two readings after a week cannot tell');
    result = pressures(result.state, 8 * 1440 + 2, 8 * 1440 + 90, 1.3);
    assert.equal(result.resolved[0]?.resolution, 'quiet');
  });

  it('a recurring fall that becomes large is reported as aggravated, not as new', () => {
    let result = pressures(emptyHealthState(), 0, 90, 2.4);
    result = pressures(result.state, 91, 290, 2.14);
    result = pressures(result.state, 291, 298, 1.9);
    assert.equal(result.state.active.pressure_drop?.level, 3);
    result = pressures(result.state, 299, 320, 1.4);
    assert.deepEqual(checks(result.aggravated), ['pressure_drop']);
    assert.equal(result.state.active.pressure_drop?.level, 2);
    assert.deepEqual(result.raised, []);
  });

  it('below 1 bar and above 3 bar', () => {
    assert.equal(pressures(emptyHealthState(), 0, 1, 0.9).state.active.pressure_low?.level, 2);
    assert.equal(pressures(emptyHealthState(), 0, 1, 3.1).state.active.pressure_high?.level, 2);
  });

  it('a pressure frozen during an outage neither raises nor ends anything', () => {
    let result = pressures(emptyHealthState(), 0, 120, 1.8);
    result = pressures(result.state, 121, 140, 1.2);
    const lost = START + 140 * MINUTE;
    result = run(result.state, 141, 500, { ...POLLED, pressure: 1.2, lastContact: lost });
    assert.equal(result.state.active.pressure_drop?.level, 2);
    assert.deepEqual(result.resolved, [], 'an hour of frozen values is not a stabilisation');
    assert.equal(result.state.pressures.every((item) => item.time <= lost + 10 * MINUTE), true);
    const carried = run(emptyHealthState(), 0, 30, { ...POLLED, pressure: 0.8, dataQuality: 'carried_over' });
    nothing(carried);
    assert.deepEqual(carried.state.pressures, []);
  });

  it('without a return temperature, falls are still seen, with low confidence', () => {
    let result = pressures(emptyHealthState(), 0, 90, 1.8, { waterIn: null });
    result = pressures(result.state, 91, 110, 1.5, { waterIn: null });
    assert.equal(result.observed[0]?.confidence, 'low');
    // one missing reading among known ones compares with nothing
    let some = pressures(emptyHealthState(), 0, 90, 1.8);
    some = pressures(some.state, 91, 110, 1.5, { waterIn: null });
    assert.deepEqual(some.observed, []);
  });

  it('a pump speed change is not a fall', () => {
    let result = pressures(emptyHealthState(), 0, 90, 1.8, { pumpSpeed: 40 });
    result = pressures(result.state, 91, 130, 1.55, { pumpSpeed: 80 });
    nothing(result);
  });

  it('keeps a problem raised when the data stops', () => {
    let result = pressures(emptyHealthState(), 0, 5, 0.8);
    result = run(result.state, 6, 600, { ...POLLED, pressure: null });
    assert.deepEqual(result.resolved, []);
    assert.ok(result.state.active.pressure_low);
  });
});

describe('water flow', () => {
  const at = (flow: number, settings: HealthSettings = CONFIRMED, more: Partial<HealthSample> = {}) => (
    run(emptyHealthState(), 0, 15, { ...POLLED, ...more, flow }, settings));

  it('with a confirmed profile: 0, 13, 16, 21.7, 25, 28.3 and 47 L/min', () => {
    const zero = run(emptyHealthState(), 0, 0, { flow: 0 }, CONFIRMED);
    assert.equal(zero.observed[0]?.variant, 'zero_flow', 'observed at once');
    const confirmed = run(zero.state, 1, 1, { flow: 0 }, CONFIRMED);
    assert.equal(confirmed.raised[0]?.level, 2);
    assert.equal(confirmed.state.observations.circulation, undefined);

    for (const flow of [13, 16]) {
      const result = at(flow);
      assert.deepEqual(result.raised, [], String(flow));
      assert.equal(result.observed[0]?.variant, 'flow_below_min');
      assert.equal(result.observed[0]?.origin, 'MANUFACTURER_OPERATING_RANGE');
      assert.equal(result.observed[0]?.reference, 'synthetic.flow_min');
    }
    for (const flow of [21.7, 25, 28.3]) assert.deepEqual(seenChecks(at(flow)), [], String(flow));
    const high = at(47);
    assert.equal(high.observed[0]?.variant, 'flow_high');
    assert.deepEqual(high.raised, []);
  });

  it('under the protection figure: level 2, never an alarm code', () => {
    const result = at(10);
    assert.equal(result.raised[0]?.level, 2);
    assert.equal(result.raised[0]?.origin, 'MANUFACTURER_PROTECTION');
    assert.equal(result.raised[0]?.reference, 'synthetic.flow_protection');
    // above the setting but still under the protection figure: not over
    const later = run(result.state, 16, 17, { ...POLLED, flow: 11 }, CONFIRMED);
    assert.deepEqual(later.resolved, []);
    assert.deepEqual(checks(run(later.state, 18, 18, { ...POLLED, flow: 25 }, CONFIRMED).resolved), ['circulation']);
  });

  it('applies the profile figures neither to hot water nor before heating is established', () => {
    assert.deepEqual(seenChecks(at(13, CONFIRMED, { dhw: true })), []);
    assert.deepEqual(seenChecks(run(emptyHealthState(), 0, 8, { flow: 13 }, CONFIRMED)), []);
  });

  it('without a confirmed profile: only the minimum of the settings', () => {
    for (const settings of [DEFAULT_HEALTH_SETTINGS, { ...CONFIRMED, identification: 'probable' as const }]) {
      for (const flow of [13, 16, 21.7, 25, 28.3, 47]) assert.deepEqual(seenChecks(at(flow, settings)), []);
      assert.deepEqual(checks(at(0, settings).raised), ['circulation']);
      assert.deepEqual(checks(at(3.3, settings).raised), ['circulation']);
    }
  });

  it('three episodes under the technical minimum in 7 days: level 3', () => {
    let result = run(emptyHealthState(), 0, 15, { flow: 16 }, CONFIRMED);
    for (const from of [200, 400]) {
      result = run(result.state, from - 100, from - 90, { flow: 25 }, CONFIRMED);
      result = run(result.state, from, from + 15, { flow: 16 }, CONFIRMED);
    }
    assert.equal(result.raised[0]?.level, 3);
    assert.equal(result.raised[0]?.values.recurrence, 3);
  });

  it('a flow hovering around the minimum is one episode, not three', () => {
    const result = run(emptyHealthState(), 0, 200, (minute) => ({ flow: minute % 30 < 20 ? 16 : 25 }), CONFIRMED);
    assert.deepEqual(result.raised, []);
    assert.equal(result.state.episodes.circulation?.length, 1);
  });
});

describe('short cycles over two hours', () => {
  /** 5 minutes on, 5 off. */
  const cycling = (more: Partial<HealthSample>) => (minute: number) => ({ ...more, compressorRunning: minute % 10 >= 5 });
  const generous: HealthSettings = { ...DEFAULT_HEALTH_SETTINGS, startsPerHour: 8 };

  it('observes 4 starts an hour for 2 hours with short runs', () => {
    const result = run(emptyHealthState(), 0, 180, cycling(POLLED), generous);
    assert.deepEqual(checks(result.observed), ['short_cycling']);
    assert.equal(result.observed[0]?.variant, 'short_runs');
    assert.deepEqual(result.raised, []);
    assert.equal(result.state.cycleDays.length, 1);
  });

  it('works with a reading every 5 minutes, with low confidence', () => {
    const poll = { maxGapMs: 455_000 };
    const result = run(emptyHealthState(), 0, 240, cycling(poll), generous, 5);
    assert.equal(result.observed[0]?.variant, 'short_runs');
    assert.equal(result.observed[0]?.confidence, 'low');
  });

  it('cannot tell with a reading every 10 minutes, and ends nothing', () => {
    const poll = { maxGapMs: 905_000 };
    assert.equal(observableStartsPerHour(600_000), 3);
    const active = storedIssues({ short_cycling: { since: START, values: { starts: 9, limit: 6 } } });
    const result = run({ ...emptyHealthState(), active }, 0, 600, (minute) => ({ ...poll, compressorRunning: minute % 20 >= 10 }), DEFAULT_HEALTH_SETTINGS, 10);
    assert.deepEqual(result.observed, []);
    assert.deepEqual(result.resolved, []);
  });

  it('makes a level 3 problem of 3 days out of 14', () => {
    let state = emptyHealthState();
    const results: HealthResult[] = [];
    for (let day = 0; day < 3; day += 1) {
      const result = run(state, day * 1440, day * 1440 + 180, cycling(POLLED), generous);
      results.push(result);
      state = result.state;
    }
    assert.deepEqual(results[1]!.raised, []);
    assert.equal(results[2]!.raised[0]?.level, 3);
    assert.equal(results[2]!.raised[0]?.variant, 'short_cycle_days');
    assert.equal(results[2]!.raised[0]?.values.days, 3);
    const quiet = run(state, 20 * 1440, 20 * 1440 + 90, {}, generous);
    assert.deepEqual(checks(quiet.resolved), ['short_cycling']);
  });
});

describe('what is kept', () => {
  it('reads levels back, and the memory needed after a restart', () => {
    let result = run(emptyHealthState(), 0, 90, POLLED);
    result = run(result.state, 91, 100, { ...POLLED, pressure: 1.1 });
    const memory = storedHealthMemory(JSON.parse(JSON.stringify(healthMemory(result.state))));
    assert.deepEqual(memory.observations.pressure_drop, result.state.observations.pressure_drop);
    assert.deepEqual(memory.episodes, result.state.episodes);
    assert.deepEqual(memory.pressures, result.state.pressures);
    assert.deepEqual(storedHealthMemory('nonsense').pressures, []);

    const active = storedIssues(JSON.parse(JSON.stringify(run(emptyHealthState(), 0, 1, { pressure: 0.8 }).state.active)));
    assert.equal(active.pressure_low?.level, 2);
    assert.equal(active.pressure_low?.origin, 'APPLICATION_HEURISTIC');
  });

  it('ends a fall stored by the previous version once the pressure is back', () => {
    const active = storedIssues({ pressure_drop: { since: START, values: { reference: 1.8, pressure: 1.5, drop: 0.3 } } });
    let result = run({ ...emptyHealthState(), active }, 0, 30, { ...POLLED, pressure: 1.5 });
    assert.deepEqual(result.resolved, []);
    result = run(result.state, 31, 45, { ...POLLED, pressure: 1.78 });
    assert.equal(result.resolved[0]?.resolution, 'recovered');
  });

  it('ends a warning of the previous version on a check that now only observes', () => {
    const active = storedIssues({ discharge_high: { since: START, values: { temperature: 110, max: 100 } } });
    const result = run({ ...emptyHealthState(), active }, 0, 0, { discharge: 80 });
    assert.deepEqual(checks(result.resolved), ['discharge_high']);
    const high = storedIssues({ pressure_high: { since: START, values: { pressure: 2.8, max: 2.5 } } });
    assert.deepEqual(run({ ...emptyHealthState(), active: high }, 0, 20, { pressure: 2.8 }).resolved, []);
  });

  it('has a reference that exists for every check', () => {
    for (const check of HEALTH_CHECKS) assert.ok(referenceById(RULE_REFERENCES[check]), check);
    for (const id of ['app.unit_silent.loss', 'app.pressure_fall.drop', 'app.pressure_high.signal', 'app.short_cycling.repeated_starts']) {
      assert.ok(referenceById(id), id);
    }
  });
});

describe('confirmation delays and records of an earlier version', () => {
  const cycleLogged = (change: Partial<HealthSample>) => {
    let result = run(emptyHealthState(), 0, 9, { ...change, compressorRunning: false });
    result = run(result.state, 10, 14, { ...change, compressorRunning: true });
    result = run(result.state, 15, 20, { ...change, compressorRunning: false });
    return result.state.cycles;
  };

  it('leaves cooling out of the short cycling watched live, as hot water', () => {
    assert.ok(JSON.stringify(cycleLogged({})) !== JSON.stringify(cycleLogged({ cooling: true })));
    assert.deepEqual(cycleLogged({ cooling: true }), cycleLogged({ dhw: true }));
  });

  it('keeps reporting a confirmation whose timer a missing value pauses', () => {
    let result = run(emptyHealthState(), 0, 3, { flow: 2 });
    assert.ok(result.pending.includes('circulation'));
    result = run(result.state, 4, 4, { flow: null });
    assert.deepEqual(checks(result.candidates), []);
    assert.ok(result.pending.includes('circulation'));
  });

  it('closes a flow trend of 0.3.0 once, so that its Flow card hears that it is over', () => {
    const active = storedIssues({ flow_trend: { since: START, values: { flow: 20, reference: 30, drop: 33 } } });
    const first = run({ ...emptyHealthState(), active }, 0, 0);
    assert.deepEqual(first.resolved.map((issue) => [issue.check, issue.resolution]), [['flow_trend', 'quiet']]);
    assert.equal(first.state.active.flow_trend, undefined);
    assert.deepEqual(run(first.state, 1, 1).resolved, []);
  });

  it('reads on what 0.3.0 raised without a level, on the checks that now only observe', () => {
    const active = storedIssues({ discharge_high: { since: START, values: { temperature: 115, max: 100 } } });
    const result = run({ ...emptyHealthState(), active }, 0, 30, { discharge: 115 });
    assert.ok(result.met.includes('discharge_high'));
  });
});
