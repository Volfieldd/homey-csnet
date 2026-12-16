/*
 * Derived from CSNet Home for Home Assistant
 *   https://github.com/mmornati/home-assistant-csnet-home
 *   Copyright Marco Mornati (mmornati) and the project's contributors
 *   Licensed under the Apache License, Version 2.0
 * Upstream: tests/test_alarm_codes.py
 * Modified for Homey: TypeScript port of the Yutaki cases.
 * See CREDITS.md and NOTICE.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  cleanText, decodeCode, describeAlarm, displayCode, hasAlarmLetter, reverseBcd, type Texts,
} from '../lib/alarm.js';
import { fixture } from './helpers/fakeCsnet.js';

const french = (fixture('translations/french_alarms.json') as { translations: Texts }).translations;
const english = (fixture('translations/english_alarms.json') as { translations: Texts }).translations;

describe('alarm codes', () => {
  it('describes alarm 18 of a Yutaki: text and origin', () => {
    const details = describeAlarm(18, {}, french)!;
    assert.equal(details.display, '18');
    assert.equal(details.description, 'Anomalie de la sonde auxiliaire 1');
    assert.equal(details.origin, 'Unité intérieure');
    assert.equal(details.checkPoints, null);
    assert.equal(describeAlarm(18, {}, english)!.description, 'Auxiliary sensor 1 thermistor anomaly');
  });

  it('keeps the line breaks of the check points, without HTML', () => {
    const points = describeAlarm(11, {}, french)!.checkPoints!;
    assert.ok(points.startsWith('Sonde déconnectée'));
    assert.ok(points.includes('\n'));
    assert.ok(!points.includes('<'));
  });

  it('reads the S80 text for code 19', () => {
    assert.equal(describeAlarm(19, { unitModel: 0 }, french)!.description, cleanText(french.STR_ALARM_EXP_19));
    assert.equal(describeAlarm(19, { unitModel: 2 }, french)!.description, cleanText(french['WaterModuleAlarm.19.s80']));
  });

  it('takes the origin from the unit model and the outdoor unit', () => {
    assert.equal(describeAlarm(11, {}, french)!.origin, 'Unité intérieure');
    assert.equal(describeAlarm(11, { ouCode: 8 }, french)!.origin, french.STR_ORIGIN_OUTDOOR);
    assert.equal(describeAlarm(18, { unitModel: 3 }, french)!.origin, french.STR_YUTAKI_M);
    assert.equal(describeAlarm(26, {}, french)!.origin, 'Unité intérieure');
    assert.equal(describeAlarm(26, { ouCode: 8 }, french)!.origin, french.STR_ORIGIN_OUTDOOR);
    assert.equal(describeAlarm(2, {}, french)!.origin, french.STR_REFRIGERANT_CYCLE);
  });

  it('decodes codes with a letter as CSNet Manager does', () => {
    // the low byte 44 stands for 3E: (3 + 1) * 10 + (14 - 10)
    const details = describeAlarm(0x0100 | 44, {}, french)!;
    assert.equal(details.display, '3E');
    assert.equal(details.description, french.STR_ALARM_EXP_3E);
    assert.equal(details.origin, french.STR_ORIGIN_INVERTER);
  });

  it('points to the service manual for a code without text', () => {
    const details = describeAlarm(99, {}, french)!;
    assert.equal(details.description, 'Consultez le manuel de maintenance');
    assert.equal(details.origin, null);
  });

  it('describes the lost connection of the IoT module', () => {
    const details = describeAlarm(-1, {}, french)!;
    assert.equal(details.display, '-1');
    assert.equal(details.description, "La connexion au serveur est perdue. L'interface IOT a cessé de communiquer avec le serveur");
    assert.match(describeAlarm(-1)!.description!, /^Cloud connection lost\. /);
  });

  it('makes nothing up without texts', () => {
    const details = describeAlarm(18)!;
    assert.equal(details.display, '18');
    assert.equal(details.description, null);
    assert.equal(details.origin, null);
  });

  it('has no alarm for 0 or a missing code', () => {
    for (const code of [null, undefined, 0, 1.5]) assert.equal(describeAlarm(code, {}, french), null);
  });

  it('has no check points on a Yutampo', () => {
    assert.equal(describeAlarm(11, { unitModel: 5 }, french)!.checkPoints, null);
  });

  it('helps with codes as CSNet Manager does', () => {
    assert.ok(hasAlarmLetter(0x0162));
    assert.ok(!hasAlarmLetter(62));
    assert.equal(reverseBcd(62), 92);
    assert.equal(reverseBcd(44), 62);
    assert.deepEqual(decodeCode(0x0100 | 44), { value: 62, bcd: true });
    assert.deepEqual(decodeCode(18), { value: 18, bcd: false });
    assert.equal(displayCode(null), '0');
    assert.equal(displayCode(0), '0');
    assert.equal(displayCode(-1), '-1');
    assert.equal(displayCode(100), '100');
    assert.equal(displayCode(0xff62), '92');
  });

  it('cleans CSNet texts', () => {
    assert.equal(cleanText('A<br>B <b>bold</b>&amp;  more<br/><br />'), 'A\nB bold& more');
    assert.equal(cleanText('caf&#233; &#x41;'), 'café A');
    assert.equal(cleanText('bad &#99999999; &#x110000; &#0;'), 'bad &#99999999; &#x110000; &#0;', 'invalid code points are kept');
    assert.equal(cleanText('  '), null);
    assert.equal(cleanText(null), null);
  });
});
