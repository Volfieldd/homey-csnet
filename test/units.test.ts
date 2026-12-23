import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  IMPERIAL_UNITS, METRIC_UNITS, formatValue, fromDisplay, resolveUnits, symbolOf, toDisplay, type Units,
} from '../lib/units.js';

describe('units chosen', () => {
  it('follows the Homey for what the user did not choose', () => {
    assert.deepEqual(resolveUnits({}, 'metric'), METRIC_UNITS);
    assert.deepEqual(resolveUnits({}, 'imperial'), IMPERIAL_UNITS);
    assert.deepEqual(resolveUnits({ temperature: 'auto', pressure: null }, 'imperial'), IMPERIAL_UNITS);
    assert.deepEqual(resolveUnits({}, undefined), METRIC_UNITS);
  });

  it('takes each choice on its own and ignores unknown values', () => {
    assert.deepEqual(resolveUnits({ pressure: 'psi' }, 'metric'), { temperature: 'celsius', pressure: 'psi', flow: 'lpm' });
    assert.deepEqual(resolveUnits({ temperature: 'celsius', flow: 'm3h' }, 'imperial'), { temperature: 'celsius', pressure: 'psi', flow: 'm3h' });
    assert.deepEqual(resolveUnits({ temperature: 'kelvin', pressure: 7 }, 'metric'), METRIC_UNITS);
  });
});

describe('conversions', () => {
  const units = (choice: Partial<Units>): Units => ({ ...METRIC_UNITS, ...choice });

  it('converts temperatures, and temperature differences without the offset', () => {
    assert.equal(toDisplay(20, 'temperature', units({ temperature: 'fahrenheit' })), 68);
    assert.equal(toDisplay(-40, 'temperature', units({ temperature: 'fahrenheit' })), -40);
    assert.equal(toDisplay(21.5, 'temperature', units({ temperature: 'fahrenheit' })), 70.7);
    assert.equal(toDisplay(5, 'temperature_delta', units({ temperature: 'fahrenheit' })), 9);
    assert.equal(toDisplay(21.54, 'temperature', METRIC_UNITS), 21.5);
  });

  it('converts pressure and flow, rounded to what is worth showing', () => {
    assert.equal(toDisplay(1.5, 'pressure', units({ pressure: 'psi' })), 21.8);
    assert.equal(toDisplay(1.5, 'pressure', units({ pressure: 'kpa' })), 150);
    assert.equal(toDisplay(1.234, 'pressure', METRIC_UNITS), 1.23);
    assert.equal(toDisplay(20, 'flow', units({ flow: 'gpm' })), 5.28);
    assert.equal(toDisplay(20, 'flow', units({ flow: 'm3h' })), 1.2);
  });

  it('goes back to the app units', () => {
    const imperial = units({ temperature: 'fahrenheit', pressure: 'psi', flow: 'gpm' });
    assert.ok(Math.abs(fromDisplay(68, 'temperature', imperial) - 20) < 1e-9);
    assert.ok(Math.abs(fromDisplay(9, 'temperature_delta', imperial) - 5) < 1e-9);
    assert.ok(Math.abs(fromDisplay(14.5037738, 'pressure', imperial) - 1) < 1e-9);
    assert.ok(Math.abs(fromDisplay(150, 'pressure', units({ pressure: 'kpa' })) - 1.5) < 1e-9);
    assert.ok(Math.abs(fromDisplay(1.2, 'flow', units({ flow: 'm3h' })) - 20) < 1e-9);
    assert.ok(Math.abs(fromDisplay(5.2834, 'flow', imperial) - 20) < 1e-3);
  });

  it('writes a value with its symbol and the decimal mark of the language', () => {
    assert.equal(formatValue(1.5, 'pressure', METRIC_UNITS, ','), '1,5 bar');
    assert.equal(formatValue(3, 'pressure', units({ pressure: 'psi' })), '43.5 psi');
    assert.equal(formatValue(19, 'temperature', units({ temperature: 'fahrenheit' })), '66.2 °F');
    assert.equal(symbolOf('flow', units({ flow: 'm3h' })), 'm³/h');
  });
});
