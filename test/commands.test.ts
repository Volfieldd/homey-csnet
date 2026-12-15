import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  Mode, ZoneType, setDhwModeForm, setFanSpeedForm, setFixedWaterTemperatureForm, setHvacModeForm,
  setPresetForm, setSilentModeForm, setSwimmingPoolForm, setTemperatureForm,
} from '../lib/csnet/index.js';

const NOW = 1_700_000_000_123;

describe('order forms', () => {
  it('sets a room temperature in tenths, rounded', () => {
    assert.deepEqual(setTemperatureForm(ZoneType.C1_AIR, 10, Mode.HEAT, 19.9), {
      orderStatus: 'PENDING', indoorId: '10', settingTempRoomZ1: '199',
    });
    assert.equal(setTemperatureForm(ZoneType.C2_AIR, 10, Mode.HEAT, 21)?.settingTempRoomZ2, '210');
  });

  it('sets water and tank temperatures in whole degrees', () => {
    assert.equal(setTemperatureForm(ZoneType.DHW, 10, Mode.HEAT, 52.7).settingTempDHW, '52');
    assert.equal(setTemperatureForm(ZoneType.SWIMMING_POOL, 10, Mode.HEAT, 28).settingTempSWP, '28');
    assert.equal(setTemperatureForm(ZoneType.C1_WATER, 10, Mode.HEAT, 35).fixTempHeatC1, '35');
    assert.equal(setTemperatureForm(ZoneType.C2_WATER, 10, Mode.COOL, 18).fixTempCoolC2, '18');
  });

  it('sets a fixed water temperature per mode', () => {
    assert.deepEqual(setFixedWaterTemperatureForm(1, 10, Mode.AUTO, 30), {
      orderStatus: 'PENDING', indoorId: '10', fixTempHeatC1: '30', fixTempCoolC1: '30',
    });
    assert.throws(() => setFixedWaterTemperatureForm(1, 10, 7, 30));
  });

  it('switches room and water circuits with their own run/stop key', () => {
    assert.deepEqual(setHvacModeForm(ZoneType.C1_AIR, 10, 'heat', NOW), {
      id: '101', updatedOn: String(NOW), orderStatus: 'PENDING', indoorId: '10', mode: '1', runStopC1Air: '1',
    });
    const water = setHvacModeForm(ZoneType.C1_WATER, 10, 'cool', NOW);
    assert.equal(water.runStopC1, '1');
    assert.equal(water.mode, '0');
    const off = setHvacModeForm(ZoneType.C2_AIR, 10, 'off', NOW);
    assert.equal(off.runStopC2Air, '0');
    assert.equal(off.mode, undefined, 'off keeps the last mode');
    assert.equal(setHvacModeForm(ZoneType.C1_AIR, 10, 'auto', NOW).mode, '2');
  });

  it('sets eco and comfort', () => {
    const eco = setPresetForm(ZoneType.C1_AIR, 10, 'eco', NOW, { mode: 1, onOff: 1 });
    assert.equal(eco.ecoModeC1, '0');
    assert.equal(eco.mode, '1');
    assert.equal(eco.runStopC1Air, '1');
    const comfort = setPresetForm(ZoneType.C2_WATER, 10, 'comfort', NOW);
    assert.equal(comfort.ecoModeC2, '1');
    assert.equal(comfort.runStopC2, undefined);
  });

  it('drives the hot water tank', () => {
    assert.deepEqual(setDhwModeForm(10, 'performance'), {
      orderStatus: 'PENDING', indoorId: '10', boostDHW: '1', runStopDHW: '1',
    });
    assert.deepEqual(setDhwModeForm(10, 'eco'), {
      orderStatus: 'PENDING', indoorId: '10', boostDHW: '0', runStopDHW: '1',
    });
    assert.deepEqual(setDhwModeForm(10, 'off'), { orderStatus: 'PENDING', indoorId: '10', runStopDHW: '0' });
    assert.deepEqual(setDhwModeForm(10, 'on'), { orderStatus: 'PENDING', indoorId: '10', runStopDHW: '1' });
  });

  it('sets unit-wide and fan settings', () => {
    assert.equal(setSilentModeForm(ZoneType.C1_AIR, 10, true, NOW).silentMode, '1');
    assert.equal(setFanSpeedForm(ZoneType.C2_AIR, 10, 3, 2, NOW).fan2Speed, '3');
    assert.equal(setSwimmingPoolForm(10, false).runStopSWP, '0');
  });
});
