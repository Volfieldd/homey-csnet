/**
 * Probe: sign in to CSNet Manager with the credentials of `.env`, read everything the app
 * reads, print a summary and save the answers, redacted, under fixtures/raw/<date>/.
 *
 *   npm run probe
 *
 * `.env` (never committed):
 *   CSNET_USERNAME=...
 *   CSNET_PASSWORD=...
 *
 * fixtures/raw/ is ignored by git: read the files before copying any into test/fixtures/.
 * Nothing is sent to the unit: this script only reads.
 */

import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  CsnetClient, ZoneType, findIndoorUnit, isObject, redact, temperatureLimits,
} from '../lib/csnet/index.js';

const ZONE_NAMES: Record<number, string> = {
  [ZoneType.C1_AIR]: 'C1 (room control)',
  [ZoneType.C2_AIR]: 'C2 (room control)',
  [ZoneType.DHW]: 'Hot water tank',
  [ZoneType.SWIMMING_POOL]: 'Swimming pool',
  [ZoneType.C1_WATER]: 'C1 (water control)',
  [ZoneType.C2_WATER]: 'C2 (water control)',
};

/** Names of places and installations can be an address: hide them in the saved files. */
const HIDDEN = '**REDACTED**';
/** Names the user gave (gateway, rooms): they often say where the house is. */
const NAME_KEYS = new Set(['name', 'deviceName', 'parentName']);

function hideNamesDeep(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(hideNamesDeep);
  if (!isObject(value)) return value;
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [
    key,
    NAME_KEYS.has(key) && typeof item === 'string' ? HIDDEN : hideNamesDeep(item),
  ]));
}

function hideNames(description: string, answer: unknown): unknown {
  const named = ['elements', 'installation devices', 'installations'];
  return named.includes(description) ? hideNamesDeep(answer) : answer;
}

async function main(): Promise<void> {
  if (existsSync('.env')) process.loadEnvFile('.env');
  const username = process.env.CSNET_USERNAME;
  const password = process.env.CSNET_PASSWORD;
  if (!username || !password) {
    console.error('Set CSNET_USERNAME and CSNET_PASSWORD in .env');
    process.exitCode = 1;
    return;
  }

  const answers = new Map<string, unknown>();
  const client = new CsnetClient({
    username,
    password,
    log: (...args) => console.log('[csnet]', ...args),
    onAnswer: (description, answer) => answers.set(description, answer),
  });

  if (!(await client.login())) {
    console.error('Login failed:', Object.fromEntries(client.problems));
    process.exitCode = 1;
    return;
  }

  const elements = await client.getElements();
  const devices = await client.getInstallationDevices();
  await client.getInstallationAlarms();
  await client.getInstallations();
  await client.getPowerData();

  const dir = join('fixtures', 'raw', new Date().toISOString().replaceAll(':', '-').slice(0, 19));
  mkdirSync(dir, { recursive: true });
  for (const [description, answer] of answers) {
    const file = join(dir, `${description.replaceAll(' ', '_')}.json`);
    writeFileSync(file, `${JSON.stringify(redact(hideNames(description, answer)), null, 2)}\n`);
  }

  console.log('\n=== Zones ===');
  for (const zone of elements?.zones ?? []) {
    const limits = temperatureLimits(zone.zoneType ?? -1, zone.mode, devices, zone.parentId);
    console.log({
      zone: ZONE_NAMES[zone.zoneType ?? -1] ?? `elementType ${zone.zoneType}`,
      room: zone.roomName,
      onOff: zone.onOff,
      mode: zone.mode,
      ecoComfort: zone.ecoComfort,
      current: zone.currentTemperature,
      setting: zone.settingTemperature,
      limits,
      hasBoost: zone.hasBoost,
      doingBoost: zone.doingBoost,
      operationStatus: zone.operationStatus,
      alarmCode: zone.alarmCode,
    });
  }

  console.log('\n=== Indoor units ===');
  const parentIds = new Set((elements?.zones ?? []).map((zone) => zone.parentId));
  for (const parentId of parentIds) {
    const indoor = findIndoorUnit(devices, parentId);
    if (!indoor) continue;
    const status = isObject(indoor.heatingStatus) ? indoor.heatingStatus : {};
    console.log({
      id: indoor.id,
      yutaki: indoor.yutaki,
      modelCode: indoor.modelCode,
      iduModel: indoor.iduModel,
      oduModel: indoor.oduModel,
      readIduModel: indoor.readIduModel,
      readOduModel: indoor.readOduModel,
      unitModel: status.unitModel,
      heatingStatusFields: Object.keys(status).length,
      hotWater: {
        tempDHW: status.tempDHW,
        settingTempDHW: status.settingTempDHW,
        dhwMax: status.dhwMax,
        boostDHW: status.boostDHW,
        antiLegionellaStatusDHW: status.antiLegionellaStatusDHW,
        antiLegionellaSettingDHW: status.antiLegionellaSettingDHW,
      },
      water: {
        flow: status.waterFlow,
        pressure: status.waterPressure,
        inlet: status.waterInletTemp,
        outlet: status.waterOutletTemp,
        otcTypeHeatC1: status.otcTypeHeatC1,
      },
    });
  }

  console.log(`\nAnswers saved, redacted, in ${dir}/ (${[...answers.keys()].join(', ')})`);
  if (client.problems.size > 0) console.log('Problems:', Object.fromEntries(client.problems));
}

main().catch((err: unknown) => {
  console.error(err);
  process.exitCode = 1;
});
