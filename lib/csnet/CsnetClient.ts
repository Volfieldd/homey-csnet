/*
 * Derived from CSNet Home for Home Assistant
 *   https://github.com/mmornati/home-assistant-csnet-home
 *   Copyright Marco Mornati (mmornati) and the project's contributors
 *   Licensed under the Apache License, Version 2.0
 * Upstream: custom_components/csnet_home/api.py
 * Modified for Homey: TypeScript port, on the fetch API with a cookie jar and manual redirects.
 * See CREDITS.md and NOTICE.
 */

import {
  API_URL,
  AUTH_FAILED_RETRY_MS,
  COMMON_HEADERS,
  DEFAULT_TIMEOUT_MS,
  DEFAULT_USER_AGENT,
  ELEMENTS_PATH,
  ENERGY_RECORDS_TIMEOUT_MS,
  HEAT_SETTINGS_PATH,
  HTML_ACCEPT,
  INSTALLATIONS_PATH,
  INSTALLATION_ALARMS_PATH,
  INSTALLATION_DEVICES_PATH,
  JSON_ACCEPT,
  LOGIN_BACKOFF_BASE_MS,
  LOGIN_BACKOFF_MAX_MS,
  LOGIN_PAGE_MARKER,
  LOGIN_PATH,
  MAX_AUTH_REJECTIONS,
  MAX_REDIRECTS,
  MAX_RESPONSE_BYTES,
  MAX_WAITING_ORDERS,
  POWER_INDOORS_PATH,
  READINGS_TIMEOUT_MS,
  TRANSLATIONS_PATH,
  TRANSLATION_FILES,
  WRITE_SPACING_MS,
} from './constants.js';
import { CookieJar } from './CookieJar.js';
import {
  setDhwBoostForm,
  setDhwModeForm,
  setHvacModeForm,
  setPresetForm,
  setTemperatureForm,
  type DhwMode,
  type HvacMode,
  type Preset,
} from './commands.js';
import { isObject, parseElements, redact } from './parse.js';
import type {
  CsnetElements, CsnetForm, CsnetProblem, CsnetProblemRecord, JsonObject,
} from './types.js';

export type FetchFn = typeof fetch;
export type LogFn = (...args: unknown[]) => void;

export interface CsnetClientOptions {
  username: string;
  password: string;
  baseUrl?: string;
  /** Empty or undefined: the default browser user agent. */
  userAgent?: string;
  fetch?: FetchFn;
  /** Clock and sleep, replaceable in tests. */
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  log?: LogFn;
  error?: LogFn;
  /** Called with every JSON answer as received (used to record fixtures). */
  onAnswer?: (description: string, answer: unknown) => void;
}

interface RawResponse {
  status: number;
  /** Path of the last URL after redirects. */
  path: string;
  contentType: string;
  text: string;
}

const TIMEOUT_ERROR = 'CsnetTimeoutError';

function timeoutError(timeoutMs: number): Error {
  const err = new Error(`No answer within ${timeoutMs / 1000} s`);
  err.name = TIMEOUT_ERROR;
  return err;
}

function isTimeout(err: unknown): boolean {
  return err instanceof Error && err.name === TIMEOUT_ERROR;
}

// Only used without an injected sleep (Homey passes its own managed timers)
const defaultSleep = (ms: number) => new Promise<void>((resolve) => {
  // eslint-disable-next-line homey-app/global-timers
  setTimeout(resolve, ms);
});

/** The body of an answer as text, refused beyond `max` bytes (an answer that never ends). */
async function readText(response: Response, max: number): Promise<string> {
  const declared = Number(response.headers.get('content-length'));
  if (declared > max) throw new Error(`Answer too large (${declared} bytes)`);
  if (!response.body) return '';
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let size = 0;
  let text = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) {
      await reader.cancel().catch(() => undefined);
      throw new Error(`Answer too large (over ${max} bytes)`);
    }
    text += decoder.decode(value, { stream: true });
  }
  return text + decoder.decode();
}

function describeError(err: unknown): string {
  if (err instanceof Error) {
    const cause = err.cause instanceof Error ? ` (${err.cause.message})` : '';
    return `${err.name}: ${err.message}${cause}`;
  }
  return String(err);
}

/**
 * Client of CSNet Manager (www.csnetmanager.com), the cloud of the Hitachi ATW-IOT-01 module.
 *
 * There is no public API: it signs in with the login form like the web application does,
 * then reads JSON and posts forms. One instance per account, shared by every device:
 * one login at a time with an exponential backoff after failures, and orders sent one
 * at a time, spaced apart.
 *
 * Reads return null when no valid answer came; orders return false when they were not
 * accepted. What went wrong is in `problems`.
 */
export class CsnetClient {

  readonly baseUrl: string;
  private readonly username: string;
  private readonly password: string;
  private readonly headers: Record<string, string>;
  private readonly fetchFn: FetchFn;
  private readonly now: () => number;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly log: LogFn;
  private readonly error: LogFn;
  private readonly onAnswer?: (description: string, answer: unknown) => void;
  private readonly jar = new CookieJar();

  private loggedIn = false;
  private xsrfToken: string | null = null;
  private loginInFlight: Promise<boolean> | null = null;
  /** Increases with each successful login: tells parallel requests a new session exists. */
  private loginGeneration = 0;
  private loginFailures = 0;
  private nextLoginAttempt = 0;
  private lastLoginRejected = false;
  /** Logins in a row that worked but gave a session CSNet then refused (see getJson). */
  private unusableSessions = 0;
  private writeQueue: Promise<unknown> = Promise.resolve();
  private lastWriteAt: number | null = null;
  /** The last order queued of each kind, while it waits its turn. */
  private readonly waitingOrders = new Map<string, { form: CsnetForm; description: string; result: Promise<boolean> }>();
  /** Orders queued and not started yet. */
  private waitingCount = 0;
  /** Kind of the last order queued: only it may be replaced (see send). */
  private lastQueuedKind: string | null = null;

  /** Consecutive logins where CSNet showed the login page again (wrong credentials). */
  authRejections = 0;
  installationId: string | number | null = null;
  /** Last problem of each request, by request name. */
  readonly problems = new Map<string, CsnetProblemRecord>();

  constructor(options: CsnetClientOptions) {
    this.baseUrl = (options.baseUrl ?? API_URL).replace(/\/+$/, '');
    this.username = options.username;
    this.password = options.password;
    this.headers = { ...COMMON_HEADERS, 'user-agent': options.userAgent?.trim() || DEFAULT_USER_AGENT };
    this.fetchFn = options.fetch ?? fetch;
    this.now = options.now ?? Date.now;
    this.sleep = options.sleep ?? defaultSleep;
    this.log = options.log ?? (() => {});
    this.error = options.error ?? this.log;
    this.onAnswer = options.onAnswer;
  }

  /** True once CSNet refused the credentials several times in a row: ask the user for new ones. */
  get authFailed(): boolean {
    return this.authRejections >= MAX_AUTH_REJECTIONS;
  }

  get isLoggedIn(): boolean {
    return this.loggedIn;
  }

  /** Milliseconds before another login attempt is allowed. */
  /**
   * Wait until `until` before the next login, as after repeated refusals: the app calls it
   * at start when the credentials were refused before a restart.
   */
  pauseLogins(until: number): void {
    this.authRejections = Math.max(this.authRejections, MAX_AUTH_REJECTIONS);
    this.nextLoginAttempt = until;
  }

  get loginBackoffRemainingMs(): number {
    return Math.max(0, this.nextLoginAttempt - this.now());
  }

  private noteProblem(request: string, problem: CsnetProblem, detail = ''): void {
    this.problems.set(request, { problem, detail, at: this.now() });
  }

  // ---------------------------------------------------------------- HTTP

  /**
   * One request, following redirects by hand so the cookies of every hop are kept.
   * A redirect is only followed on CSNet's own site: the cookies (and, on 307/308, the
   * login form) must never go to another host or over plain http.
   */
  private async request(
    path: string,
    init: { method: 'GET' | 'POST'; headers: Record<string, string>; body?: string; timeoutMs: number },
  ): Promise<RawResponse> {
    const { origin } = new URL(this.baseUrl);
    let url = new URL(path, this.baseUrl);
    let { method, body } = init;
    const signal = AbortSignal.timeout(init.timeoutMs);
    try {
      for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
        const headers: Record<string, string> = { ...this.headers, ...init.headers };
        const cookie = this.jar.header();
        if (cookie) headers.cookie = cookie;
        if (body === undefined) delete headers['content-type'];
        const response = await this.fetchFn(url, {
          method, headers, body, redirect: 'manual', signal,
        });
        this.jar.store(response.headers);
        const location = response.headers.get('location');
        if (response.status >= 300 && response.status < 400 && location) {
          await response.body?.cancel().catch(() => undefined);
          url = new URL(location, url);
          if (url.origin !== origin) throw new Error(`Redirect to another site refused (${url.origin})`);
          // 307/308 keep the method and body; the others become a GET
          if (response.status !== 307 && response.status !== 308) {
            method = 'GET';
            body = undefined;
          }
          continue;
        }
        return {
          status: response.status,
          path: url.pathname,
          contentType: response.headers.get('content-type') ?? '',
          text: await readText(response, MAX_RESPONSE_BYTES),
        };
      }
      throw new Error(`Too many redirects (last: ${url.pathname})`);
    } catch (err) {
      if (err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError')) {
        throw timeoutError(init.timeoutMs);
      }
      throw err;
    }
  }

  /** An expired session is redirected to the login page, which arrives as a 200. */
  private static isSessionExpired(response: RawResponse): boolean {
    return response.status === 401
      || response.status === 403
      || response.path === LOGIN_PATH
      || response.text.includes(LOGIN_PAGE_MARKER);
  }

  // ---------------------------------------------------------------- login

  /** Sign in, at most once at a time, with backoff after failures. */
  async login(): Promise<boolean> {
    if (this.loggedIn) return true;
    if (this.loginInFlight) return this.loginInFlight;
    this.loginInFlight = this.loginOnce().finally(() => {
      this.loginInFlight = null;
    });
    return this.loginInFlight;
  }

  private async loginOnce(): Promise<boolean> {
    const remaining = this.loginBackoffRemainingMs;
    if (remaining > 0) {
      this.noteProblem('login', 'login_waiting', `next attempt in ${Math.ceil(remaining / 1000)} s`);
      return false;
    }

    let success = false;
    try {
      success = await this.doLogin();
      if (!success) this.noteProblem('login', this.lastLoginRejected ? 'login_rejected' : 'login_failed');
    } catch (err) {
      this.error('Could not sign in to CSNet Manager:', describeError(err));
      this.noteProblem('login', isTimeout(err) ? 'timeout' : 'no_connection', describeError(err));
    }

    if (success) {
      this.loginGeneration++;
      this.loginFailures = 0;
      this.nextLoginAttempt = 0;
      this.authRejections = 0;
      this.log('CSNet login successful');
      return true;
    }
    this.registerLoginFailure(this.lastLoginRejected);
    return false;
  }

  private registerLoginFailure(rejected: boolean): void {
    this.loginFailures++;
    this.authRejections = rejected ? this.authRejections + 1 : 0;
    // refused again and again: wait for a repair rather than get the account locked
    const delay = this.authFailed
      ? AUTH_FAILED_RETRY_MS
      : Math.min(LOGIN_BACKOFF_BASE_MS * 2 ** (this.loginFailures - 1), LOGIN_BACKOFF_MAX_MS);
    this.nextLoginAttempt = this.now() + delay;
    this.error(`CSNet login failed (${this.loginFailures} in a row), next attempt in ${delay / 1000} s`);
  }

  private async doLogin(): Promise<boolean> {
    this.lastLoginRejected = false;
    this.loggedIn = false;
    this.jar.clear();
    this.jar.set('acceptedCookies', 'yes');

    // 1. The login page sets the XSRF-TOKEN cookie
    const page = await this.request(LOGIN_PATH, {
      method: 'GET',
      headers: { accept: HTML_ACCEPT },
      timeoutMs: DEFAULT_TIMEOUT_MS,
    });
    if (page.status !== 200) {
      this.error(`CSNet login page answered HTTP ${page.status}`);
      return false;
    }
    this.xsrfToken = this.jar.get('XSRF-TOKEN') ?? null;
    if (!this.xsrfToken) {
      this.error('CSNet login page set no XSRF-TOKEN cookie');
      return false;
    }

    // 2. The login form. The web app sends the password with % replaced by #.
    const form = new URLSearchParams({
      _csrf: this.xsrfToken,
      token: '',
      username: this.username,
      password_unsanitized: this.password,
      password: this.password.replaceAll('%', '#'),
    });
    const answer = await this.request(LOGIN_PATH, {
      method: 'POST',
      headers: { accept: HTML_ACCEPT, 'content-type': 'application/x-www-form-urlencoded' },
      body: form.toString(),
      timeoutMs: DEFAULT_TIMEOUT_MS,
    });
    // as the Home Assistant integration: a 200 that is not the login page
    if (answer.status === 200 && !answer.text.includes(LOGIN_PAGE_MARKER)) {
      // the token can change with the session
      this.xsrfToken = this.jar.get('XSRF-TOKEN') ?? this.xsrfToken;
      this.loggedIn = true;
      return true;
    }
    // the login page again: the credentials were refused
    this.lastLoginRejected = answer.status === 200;
    this.error(`CSNet login refused (HTTP ${answer.status})`);
    return false;
  }

  private async ensureSession(): Promise<boolean> {
    return this.loggedIn || this.login();
  }

  // ---------------------------------------------------------------- reads

  /**
   * GET a JSON document, signing in again once if the session expired.
   * With renewSession false, a page instead of JSON only fails this request.
   */
  private async getJson(
    path: string,
    description: string,
    options: { renewSession?: boolean; timeoutMs?: number; accept?: string } = {},
  ): Promise<unknown> {
    const { renewSession = true, timeoutMs = DEFAULT_TIMEOUT_MS, accept = JSON_ACCEPT } = options;
    if (!(await this.ensureSession())) return null;

    for (let attempt = 1; attempt <= 2; attempt++) {
      const generation = this.loginGeneration;
      let response: RawResponse;
      try {
        response = await this.request(path, {
          method: 'GET',
          headers: { accept, 'x-requested-with': 'XMLHttpRequest' },
          timeoutMs,
        });
      } catch (err) {
        this.error(`CSNet ${description} request failed:`, describeError(err));
        this.noteProblem(description, isTimeout(err) ? 'timeout' : 'no_connection', describeError(err));
        return null;
      }

      const expired = CsnetClient.isSessionExpired(response);
      if (!expired && response.status !== 200) {
        this.error(`CSNet answered the ${description} request with HTTP ${response.status}`);
        this.noteProblem(description, 'http_error', `HTTP ${response.status}`);
        return null;
      }
      if (!expired && response.contentType.includes('json')) {
        let parsed: unknown;
        try {
          parsed = JSON.parse(response.text) as unknown;
        } catch (err) {
          this.error(`CSNet sent unreadable JSON for the ${description} request`);
          this.noteProblem(description, 'unreadable_answer', describeError(err));
          return null;
        }
        this.unusableSessions = 0;
        this.onAnswer?.(description, parsed);
        return parsed;
      }

      // the login page, or another page instead of data
      if (!renewSession) return null;
      if (attempt === 2) {
        this.error(`CSNet still answers the ${description} request with its login page after signing in again`);
        this.noteProblem(description, 'login_failed', 'login page instead of data');
        if (this.loginGeneration === generation) {
          this.loggedIn = false;
          // the login works but the session does not: back off longer each time, although
          // each new login succeeds (and would start the backoff over)
          this.unusableSessions++;
          this.loginFailures = this.unusableSessions - 1;
          this.registerLoginFailure(false);
        }
        return null;
      }
      // requests run in parallel: reuse a session another one already renewed
      if (this.loginGeneration === generation) this.loggedIn = false;
      if (!(await this.login())) return null;
    }
    return null;
  }

  /** Zones (circuits, hot water tank, pool) with their state and settings. */
  async getElements(): Promise<CsnetElements | null> {
    const answer = await this.getJson(ELEMENTS_PATH, 'elements', { timeoutMs: READINGS_TIMEOUT_MS });
    if (answer === null) return null;
    const elements = parseElements(answer);
    if (!elements) {
      const status = isObject(answer) ? String(answer.status) : typeof answer;
      this.error(`CSNet answered the elements request without success (status: ${status})`);
      this.noteProblem('elements', 'error_answer', `status: ${status}`);
      return null;
    }
    if (elements.installationId !== null) this.installationId = elements.installationId;
    return elements;
  }

  /** Detailed readings of the gateways and their indoor units (heatingStatus, heatingSetting...). */
  async getInstallationDevices(): Promise<JsonObject | null> {
    const answer = await this.getJson(`${INSTALLATION_DEVICES_PATH}?installationId=-1`, 'installation devices', { timeoutMs: READINGS_TIMEOUT_MS });
    return isObject(answer) ? answer : null;
  }

  /** Alarm history of the installation. Needs the installation id from getElements(). */
  async getInstallationAlarms(): Promise<JsonObject | null> {
    if (this.installationId === null) return null;
    const query = new URLSearchParams({ installationId: String(this.installationId), _csrf: this.xsrfToken ?? '' });
    const answer = await this.getJson(`${INSTALLATION_ALARMS_PATH}?${query}`, 'installation alarms', { accept: '*/*' });
    return isObject(answer) ? answer : null;
  }

  /**
   * Energy records per indoor unit: hourly, daily and monthly lists with, per use, the
   * electricity taken (`input`) and the heat produced (`capacity`) in kWh.
   */
  async getPowerData(): Promise<unknown[] | null> {
    const query = new URLSearchParams({ installationId: String(this.installationId ?? -1), _csrf: this.xsrfToken ?? '' });
    // not worth a new login: the next poll of the readings renews an expired session
    const answer = await this.getJson(`${POWER_INDOORS_PATH}?${query}`, 'energy records', {
      renewSession: false, timeoutMs: ENERGY_RECORDS_TIMEOUT_MS, accept: '*/*',
    });
    if (!isObject(answer)) return null;
    // an answer without records (a unit that does not count energy) is not a failure
    return Array.isArray(answer.data) ? answer.data : [];
  }

  /**
   * CSNet Manager's texts in a language (`en`, `fr`…), English when it has no file for it.
   * The alarm descriptions are among them. Returns key → text.
   */
  async getTranslations(language: string): Promise<Record<string, string> | null> {
    const file = TRANSLATION_FILES[language] ?? TRANSLATION_FILES.en;
    const answer = await this.getJson(`${TRANSLATIONS_PATH}/${file}`, `${language} texts`, {
      renewSession: false, accept: '*/*',
    });
    if (!isObject(answer)) return null;
    // the files hold the texts under "translations", next to the language's "name"
    const texts = isObject(answer.translations) ? answer.translations : answer;
    const result: Record<string, string> = {};
    for (const [key, value] of Object.entries(texts)) if (typeof value === 'string') result[key] = value;
    return result;
  }

  /** Installations of the account. */
  async getInstallations(): Promise<unknown[] | null> {
    const answer = await this.getJson(INSTALLATIONS_PATH, 'installations', { renewSession: false, accept: '*/*' });
    return isObject(answer) && Array.isArray(answer.data) ? answer.data : null;
  }

  // ---------------------------------------------------------------- orders

  /**
   * Post a form (an order), one at a time and spaced apart as the web app sends them.
   * An expired session answers with the login page: sign in again and retry once.
   *
   * `kind` names what the order sets (the target of a zone...). When the last order
   * queued is of the same kind and has not started, the newer one replaces it: both
   * callers get the newer's result. Only the last one, so that orders of different
   * kinds still go in the order they were given (boost on, boost off, boost on).
   * Beyond MAX_WAITING_ORDERS waiting, orders are refused.
   */
  async send(form: CsnetForm, description: string, kind: string = description): Promise<boolean> {
    const waiting = this.waitingOrders.get(kind);
    if (waiting && this.lastQueuedKind === kind) {
      waiting.form = form;
      waiting.description = description;
      return waiting.result;
    }
    if (this.waitingCount >= MAX_WAITING_ORDERS) {
      this.error(`CSNet order "${description}" refused: ${MAX_WAITING_ORDERS} orders are already waiting`);
      this.noteProblem(description, 'too_many_orders');
      return false;
    }
    const order = { form, description, result: Promise.resolve(false) };
    const run = async (): Promise<boolean> => {
      // from now on this order cannot be replaced: a newer one waits for its own turn
      this.waitingCount--;
      if (this.waitingOrders.get(kind) === order) this.waitingOrders.delete(kind);
      if (this.lastWriteAt !== null) {
        const wait = WRITE_SPACING_MS - (this.now() - this.lastWriteAt);
        if (wait > 0) await this.sleep(wait);
      }
      try {
        return await this.sendNow(order.form, order.description);
      } finally {
        this.lastWriteAt = this.now();
      }
    };
    order.result = this.writeQueue.then(run, run);
    this.waitingCount++;
    this.waitingOrders.set(kind, order);
    this.lastQueuedKind = kind;
    this.writeQueue = order.result.catch(() => undefined);
    return order.result;
  }

  private async sendNow(form: CsnetForm, description: string): Promise<boolean> {
    if (!(await this.ensureSession())) return false;
    for (let attempt = 1; attempt <= 2; attempt++) {
      const generation = this.loginGeneration;
      const body = new URLSearchParams({ ...form, _csrf: this.xsrfToken ?? '' }).toString();
      let response: RawResponse;
      try {
        response = await this.request(HEAT_SETTINGS_PATH, {
          method: 'POST',
          headers: {
            accept: '*/*',
            'x-requested-with': 'XMLHttpRequest',
            'content-type': 'application/x-www-form-urlencoded; charset=UTF-8',
            origin: this.baseUrl,
          },
          body,
          timeoutMs: DEFAULT_TIMEOUT_MS,
        });
      } catch (err) {
        this.error(`CSNet order "${description}" failed:`, describeError(err));
        this.noteProblem(description, isTimeout(err) ? 'timeout' : 'no_connection', describeError(err));
        return false;
      }
      if (!CsnetClient.isSessionExpired(response)) {
        if (response.status !== 200) {
          // the status only: an error page may hold account details, and logs go into crash reports
          this.error(`CSNet refused the order "${description}" (HTTP ${response.status})`);
          this.noteProblem(description, 'http_error', `HTTP ${response.status}`);
          return false;
        }
        this.log(`CSNet order sent: ${description}`, redact(form));
        return true;
      }
      // reads run in parallel: reuse a session one of them already renewed
      if (this.loginGeneration === generation) this.loggedIn = false;
      if (attempt === 1) {
        this.log(`CSNet session expired during "${description}", signing in again`);
        if (!(await this.login())) return false;
      }
    }
    this.noteProblem(description, 'login_failed', 'login page instead of an answer');
    return false;
  }

  setTemperature(zoneType: number, parentId: number, mode: number | null, temperature: number): Promise<boolean> {
    return this.send(
      setTemperatureForm(zoneType, parentId, mode, temperature),
      `set temperature ${temperature} (zone ${zoneType})`,
      `temperature ${parentId}/${zoneType}`,
    );
  }

  setHvacMode(zoneType: number, parentId: number, mode: HvacMode): Promise<boolean> {
    return this.send(setHvacModeForm(zoneType, parentId, mode, this.now()), `set mode ${mode} (zone ${zoneType})`, `mode ${parentId}/${zoneType}`);
  }

  setPreset(zoneType: number, parentId: number, preset: Preset, current: { mode?: number | null; onOff?: number | null } = {}): Promise<boolean> {
    return this.send(
      setPresetForm(zoneType, parentId, preset, this.now(), current),
      `set preset ${preset} (zone ${zoneType})`,
      `preset ${parentId}/${zoneType}`,
    );
  }

  setDhwMode(parentId: number, mode: DhwMode): Promise<boolean> {
    // boost on (performance) is a boost order: merged with boost off, never with on / off,
    // which would drop it (a Flow switching the tank on and boosting it at once)
    const kind = mode === 'performance' || mode === 'eco' ? `hot water boost ${parentId}` : `hot water mode ${parentId}`;
    return this.send(setDhwModeForm(parentId, mode), `set hot water mode ${mode}`, kind);
  }

  setDhwBoost(parentId: number, on: boolean): Promise<boolean> {
    return this.send(setDhwBoostForm(parentId, on), `set hot water boost ${on ? 'on' : 'off'}`, `hot water boost ${parentId}`);
  }

}
