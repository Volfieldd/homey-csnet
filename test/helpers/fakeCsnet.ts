import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { LOGIN_PAGE_MARKER } from '../../lib/csnet/constants.js';
import type { FetchFn } from '../../lib/csnet/CsnetClient.js';

export function fixture(name: string): unknown {
  return JSON.parse(readFileSync(new URL(`../fixtures/${name}`, import.meta.url), 'utf8')) as unknown;
}

export interface RecordedRequest {
  method: string;
  path: string;
  search: string;
  headers: Record<string, string>;
  body: string;
}

export interface FakeReply {
  status?: number;
  headers?: Record<string, string | string[]>;
  body?: string;
}

type Handler = (request: RecordedRequest, server: FakeCsnet) => FakeReply;

export const LOGIN_PAGE = `<html><script>${LOGIN_PAGE_MARKER}</script></html>`;
export const HOME_PAGE = '<html><body>CSNet Manager</body></html>';

export function json(value: unknown, status = 200): FakeReply {
  return { status, headers: { 'content-type': 'application/json;charset=UTF-8' }, body: JSON.stringify(value) };
}

/**
 * A fake CSNet Manager: the login flow of the real site (XSRF cookie, form, redirect,
 * session cookie), with routes that tests replace. Every request is recorded.
 */
export class FakeCsnet {

  readonly requests: RecordedRequest[] = [];
  readonly routes = new Map<string, Handler>();
  /** Credentials the fake accepts. */
  username = 'user@example.com';
  password = 'p%ss';
  /** Session ids handed out; a session in `expired` gets the login page. */
  sessionCount = 0;
  readonly expired = new Set<string>();

  constructor() {
    this.routes.set('GET /login', () => ({
      status: 200,
      headers: { 'set-cookie': ['XSRF-TOKEN=xsrf-1; Path=/', 'SESSION=anonymous; Path=/; HttpOnly'] },
      body: LOGIN_PAGE,
    }));
    this.routes.set('POST /login', (request): FakeReply => {
      const form = new URLSearchParams(request.body);
      const ok = form.get('_csrf') === 'xsrf-1'
        && form.get('username') === this.username
        && form.get('password_unsanitized') === this.password
        && form.get('password') === this.password.replaceAll('%', '#');
      if (!ok) return { status: 302, headers: { location: '/login?error' } };
      this.sessionCount++;
      return { status: 302, headers: { location: '/', 'set-cookie': [`SESSION=s${this.sessionCount}; Path=/; HttpOnly`] } };
    });
    this.routes.set('GET /', (request) => (this.session(request) ? { status: 200, body: HOME_PAGE } : { status: 302, headers: { location: '/login' } }));
  }

  /** Session id of a request, or null when it is not signed in (or the session expired). */
  session(request: RecordedRequest): string | null {
    const id = /SESSION=(s\d+)/.exec(request.headers.cookie ?? '')?.[1];
    return id === undefined || this.expired.has(id) ? null : id;
  }

  /** A route that needs a session: without one, redirect to the login page like the site. */
  authed(key: string, handler: Handler): void {
    this.routes.set(key, (request, server) => (this.session(request) ? handler(request, server) : { status: 302, headers: { location: '/login' } }));
  }

  count(key: string): number {
    return this.requests.filter((request) => `${request.method} ${request.path}` === key).length;
  }

  readonly fetch: FetchFn = async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    const headers: Record<string, string> = {};
    for (const [name, value] of Object.entries((init?.headers ?? {}) as Record<string, string>)) headers[name.toLowerCase()] = value;
    const request: RecordedRequest = {
      method: init?.method ?? 'GET',
      path: url.pathname,
      search: url.search,
      headers,
      body: typeof init?.body === 'string' ? init.body : '',
    };
    this.requests.push(request);
    const handler = this.routes.get(`${request.method} ${request.path}`);
    const reply = handler ? handler(request, this) : { status: 404, body: 'not found' };
    const responseHeaders = new Headers();
    for (const [name, value] of Object.entries(reply.headers ?? {})) {
      for (const item of Array.isArray(value) ? value : [value]) responseHeaders.append(name, item);
    }
    if (!responseHeaders.has('content-type')) responseHeaders.set('content-type', 'text/html;charset=UTF-8');
    return new Response(reply.body ?? '', { status: reply.status ?? 200, headers: responseHeaders });
  };

}

/** A clock the tests move by hand; sleep() moves it instead of waiting. */
export class FakeClock {

  time = 1_700_000_000_000;
  readonly sleeps: number[] = [];

  readonly now = () => this.time;

  readonly sleep = async (ms: number) => {
    this.sleeps.push(ms);
    this.time += ms;
  };

}

/** The first item; fails the test when there is none. */
export function first<T>(items: readonly T[]): T {
  const [item] = items;
  assert.ok(item !== undefined, 'expected at least one item');
  return item;
}
