import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  Mode, WATER_HEATER_MIN_TEMPERATURE, ZoneType, circuitForZone, findIndoorUnit, indoorSection,
  parseElements, redact, temperatureLimits, zoneKey,
} from '../lib/csnet/index.js';
import { fixture } from './helpers/fakeCsnet.js';

const ELEMENTS = fixture('ha-yutaki-s/elements.json');
const DEVICES = fixture('ha-yutaki-s/installation_devices.json');

describe('parseElements', () => {
  it('reads the zones of a Yutaki S with two room circuits', () => {
    const parsed = parseElements(ELEMENTS);
    assert.ok(parsed);
    assert.equal(parsed.zones.length, 2);
    const [c1, c2] = parsed.zones;
    assert.equal(c1.zoneType, ZoneType.C1_AIR);
    assert.equal(c1.roomName, 'Étage');
    assert.equal(c1.parentId, 6996);
    assert.equal(c1.mode, Mode.HEAT);
    assert.equal(c1.onOff, 1);
    assert.equal(c1.settingTemperature, 19);
    assert.equal(c1.currentTemperature, 20.5);
    assert.equal(c1.ecoComfort, 1);
    assert.equal(c1.hasBoost, false);
    assert.equal(c1.key, zoneKey(c1.deviceId, c1.roomId, 1));
    assert.equal(c2.zoneType, ZoneType.C2_AIR);
    assert.equal(c2.settingTemperature, 19.5);
    assert.notEqual(c1.key, c2.key);
    assert.ok(Object.keys(parsed.deviceStatus).length > 0);
  });

  it('reads the zones of the two-zone sample', () => {
    const parsed = parseElements(fixture('elements_two_zones.json'));
    assert.equal(parsed?.zones.length, 2);
    assert.equal(parsed?.weatherTemperature, 9);
  });

  it('names a zone without room', () => {
    const parsed = parseElements({ status: 'success', data: { elements: [{ elementType: 3, parentId: 7 }] } });
    assert.equal(parsed?.zones[0].roomName, 'Room-7-0');
    assert.equal(parsed?.zones[0].deviceName, 'Remote');
    assert.equal(parsed?.zones[0].zoneType, ZoneType.DHW);
  });

  it('refuses an answer without success', () => {
    assert.equal(parseElements({ status: 'error' }), null);
    assert.equal(parseElements('nope'), null);
    assert.equal(parseElements(null), null);
  });
});

describe('installation devices', () => {
  it('finds the indoor unit of a zone, or the first one when the zone does not say', () => {
    const indoor = findIndoorUnit(DEVICES, 6996);
    assert.equal(indoor?.id, 6996);
    assert.equal(findIndoorUnit(DEVICES, 1), null, 'unknown id: no other unit');
    assert.equal(findIndoorUnit(DEVICES)?.id, 6996);
    assert.equal(findIndoorUnit({}), null);
    const status = indoorSection(DEVICES, 'heatingStatus', 6996);
    assert.ok(status && 'waterFlow' in status);
  });

  it('gives the target ranges the web app enforces', () => {
    const heat = temperatureLimits(ZoneType.C1_AIR, Mode.HEAT, DEVICES, 6996);
    assert.ok(heat.min !== null && heat.max !== null && heat.min < heat.max);
    const dhw = temperatureLimits(ZoneType.DHW, Mode.HEAT, DEVICES, 6996);
    assert.equal(dhw.min, WATER_HEATER_MIN_TEMPERATURE);
    assert.ok(dhw.max !== null && dhw.max > dhw.min);
    assert.deepEqual(temperatureLimits(ZoneType.SWIMMING_POOL, Mode.HEAT, null), { min: 24, max: 33 });
    assert.deepEqual(temperatureLimits(ZoneType.C1_AIR, Mode.HEAT, null), { min: null, max: null });
  });

  it('falls back to the defaults for 0 and -1', () => {
    const devices = { data: [{ indoors: [{ id: 1, heatingStatus: { heatMinC1: 0, heatMaxC1: -1, dhwMax: 55 } }] }] };
    assert.deepEqual(temperatureLimits(ZoneType.C1_WATER, Mode.HEAT, devices), { min: 20, max: 80 });
    assert.deepEqual(temperatureLimits(ZoneType.DHW, Mode.HEAT, devices), { min: 30, max: 55 });
  });

  it('takes the cooling limits in cool mode only', () => {
    const devices = {
      data: [{
        indoors: [{
          id: 1,
          heatingStatus: {
            heatMinC1: 25, heatMaxC1: 55, coolMinC1: 10, coolMaxC1: 22,
          },
        }],
      }],
    };
    assert.deepEqual(temperatureLimits(ZoneType.C1_WATER, Mode.COOL, devices), { min: 10, max: 22 });
    assert.deepEqual(temperatureLimits(ZoneType.C1_WATER, Mode.HEAT, devices), { min: 25, max: 55 });
    assert.deepEqual(temperatureLimits(ZoneType.C1_WATER, Mode.AUTO, devices), { min: 25, max: 55 }, 'auto heats with the heating target');
    assert.deepEqual(temperatureLimits(ZoneType.C1_WATER, null, devices), { min: 25, max: 55 });
  });
});

describe('helpers', () => {
  it('maps zones to circuits', () => {
    assert.deepEqual(circuitForZone(ZoneType.C1_WATER), { circuit: 1, water: true });
    assert.deepEqual(circuitForZone(ZoneType.C2_WATER), { circuit: 2, water: true });
    assert.deepEqual(circuitForZone(ZoneType.C2_AIR), { circuit: 2, water: false });
  });

  it('redacts secrets at any depth', () => {
    const out = redact({ username: 'me', data: [{ latitude: '1', name: 'keep', iduSerial: 'X' }] });
    assert.deepEqual(out, { username: '**REDACTED**', data: [{ latitude: '**REDACTED**', name: 'keep', iduSerial: '**REDACTED**' }] });
    assert.deepEqual(redact({ adminName: 'Jane', note: 'mail jane@example.com', n: 3 }), { adminName: '**REDACTED**', note: '**REDACTED**', n: 3 });
  });
});
