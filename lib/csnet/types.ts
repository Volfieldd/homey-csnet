/*
 * Derived from CSNet Home for Home Assistant
 *   https://github.com/mmornati/home-assistant-csnet-home
 *   Copyright Marco Mornati (mmornati) and the project's contributors
 *   Licensed under the Apache License, Version 2.0
 * Upstream: custom_components/csnet_home/api.py
 * Modified for Homey: TypeScript types of the fields the Python code reads.
 * See CREDITS.md and NOTICE.
 */
export type JsonObject = Record<string, unknown>;

/** One zone (circuit, hot water tank or pool) as /data/elements describes it. */
export interface CsnetZone {
  /** Stable id: `${deviceId}-${roomId}-${zoneType}`. Room names can change, this cannot. */
  key: string;
  deviceName: string;
  deviceId: number | null;
  roomName: string;
  /** Indoor unit the zone belongs to: the `indoorId` of every order. */
  parentId: number | null;
  roomId: number | null;
  /** `elementType`: see ZoneType. */
  zoneType: number | null;
  operationStatus: number | null;
  /** 0 = cool, 1 = heat, 2 = auto. */
  mode: number | null;
  /** 0 = off, 1 = on. */
  onOff: number | null;
  /** A weekly schedule drives the zone now. */
  timerRunning: boolean | null;
  /** Raw alarm code as CSNet reports it (0 = none); decoded in a later phase. */
  alarmCode: number | null;
  c1Demand: boolean | null;
  c2Demand: boolean | null;
  /** 0 = eco, 1 = comfort, -1 = no eco/comfort choice for this circuit. */
  ecoComfort: number | null;
  doingBoost: boolean | null;
  hasCooling: boolean | null;
  hasAuto: boolean | null;
  hasBoost: boolean | null;
  currentTemperature: number | null;
  /** `settingTemperature` exactly as received (see the note in parse.ts). */
  settingTemperature: number | null;
}

export interface CsnetElements {
  installationId: string | number | null;
  zones: CsnetZone[];
}

export interface TemperatureLimits {
  min: number | null;
  max: number | null;
}

/** What went wrong with a request, for diagnostics and the device's unavailable message. */
export type CsnetProblem =
  | 'timeout'
  | 'no_connection'
  | 'http_error'
  | 'unreadable_answer'
  | 'error_answer'
  | 'login_failed'
  | 'login_rejected'
  | 'login_waiting'
  | 'too_many_orders';

export interface CsnetProblemRecord {
  problem: CsnetProblem;
  detail: string;
  at: number;
}

/** A form for /data/indoor/heat_setting (or another write path). */
export type CsnetForm = Record<string, string>;
