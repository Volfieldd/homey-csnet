import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  after, before, describe, it,
} from 'node:test';
import {
  daysBefore, Journal, JOURNAL_COLUMNS, journalLine,
} from '../lib/journal.js';
import { journalRow } from '../lib/journalRow.js';
import type { CsnetZone } from '../lib/csnet/types.js';
import type { UnitReadings } from '../lib/unit.js';

describe('journal', () => {
  let folder = '';
  before(async () => {
    folder = await mkdtemp(join(tmpdir(), 'journal-'));
  });
  after(async () => {
    await rm(folder, { recursive: true, force: true });
  });

  it('leaves unknown values empty, keeps zeros and writes booleans as 1 and 0', () => {
    const cells = journalLine({
      time: 't', compressor: false, compressor_hz: 0, outdoor: -3, c1_status: 'a;b',
    }).split(';');
    assert.equal(cells.length, JOURNAL_COLUMNS.length);
    const cell = (name: typeof JOURNAL_COLUMNS[number]) => cells[JOURNAL_COLUMNS.indexOf(name)];
    assert.equal(cell('compressor'), '0');
    assert.equal(cell('compressor_hz'), '0');
    assert.equal(cell('outdoor'), '-3');
    assert.equal(cell('water_in'), '');
    assert.equal(cell('c1_status'), 'a b');
  });

  it('writes one file a day with its header once', async () => {
    const journal = new Journal(join(folder, 'days'));
    await Promise.all([journal.append('2026-12-23', { unit: 1 }), journal.append('2026-12-23', { unit: 2 })]);
    const lines = (await journal.read('2026-12-23'))!.trim().split('\n');
    assert.equal(lines.length, 3);
    assert.equal(lines[0], JOURNAL_COLUMNS.join(';'));
    assert.deepEqual(await journal.days(), ['2026-12-23']);
  });

  it('drops the days older than 90', async () => {
    assert.equal(daysBefore('2026-03-01', 1), '2026-02-28');
    const journal = new Journal(join(folder, 'old'));
    await journal.append(daysBefore('2026-12-23', 90), {});
    await journal.append(daysBefore('2026-12-23', 89), {});
    await journal.append('2026-12-23', {});
    assert.deepEqual(await journal.days(), ['2026-12-23', daysBefore('2026-12-23', 89)]);
  });

  it('reads nothing but a day, and can be emptied', async () => {
    const journal = new Journal(join(folder, 'clear'));
    await journal.append('2026-12-23', {});
    assert.equal(await journal.read('../clear/2026-12-23'), null);
    assert.equal(await journal.read(undefined), null);
    await journal.clear();
    assert.deepEqual(await journal.days(), []);
  });
});

describe('journal row', () => {
  it('takes the zones of its own unit and names the phase', () => {
    const readings = { compressorRunning: true, defrosting: false, compressorFrequency: 40 } as UnitReadings;
    const zone = {
      parentId: 7, zoneType: 3, operationStatus: null, currentTemperature: 50, settingTemperature: 54, doingBoost: false,
    } as CsnetZone;
    const row = journalRow(7, null, true, readings, [zone, { ...zone, parentId: 8, currentTemperature: 1 }], 0);
    assert.equal(row.phase, 'dhw');
    assert.equal(row.dhw_temperature, 50);
    assert.equal(row.time, '1970-01-01T00:00:00.000Z');
    assert.equal(row.last_contact, null);
  });
});
