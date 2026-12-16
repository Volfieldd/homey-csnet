import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  indoorUnitById, listIndoorUnits, unitLastContact, unitModelName, unitReadings,
} from '../lib/unit.js';
import { first, fixture } from './helpers/fakeCsnet.js';

const DEVICES = fixture('ha-yutaki-s/installation_devices.json') as Record<string, unknown>;

function unit(status: Record<string, unknown>, extra: Record<string, unknown> = {}) {
  return {
    id: 751, alarmCode: 0, heatingStatus: status, ...extra,
  };
}

describe('indoor units', () => {
  it('lists the units of the installation and finds one by id only', () => {
    const units = listIndoorUnits(DEVICES);
    assert.equal(units.length, 1);
    assert.equal(units[0]?.id, 6996);
    assert.ok(indoorUnitById(DEVICES, 6996));
    assert.equal(indoorUnitById(DEVICES, 1), null, 'no fallback to another unit');
    assert.deepEqual(listIndoorUnits(null), []);
  });

  it('says when CSNet last heard from the unit', () => {
    assert.equal(unitLastContact(DEVICES, 6996), 1795072136000);
    assert.equal(unitLastContact(DEVICES, 1), null);
    assert.equal(unitLastContact({ data: [{ lastComm: 0, indoors: [{ id: 2 }] }] }, 2), null);
    assert.equal(unitLastContact(null, 6996), null);
  });

  it('names the model', () => {
    assert.equal(unitModelName(first(units())), 'Yutaki S');
    assert.equal(unitModelName(unit({ unitModel: 1 })), 'Yutaki SC');
    assert.equal(unitModelName(unit({ unitModel: 42 })), null);
    assert.equal(unitModelName(unit({})), null);
  });
});

function units() {
  return listIndoorUnits(DEVICES);
}

describe('unitReadings', () => {
  it('reads a running Yutaki S (Home Assistant sample)', () => {
    assert.deepEqual(unitReadings(first(units())), {
      outdoorTemperature: 3,
      waterInletTemperature: 39,
      waterOutletTemperature: 42,
      waterTargetTemperature: 40,
      waterFlow: 41.7, // 2.5 m³/h
      waterPressure: 4.48,
      pumpSpeed: 50,
      compressorFrequency: 31,
      compressorRunning: true,
      pumpRunning: true,
      defrosting: false,
      cooling: false,
      alarmCode: 0,
    });
  });

  it('reads a unit at rest (real Yutaki SC, 15 December 2026)', () => {
    const readings = unitReadings(unit({
      outdoorAmbientTemp: 12,
      waterInletTemp: 26,
      waterOutletTemp: 27,
      waterTempSetting: 28,
      waterFlow: 10,
      waterPressure: 63,
      pumpSpeed: 52,
      ouHz: 0,
      systemStatus2Flags: 8196,
      defrosting: 0,
      alarmNumber: 0,
    }));
    assert.equal(readings.waterFlow, 16.7);
    assert.equal(readings.waterPressure, 1.26);
    assert.equal(readings.compressorRunning, false);
    assert.equal(readings.pumpRunning, true, 'the pump keeps the water moving');
  });

  it('tells cooling from heating, and when the unit does not say', () => {
    assert.equal(unitReadings(unit({ mode: 0 })).cooling, true);
    assert.equal(unitReadings(unit({ mode: 1 })).cooling, false);
    assert.equal(unitReadings(unit({ mode: -1 })).cooling, null);
    assert.equal(unitReadings(unit({})).pumpRunning, null);
  });

  it('leaves out probes the unit does not have', () => {
    const readings = unitReadings(unit({
      outdoorAmbientTemp: -127, waterInletTemp: -67, waterTempSetting: 0, waterPressure: 0, pumpSpeed: -1,
    }));
    assert.equal(readings.outdoorTemperature, null);
    assert.equal(readings.waterInletTemperature, null);
    assert.equal(readings.waterTargetTemperature, null);
    assert.equal(readings.waterPressure, null);
    assert.equal(readings.pumpSpeed, null);
  });

  it('takes the compressor from its frequency without status flags', () => {
    assert.equal(unitReadings(unit({ ouHz: 45 })).compressorRunning, true);
    assert.equal(unitReadings(unit({ ouHz: 0 })).compressorRunning, false);
    assert.equal(unitReadings(unit({})).compressorRunning, null);
  });

  it('reports the first alarm of the unit or of its zones', () => {
    assert.equal(unitReadings(unit({ alarmNumber: 0 })).alarmCode, 0);
    assert.equal(unitReadings(unit({ alarmNumber: 0 }, { alarmCode: 23 })).alarmCode, 23);
    const zone = { parentId: 751, alarmCode: 41 } as never;
    assert.equal(unitReadings(unit({ alarmNumber: 0 }), [zone]).alarmCode, 41);
    assert.equal(unitReadings({ id: 751, heatingStatus: {} }).alarmCode, null);
  });
});
