import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';
import { CsnetClient } from '../lib/csnet/index.js';
import {
  boundPollInterval, CsnetService, DEVICES_STALE_MS, ENERGY_INTERVAL_MS, ENERGY_RETRY_MS, TEXTS_RETRY_MS, REFRESH_AFTER_ORDER_MS,
  type CsnetFailure, type CsnetSnapshot, type Timers,
} from '../lib/CsnetService.js';
import {
  FakeClock, FakeCsnet, fixture, json,
} from './helpers/fakeCsnet.js';

interface Timer {
  callback: () => void;
  ms: number;
}

class FakeTimers implements Timers<number> {

  readonly timeouts = new Map<number, Timer>();
  readonly intervals = new Map<number, Timer>();
  private next = 1;

  setTimeout(callback: () => void, ms: number): number {
    const id = this.next++;
    this.timeouts.set(id, { callback, ms });
    return id;
  }

  clearTimeout(handle: number): void {
    this.timeouts.delete(handle);
  }

  setInterval(callback: () => void, ms: number): number {
    const id = this.next++;
    this.intervals.set(id, { callback, ms });
    return id;
  }

  clearInterval(handle: number): void {
    this.intervals.delete(handle);
  }

  /** Run the timeouts that are due, as if their time came. */
  fireTimeouts(): void {
    for (const [id, { callback }] of [...this.timeouts]) {
      this.timeouts.delete(id);
      callback();
    }
  }

}

describe('CsnetService', () => {
  let server: FakeCsnet;
  let clock: FakeClock;
  let timers: FakeTimers;
  let service: CsnetService;

  beforeEach(() => {
    server = new FakeCsnet();
    clock = new FakeClock();
    timers = new FakeTimers();
    server.authed('GET /data/elements', () => json(fixture('ha-yutaki-s/elements.json')));
    server.authed('GET /data/installationdevices', () => json(fixture('ha-yutaki-s/installation_devices.json')));
    const client = new CsnetClient({
      username: server.username, password: server.password, baseUrl: 'https://csnet.test', fetch: server.fetch, now: clock.now, sleep: clock.sleep,
    });
    service = new CsnetService(client, timers, clock.now, 1_000);
  });

  it('polls at least every minute and emits the readings', async () => {
    const updates: CsnetSnapshot[] = [];
    service.on('update', (snapshot: CsnetSnapshot) => updates.push(snapshot));
    service.start();
    await service.refresh();
    assert.equal(updates.length, 1);
    assert.equal(updates[0]?.elements.zones.length, 2);
    assert.ok(updates[0]?.devices);
    const [interval] = [...timers.intervals.values()];
    assert.equal(interval?.ms, 60_000, 'the polling floor applies');
  });

  it('reads at a new interval from now on, and keeps one timer', async () => {
    service.start();
    await service.refresh();
    service.setPollInterval(5 * 60_000);
    assert.equal(service.pollInterval, 5 * 60_000);
    assert.deepEqual([...timers.intervals.values()].map((timer) => timer.ms), [5 * 60_000]);
    service.setPollInterval(60 * 60_000);
    assert.deepEqual([...timers.intervals.values()].map((timer) => timer.ms), [10 * 60_000]);
    service.stop();
    service.setPollInterval(60_000);
    assert.equal(timers.intervals.size, 0, 'a stopped service starts no timer');
  });

  it('shares one read between parallel callers', async () => {
    await Promise.all([service.refresh(), service.refresh(), service.refresh()]);
    assert.equal(server.count('GET /data/elements'), 1);
  });

  it('keeps the previous unit readings when a poll misses them', async () => {
    await service.refresh();
    server.routes.set('GET /data/installationdevices', () => ({ status: 500, body: '' }));
    const snapshot = await service.refresh();
    assert.ok(snapshot?.devices);
    assert.equal(snapshot.devicesStale, false);
    clock.time += DEVICES_STALE_MS;
    const later = await service.refresh();
    assert.equal(later?.devices, null, 'not for ever: frozen readings would look current');
    assert.equal(later?.devicesStale, true);
  });

  it('does not call a units list missing at start stale', async () => {
    server.routes.set('GET /data/installationdevices', () => ({ status: 500, body: '' }));
    service.start();
    const snapshot = await service.refresh();
    assert.equal(snapshot?.devices, null);
    assert.equal(snapshot?.devicesStale, false);
    service.stop();
  });

  it('counts failed polls and clears the count on success', async () => {
    const failures: CsnetFailure[] = [];
    service.on('failure', (failure: CsnetFailure) => failures.push(failure));
    server.routes.set('GET /data/elements', () => ({ status: 500, body: '' }));
    await service.refresh();
    await service.refresh();
    assert.deepEqual(failures.map((failure) => failure.consecutiveFailures), [1, 2]);
    assert.equal(failures[1]?.authFailed, false);
    assert.ok(failures[1]?.problems.elements);
    server.authed('GET /data/elements', () => json(fixture('ha-yutaki-s/elements.json')));
    await service.refresh();
    assert.equal(service.consecutiveFailures, 0);
  });

  it('reads again after an order, and stops cleanly', async () => {
    service.refreshSoon();
    assert.deepEqual([...timers.timeouts.values()].map((timeout) => timeout.ms), REFRESH_AFTER_ORDER_MS);
    timers.fireTimeouts();
    // both timeouts fired at once: one read, which this call joins
    await service.refresh();
    assert.equal(server.count('GET /data/elements'), 1, 'the two reads were shared');
    service.refreshSoon();
    service.start();
    service.stop();
    assert.equal(timers.timeouts.size, 0);
    assert.equal(timers.intervals.size, 0);
  });

  it('reads once after orders in a row', () => {
    service.refreshSoon();
    service.refreshSoon();
    service.refreshSoon();
    assert.equal(timers.timeouts.size, REFRESH_AFTER_ORDER_MS.length);
  });

  it('reads the energy records every 15 minutes and keeps the last ones', async () => {
    let energyOk = true;
    server.authed('GET /data/power/indoors', () => (energyOk ? json({ data: [{ indoorId: 6996, monthly: [] }] }) : { status: 500, body: '' }));
    const first = await service.refresh();
    assert.deepEqual(first?.energy, [{ indoorId: 6996, monthly: [] }]);
    await service.refresh();
    assert.equal(server.count('GET /data/power/indoors'), 1, 'not at every poll');

    clock.time += ENERGY_INTERVAL_MS;
    energyOk = false;
    const later = await service.refresh();
    assert.equal(server.count('GET /data/power/indoors'), 2);
    assert.deepEqual(later?.energy, [{ indoorId: 6996, monthly: [] }], 'a failed read keeps the last records');

    // and is tried again soon, not a whole interval later
    energyOk = true;
    clock.time += ENERGY_RETRY_MS;
    await service.refresh();
    assert.equal(server.count('GET /data/power/indoors'), 3);
  });

  it('reads CSNet texts once, English filling what the language misses', async () => {
    const reads: string[] = [];
    let frenchOk = false;
    server.authed('GET /translations/english.json', () => {
      reads.push('en');
      return json({ name: 'English', translations: { A: 'a', B: 'b' } });
    });
    server.authed('GET /translations/french.json', () => {
      reads.push('fr');
      return frenchOk ? json({ name: 'Français', translations: { A: 'à' } }) : { status: 500, body: '' };
    });

    assert.equal(await service.getTexts('fr'), null, 'a file that cannot be read gives no texts');
    assert.equal(await service.getTexts('fr'), null, 'and is not read again at once');
    assert.deepEqual(reads, ['en', 'fr']);

    frenchOk = true;
    clock.time += TEXTS_RETRY_MS;
    assert.deepEqual(await service.getTexts('fr'), { A: 'à', B: 'b' });
    assert.deepEqual(await service.getTexts('fr'), { A: 'à', B: 'b' });
    assert.deepEqual(await service.getTexts('en'), { A: 'a', B: 'b' });
    assert.deepEqual(reads, ['en', 'fr', 'en', 'fr', 'en'], 'each language is read once');

    // a language CSNet has no file for: English, read once
    assert.deepEqual(await service.getTexts('sv'), { A: 'a', B: 'b' });
    assert.deepEqual(reads, ['en', 'fr', 'en', 'fr', 'en', 'en']);
  });
});

describe('poll interval', () => {
  it('is bounded between 1 and 10 minutes', () => {
    assert.equal(boundPollInterval(30_000), 60_000);
    assert.equal(boundPollInterval(5 * 60_000), 5 * 60_000);
    assert.equal(boundPollInterval(60 * 60_000), 10 * 60_000);
    assert.equal(boundPollInterval('x'), 60_000);
    assert.equal(boundPollInterval(0), 60_000);
  });
});
