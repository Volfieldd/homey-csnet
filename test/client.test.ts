import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';
import {
  AUTH_FAILED_RETRY_MS, CsnetClient, LOGIN_BACKOFF_BASE_MS, MAX_AUTH_REJECTIONS, MAX_RESPONSE_BYTES, MAX_WAITING_ORDERS,
  WRITE_SPACING_MS, ZoneType,
} from '../lib/csnet/index.js';
import {
  FakeClock, FakeCsnet, LOGIN_PAGE, fixture, json,
} from './helpers/fakeCsnet.js';

const ELEMENTS = fixture('ha-yutaki-s/elements.json');
const DEVICES = fixture('ha-yutaki-s/installation_devices.json');

function makeClient(server: FakeCsnet, clock: FakeClock, password = server.password): CsnetClient {
  return new CsnetClient({
    username: server.username,
    password,
    baseUrl: 'https://csnet.test',
    fetch: server.fetch,
    now: clock.now,
    sleep: clock.sleep,
  });
}

describe('CsnetClient login', () => {
  let server: FakeCsnet;
  let clock: FakeClock;

  beforeEach(() => {
    server = new FakeCsnet();
    clock = new FakeClock();
  });

  it('signs in with the XSRF token, the web app form and the session cookie', async () => {
    const client = makeClient(server, clock);
    assert.equal(await client.login(), true);
    assert.equal(client.isLoggedIn, true);

    const post = server.requests.find((request) => request.method === 'POST' && request.path === '/login');
    assert.ok(post);
    const form = new URLSearchParams(post.body);
    assert.equal(form.get('_csrf'), 'xsrf-1');
    assert.equal(form.get('password'), 'p#ss', 'the web app replaces % with #');
    assert.equal(form.get('password_unsanitized'), 'p%ss');
    assert.match(post.headers.cookie ?? '', /acceptedCookies=yes/);
    assert.match(post.headers.cookie ?? '', /XSRF-TOKEN=xsrf-1/);
    // the redirect after the login was followed with the new session cookie
    const home = server.requests.at(-1);
    assert.equal(home?.path, '/');
    assert.match(home?.headers.cookie ?? '', /SESSION=s1/);
  });

  it('signs in only once for parallel callers', async () => {
    const client = makeClient(server, clock);
    const results = await Promise.all([client.login(), client.login(), client.login()]);
    assert.deepEqual(results, [true, true, true]);
    assert.equal(server.count('POST /login'), 1);
  });

  it('backs off after refused credentials and reports them after repeated refusals', async () => {
    const client = makeClient(server, clock, 'wrong');
    assert.equal(await client.login(), false);
    assert.equal(client.authRejections, 1);
    assert.equal(client.problems.get('login')?.problem, 'login_rejected');
    assert.equal(client.loginBackoffRemainingMs, LOGIN_BACKOFF_BASE_MS);

    // within the backoff: no request at all
    const before = server.requests.length;
    assert.equal(await client.login(), false);
    assert.equal(server.requests.length, before);
    assert.equal(client.problems.get('login')?.problem, 'login_waiting');

    // the delay doubles
    clock.time += LOGIN_BACKOFF_BASE_MS;
    assert.equal(await client.login(), false);
    assert.equal(client.loginBackoffRemainingMs, 2 * LOGIN_BACKOFF_BASE_MS);

    for (let i = 2; i < MAX_AUTH_REJECTIONS; i++) {
      clock.time += client.loginBackoffRemainingMs;
      await client.login();
    }
    assert.equal(client.authFailed, true);
    // then rarely, until a repair gives new credentials: the account must not get locked
    assert.equal(client.loginBackoffRemainingMs, AUTH_FAILED_RETRY_MS);
  });

  it('validates credentials', async () => {
    const base = { username: server.username, baseUrl: 'https://csnet.test', fetch: server.fetch };
    assert.equal(await new CsnetClient({ ...base, password: server.password }).login(), true);
    assert.equal(await new CsnetClient({ ...base, password: 'nope' }).login(), false);
  });

  it('reports a site that cannot be reached without throwing', async () => {
    const client = new CsnetClient({
      username: 'a',
      password: 'b',
      fetch: async () => {
        throw new TypeError('fetch failed');
      },
      now: clock.now,
    });
    assert.equal(await client.login(), false);
    assert.equal(client.problems.get('login')?.problem, 'no_connection');
  });
});

describe('CsnetClient reads', () => {
  let server: FakeCsnet;
  let clock: FakeClock;

  beforeEach(() => {
    server = new FakeCsnet();
    clock = new FakeClock();
    server.authed('GET /data/elements', () => json(ELEMENTS));
    server.authed('GET /data/installationdevices', () => json(DEVICES));
  });

  it('reads and parses the zones', async () => {
    const client = makeClient(server, clock);
    const elements = await client.getElements();
    assert.ok(elements);
    assert.equal(elements.zones.length, 2);
    assert.deepEqual(elements.zones.map((zone) => zone.zoneType), [ZoneType.C1_AIR, ZoneType.C2_AIR]);
    const request = server.requests.find((r) => r.path === '/data/elements');
    assert.equal(request?.headers['x-requested-with'], 'XMLHttpRequest');
  });

  it('reads the installation devices of every installation', async () => {
    const client = makeClient(server, clock);
    const devices = await client.getInstallationDevices();
    assert.ok(devices);
    assert.equal(server.requests.find((r) => r.path === '/data/installationdevices')?.search, '?installationId=-1');
  });

  it('signs in again once when the session expired, then retries', async () => {
    const client = makeClient(server, clock);
    assert.ok(await client.getElements());
    server.expired.add('s1');
    assert.ok(await client.getElements());
    assert.equal(server.count('POST /login'), 2);
  });

  it('gives up when the login page keeps coming back, and backs off', async () => {
    server.routes.set('GET /data/elements', () => ({ status: 200, body: LOGIN_PAGE }));
    const client = makeClient(server, clock);
    assert.equal(await client.getElements(), null);
    assert.equal(client.problems.get('elements')?.problem, 'login_failed');
    assert.ok(client.loginBackoffRemainingMs > 0);
  });

  it('keeps the session on an HTTP error', async () => {
    const client = makeClient(server, clock);
    await client.login();
    server.routes.set('GET /data/elements', () => ({ status: 500, body: 'oops' }));
    assert.equal(await client.getElements(), null);
    assert.equal(client.problems.get('elements')?.problem, 'http_error');
    assert.equal(client.isLoggedIn, true);
    assert.equal(server.count('POST /login'), 1);
  });

  it('reports unreadable JSON', async () => {
    server.authed('GET /data/elements', () => ({ status: 200, headers: { 'content-type': 'application/json' }, body: '{oops' }));
    const client = makeClient(server, clock);
    assert.equal(await client.getElements(), null);
    assert.equal(client.problems.get('elements')?.problem, 'unreadable_answer');
  });

  it('reports an answer without success', async () => {
    server.authed('GET /data/elements', () => json({ status: 'error' }));
    const client = makeClient(server, clock);
    assert.equal(await client.getElements(), null);
    assert.equal(client.problems.get('elements')?.problem, 'error_answer');
  });

  it('reports a timeout', async () => {
    const client = new CsnetClient({
      username: server.username,
      password: server.password,
      baseUrl: 'https://csnet.test',
      fetch: async (input, init) => {
        if (new URL(String(input)).pathname === '/data/elements') {
          const error = new Error('The operation was aborted due to timeout');
          error.name = 'TimeoutError';
          throw error;
        }
        return server.fetch(input, init);
      },
      now: clock.now,
    });
    assert.equal(await client.getElements(), null);
    assert.equal(client.problems.get('elements')?.problem, 'timeout');
  });

  it('does not sign in again for the energy records', async () => {
    server.routes.set('GET /data/power/indoors', () => ({ status: 200, body: LOGIN_PAGE }));
    const client = makeClient(server, clock);
    assert.equal(await client.getPowerData(), null);
    assert.equal(server.count('POST /login'), 1);
  });

  it('reads an answer without energy records as no records, not a failure', async () => {
    server.authed('GET /data/power/indoors', () => json({ status: 'success' }));
    const client = makeClient(server, clock);
    assert.deepEqual(await client.getPowerData(), []);
  });
});

describe('CsnetClient orders', () => {
  let server: FakeCsnet;
  let clock: FakeClock;
  let orders: URLSearchParams[];

  beforeEach(() => {
    server = new FakeCsnet();
    clock = new FakeClock();
    orders = [];
    server.authed('POST /data/indoor/heat_setting', (request) => {
      orders.push(new URLSearchParams(request.body));
      return { status: 200, body: '' };
    });
  });

  it('posts the order with the CSRF token', async () => {
    const client = makeClient(server, clock);
    assert.equal(await client.setDhwBoost(6996, true), true);
    assert.equal(orders.length, 1);
    assert.equal(orders[0]?.get('_csrf'), 'xsrf-1');
    assert.equal(orders[0]?.get('boostDHW'), '1');
    assert.equal(orders[0]?.get('indoorId'), '6996');
    const post = server.requests.find((r) => r.path === '/data/indoor/heat_setting');
    assert.equal(post?.headers['content-type'], 'application/x-www-form-urlencoded; charset=UTF-8');
  });

  it('sends orders one at a time, spaced apart', async () => {
    const client = makeClient(server, clock);
    const results = await Promise.all([
      client.setPreset(ZoneType.C1_AIR, 6996, 'eco'),
      client.setTemperature(ZoneType.C1_AIR, 6996, 1, 20.5),
      client.setDhwMode(6996, 'performance'),
    ]);
    assert.deepEqual(results, [true, true, true]);
    assert.deepEqual(orders.map((order) => [...order.keys()].find((key) => /^(ecoModeC1|settingTempRoomZ1|boostDHW)$/.test(key))), [
      'ecoModeC1', 'settingTempRoomZ1', 'boostDHW',
    ]);
    assert.deepEqual(clock.sleeps, [WRITE_SPACING_MS, WRITE_SPACING_MS]);
  });

  it('signs in again when the session expired during an order', async () => {
    const client = makeClient(server, clock);
    await client.login();
    server.expired.add('s1');
    assert.equal(await client.setDhwMode(6996, 'on'), true);
    assert.equal(server.count('POST /login'), 2);
    assert.equal(orders.length, 1);
  });

  it('reports a refused order', async () => {
    server.authed('POST /data/indoor/heat_setting', () => ({ status: 400, body: 'bad' }));
    const client = makeClient(server, clock);
    assert.equal(await client.setDhwMode(6996, 'off'), false);
    assert.equal(client.problems.get('set hot water mode off')?.problem, 'http_error');
  });

  it('keeps sending after a failed order', async () => {
    let fail = true;
    server.authed('POST /data/indoor/heat_setting', () => {
      if (fail) {
        fail = false;
        return { status: 500, body: '' };
      }
      return { status: 200, body: '' };
    });
    const client = makeClient(server, clock);
    const results = await Promise.all([client.setDhwMode(1, 'on'), client.setDhwBoost(1, false)]);
    assert.deepEqual(results, [false, true]);
  });

  it('sends only the newest of the waiting orders of a kind', async () => {
    const client = makeClient(server, clock);
    const results = await Promise.all([20, 21, 22].map((value) => client.setTemperature(ZoneType.C1_AIR, 6996, 1, value)));
    assert.deepEqual(results, [true, true, true]);
    assert.deepEqual(orders.map((order) => order.get('settingTempRoomZ1')), ['220']);
  });

  it('keeps orders of different kinds in the order they were given', async () => {
    const client = makeClient(server, clock);
    // tank off, boost on, tank off again: the last off must not join the first and pass the boost
    await Promise.all([client.setDhwMode(1, 'off'), client.setDhwMode(1, 'performance'), client.setDhwMode(1, 'off')]);
    assert.deepEqual(orders.map((order) => [order.get('runStopDHW'), order.get('boostDHW') ?? null]), [['0', null], ['1', '1'], ['0', null]]);
  });

  it('treats boost on and off as one kind, apart from on / off', async () => {
    const client = makeClient(server, clock);
    // a Flow switching the tank on and boosting it at once: both orders are sent
    assert.deepEqual(await Promise.all([client.setDhwMode(1, 'on'), client.setDhwMode(1, 'performance')]), [true, true]);
    assert.deepEqual(orders.map((order) => order.get('boostDHW') ?? null), [null, '1']);
    orders.length = 0;
    // boost on, off, on again: the newest waiting boost order wins
    await Promise.all([client.setDhwMode(1, 'performance'), client.setDhwBoost(1, false), client.setDhwMode(1, 'performance')]);
    assert.deepEqual(orders.map((order) => order.get('boostDHW')), ['1']);
  });

  it('refuses orders beyond the waiting limit', async () => {
    const client = makeClient(server, clock);
    const parents = Array.from({ length: MAX_WAITING_ORDERS + 2 }, (_, index) => index + 1);
    const results = await Promise.all(parents.map((parent) => client.setDhwMode(parent, 'on')));
    assert.equal(results.filter(Boolean).length, MAX_WAITING_ORDERS);
    assert.equal(orders.length, MAX_WAITING_ORDERS);
    assert.equal(client.problems.get('set hot water mode on')?.problem, 'too_many_orders');
  });
});

describe('CsnetClient answers', () => {
  let server: FakeCsnet;
  let clock: FakeClock;

  beforeEach(() => {
    server = new FakeCsnet();
    clock = new FakeClock();
  });

  it('does not follow a redirect to another site', async () => {
    server.authed('GET /data/elements', () => ({ status: 307, headers: { location: 'http://elsewhere.test/steal' } }));
    const client = makeClient(server, clock);
    assert.equal(await client.getElements(), null);
    assert.equal(server.requests.some((request) => request.path === '/steal'), false);
    assert.match(client.problems.get('elements')?.detail ?? '', /another site/);
  });

  it('refuses an answer too large', async () => {
    server.authed('GET /data/elements', () => ({ status: 200, body: 'x'.repeat(MAX_RESPONSE_BYTES + 1) }));
    const client = makeClient(server, clock);
    assert.equal(await client.getElements(), null);
    assert.match(client.problems.get('elements')?.detail ?? '', /too large/);
  });
});
