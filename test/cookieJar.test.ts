import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { CookieJar } from '../lib/csnet/index.js';

describe('CookieJar', () => {
  it('keeps, replaces and drops cookies', () => {
    const jar = new CookieJar();
    const headers = new Headers();
    headers.append('set-cookie', 'A=1; Path=/; HttpOnly');
    headers.append('set-cookie', 'B=two=parts; Path=/');
    jar.store(headers);
    assert.equal(jar.header(), 'A=1; B=two=parts');

    const next = new Headers();
    next.append('set-cookie', 'A=3; Path=/');
    next.append('set-cookie', 'B=; Max-Age=0; Path=/');
    jar.store(next);
    assert.equal(jar.header(), 'A=3');

    const old = new Headers();
    old.append('set-cookie', 'A=4; Expires=Thu, 01 Jan 1970 00:00:00 GMT');
    jar.store(old);
    assert.equal(jar.header(), undefined);
  });
});
