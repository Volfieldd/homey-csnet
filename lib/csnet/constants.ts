/*
 * Derived from CSNet Home for Home Assistant
 *   https://github.com/mmornati/home-assistant-csnet-home
 *   Copyright Marco Mornati (mmornati) and the project's contributors
 *   Licensed under the Apache License, Version 2.0
 * Upstream: custom_components/csnet_home/const.py, custom_components/csnet_home/api.py
 * Modified for Homey: TypeScript port.
 * See CREDITS.md and NOTICE.
 */

export const API_URL = 'https://www.csnetmanager.com';

export const LOGIN_PATH = '/login';
export const ELEMENTS_PATH = '/data/elements';
export const INSTALLATION_DEVICES_PATH = '/data/installationdevices';
export const INSTALLATION_ALARMS_PATH = '/data/installationalarms';
export const POWER_INDOORS_PATH = '/data/power/indoors';
export const INSTALLATIONS_PATH = '/data/installations';
export const HEAT_SETTINGS_PATH = '/data/indoor/heat_setting';
/** CSNet Manager's texts, one file per language (alarm descriptions among them). */
export const TRANSLATIONS_PATH = '/translations';
export const TRANSLATION_FILES: Readonly<Record<string, string>> = {
  en: 'english.json',
  fr: 'french.json',
  es: 'spanish.json',
  pl: 'polish.json',
  de: 'german.json',
  it: 'italian.json',
  nl: 'dutch.json',
  pt: 'portuguesse.json', // sic
};

/** CSNet Manager serves its login page (HTTP 200) when the session is not valid. */
export const LOGIN_PAGE_MARKER = 'loadContent("login")';

export const COMMON_HEADERS: Readonly<Record<string, string>> = {
  'accept-language': 'fr-FR,fr;q=0.9,en-US;q=0.8,en;q=0.7',
  'cache-control': 'no-cache',
  origin: 'null',
  pragma: 'no-cache',
};

export const HTML_ACCEPT = 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,image/apng,*/*;q=0.8,application/signed-exchange;v=b3;q=0.7';
export const JSON_ACCEPT = 'application/json, text/javascript, */*; q=0.01';

/** How the app presents itself to CSNet Manager (the web app's own browser). */
export const DEFAULT_USER_AGENT = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

/** Timeouts, in milliseconds. CSNet has been seen to hold readings 10 to 20 s. */
export const DEFAULT_TIMEOUT_MS = 10_000;
export const READINGS_TIMEOUT_MS = 30_000;
export const ENERGY_RECORDS_TIMEOUT_MS = 60_000;

/** Polling floor: CSNet Manager is an unofficial API, keep the load low. */
export const MIN_POLL_INTERVAL_MS = 60_000;
export const DEFAULT_POLL_INTERVAL_MS = 60_000;
/** Longest interval offered: past it, the monitoring would see too little. */
export const MAX_POLL_INTERVAL_MS = 10 * 60_000;
/** The intervals offered in the app's settings, in minutes. */
export const POLL_INTERVAL_CHOICES_MIN: readonly number[] = [1, 2, 5, 10];

/** Login backoff: doubles after each failed login, from base up to max. */
export const LOGIN_BACKOFF_BASE_MS = 60_000;
export const LOGIN_BACKOFF_MAX_MS = 1_800_000;
/** Consecutive rejected logins before asking the user for new credentials. */
export const MAX_AUTH_REJECTIONS = 3;
/**
 * Once the credentials were refused MAX_AUTH_REJECTIONS times: the delay before trying
 * them again (a repair gives new ones at once). Rare enough not to get the account locked.
 */
export const AUTH_FAILED_RETRY_MS = 6 * 3_600_000;
/** Orders waiting to be sent at most; more are refused (a Flow in a loop, a script). */
export const MAX_WAITING_ORDERS = 10;
/** Largest answer read from CSNet (the translation files are the largest, under 1 MB). */
export const MAX_RESPONSE_BYTES = 8 * 1024 * 1024;

/** Minimum time between two orders: CSNet ignores an order that follows another too closely. */
export const WRITE_SPACING_MS = 1_500;

/** Maximum number of redirects followed for one request. */
export const MAX_REDIRECTS = 5;

/**
 * Zone ids (the `elementType` of an element).
 * 1/2: room (air) control of circuits C1/C2; 5/6: water control of C1/C2;
 * 3: domestic hot water tank; 4: swimming pool.
 */
export const ZoneType = {
  C1_AIR: 1,
  C2_AIR: 2,
  DHW: 3,
  SWIMMING_POOL: 4,
  C1_WATER: 5,
  C2_WATER: 6,
} as const;

/** `mode` of a zone. */
export const Mode = {
  COOL: 0,
  HEAT: 1,
  AUTO: 2,
} as const;

export const WATER_HEATER_MIN_TEMPERATURE = 30;
export const WATER_HEATER_MAX_TEMPERATURE = 80;
export const SWIMMING_POOL_MIN_TEMPERATURE = 24;
export const SWIMMING_POOL_MAX_TEMPERATURE = 33;
/** Room (air) circuits, as enforced by the CSNet web app. */
export const HEATING_MIN_TEMPERATURE = 11;
export const HEATING_MAX_TEMPERATURE = 35;
/** Water circuits, as enforced by the CSNet web app. */
export const WATER_CIRCUIT_MIN_HEAT = 20;
export const WATER_CIRCUIT_MAX_HEAT = 80;
export const WATER_CIRCUIT_MIN_COOL = 5;
export const WATER_CIRCUIT_MAX_COOL = 22;

/** `operationStatus` values. */
export const OperationStatus = {
  OFF: 0,
  COOL_DEMAND_OFF: 1,
  COOL_THERMO_OFF: 2,
  COOL_THERMO_ON: 3,
  HEAT_DEMAND_OFF: 4,
  HEAT_THERMO_OFF: 5,
  HEAT_THERMO_ON: 6,
  DHW_OFF: 7,
  DHW_ON: 8,
  SWP_OFF: 9,
  SWP_ON: 10,
  ALARM: 11,
} as const;

/** Keys whose values never leave the app: in logs, diagnostics and recorded fixtures. */
export const REDACTED_KEYS: ReadonlySet<string> = new Set([
  'latitude',
  'longitude',
  'ownerId',
  'installationId',
  'installation',
  'administrator',
  'user_dispayableName',
  '_csrf',
  'username',
  'password',
  'password_unsanitized',
  'token',
  'XSRF-TOKEN',
  // added for Homey: identifiers of the hardware and the account
  'key',
  'hash',
  'email',
  'iduSerial',
  'oduSerial',
  'readIduSerial',
  'readOduSerial',
  'address',
  'city',
  'postalCode',
  'zipCode',
  'phone',
  'adminEmail',
  'adminName',
  'displayableName',
]);
