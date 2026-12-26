import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { Mode, ZoneType, parseElements } from '../lib/csnet/index.js';
import type { CsnetZone } from '../lib/csnet/types.js';
import {
  antiLegionellaRunning, antiLegionellaSetting, availableThermostatModes, boundTarget, dhwTankTemperatures, dhwTargetRange, hasPreset,
  heatingTargetRange, operationStatusId, preset, thermostatMode, zoneStateFor,
} from '../lib/mapping.js';
import { first, fixture } from './helpers/fakeCsnet.js';

const DEVICES = fixture('ha-yutaki-s/installation_devices.json') as Record<string, unknown>;
const ZONES = parseElements(fixture('ha-yutaki-s/elements.json'))?.zones ?? [];

function zone(overrides: Partial<CsnetZone>): CsnetZone {
  return { ...first(ZONES), ...overrides };
}

describe('heating zone mapping', () => {
  it('maps run state and mode to the thermostat mode', () => {
    assert.equal(thermostatMode({ onOff: 0, mode: 1 }), 'off');
    assert.equal(thermostatMode({ onOff: 1, mode: 1 }), 'heat');
    assert.equal(thermostatMode({ onOff: 1, mode: 0 }), 'cool');
    assert.equal(thermostatMode({ onOff: 1, mode: 2 }), 'auto');
    assert.equal(thermostatMode({ onOff: null, mode: 1 }), null);
  });

  it('offers cool and auto only where the unit has them', () => {
    assert.deepEqual(availableThermostatModes({ hasCooling: false, hasAuto: false }), ['heat', 'off']);
    assert.deepEqual(availableThermostatModes({ hasCooling: true, hasAuto: true }), ['heat', 'cool', 'auto', 'off']);
    assert.deepEqual(availableThermostatModes({ hasCooling: null, hasAuto: null }), ['heat', 'off']);
  });

  it('maps eco / comfort', () => {
    assert.equal(preset({ ecoComfort: 0 }), 'eco');
    assert.equal(preset({ ecoComfort: 1 }), 'comfort');
    assert.equal(preset({ ecoComfort: -1 }), null);
    assert.equal(hasPreset({ ecoComfort: -1 }), false);
    assert.equal(hasPreset({ ecoComfort: 0 }), true);
  });

  it('gives the target range of room and water circuits', () => {
    const room = heatingTargetRange(zone({ zoneType: ZoneType.C1_AIR, mode: 1 }), DEVICES);
    assert.equal(room.step, 0.5);
    assert.ok(room.min < room.max);
    const water = heatingTargetRange(zone({ zoneType: ZoneType.C1_WATER, mode: 1 }), null);
    assert.deepEqual(water, { min: 20, max: 80, step: 1 });
  });

  it('names the operation status', () => {
    assert.equal(operationStatusId(6), 'heat_thermo_on');
    assert.equal(operationStatusId(8), 'dhw_on');
    assert.equal(operationStatusId(42), null);
    assert.equal(operationStatusId(null), null);
  });
});

describe('state a circuit will have', () => {
  const zone = { onOff: 1, mode: Mode.HEAT };
  it('follows the mode just ordered, not the last reading', () => {
    assert.deepEqual(zoneStateFor('off', zone), { mode: Mode.HEAT, onOff: 0 });
    assert.deepEqual(zoneStateFor('cool', zone), { mode: Mode.COOL, onOff: 1 });
    assert.deepEqual(zoneStateFor('auto', { onOff: 0, mode: Mode.HEAT }), { mode: Mode.AUTO, onOff: 1 });
    assert.deepEqual(zoneStateFor('heat', { onOff: 0, mode: Mode.COOL }), { mode: Mode.HEAT, onOff: 1 });
  });
  it('falls back to the reading without a mode', () => {
    assert.deepEqual(zoneStateFor(null, { onOff: 0, mode: Mode.COOL }), { mode: Mode.COOL, onOff: 0 });
  });
});

describe('hot water mapping', () => {
  const tank = zone({ zoneType: ZoneType.DHW, parentId: 1, mode: 1 });
  const devices = (status: Record<string, unknown>) => ({ data: [{ indoors: [{ id: 1, heatingStatus: status }] }] });

  it('reads 80 °C when the unit reports dhwMax = 0, and applies the user limit', () => {
    assert.deepEqual(dhwTargetRange(tank, devices({ dhwMax: 0 })), { min: 30, max: 60, step: 1 }, 'no limit, no setting: 60');
    assert.deepEqual(dhwTargetRange(tank, devices({ dhwMax: 0 }), 70), { min: 30, max: 70, step: 1 }, 'the setting raises it');
    assert.deepEqual(dhwTargetRange(tank, devices({ dhwMax: 0 }), 90), { min: 30, max: 80, step: 1 }, 'never above 80');
    assert.deepEqual(dhwTargetRange(tank, devices({ dhwMax: 55 }), 70), { min: 30, max: 55, step: 1 }, 'the unit limit wins');
    assert.deepEqual(dhwTargetRange(tank, devices({ dhwMax: 55 })), { min: 30, max: 55, step: 1 });
    assert.deepEqual(dhwTargetRange(tank, devices({ dhwMax: 0 }), 20), { min: 30, max: 60, step: 1 }, 'a setting under the minimum is ignored');
  });

  it('reads the anti-legionella cycle', () => {
    assert.equal(antiLegionellaRunning(devices({ antiLegionellaStatusDHW: 0 }), 1), false);
    assert.equal(antiLegionellaRunning(devices({ antiLegionellaStatusDHW: 1 }), 1), true);
    assert.equal(antiLegionellaRunning(devices({}), 1), null);
    assert.equal(antiLegionellaSetting(devices({ antiLegionellaSettingDHW: 55 }), 1), 55);
    assert.equal(antiLegionellaSetting(devices({ antiLegionellaSettingDHW: 0 }), 1), null);
    assert.deepEqual(dhwTankTemperatures(devices({ topTempDHW: 50, bottomTempDHW: 49 }), 1), { top: 50, bottom: 49 });
    assert.deepEqual(dhwTankTemperatures(devices({}), 1), { top: null, bottom: null });
  });
});

describe('target orders', () => {
  it('rounds the target to the step and keeps it within the range', () => {
    const tank = { min: 30, max: 55, step: 1 };
    assert.equal(boundTarget(47.5, tank), 48);
    assert.equal(boundTarget(90, tank), 55);
    assert.equal(boundTarget(10, tank), 30);
    assert.equal(boundTarget(19.3, { min: 5, max: 35, step: 0.5 }), 19.5);
    assert.equal(boundTarget(Number.NaN, tank), null);
  });
});
