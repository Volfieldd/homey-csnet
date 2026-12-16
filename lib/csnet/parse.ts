/*
 * Derived from CSNet Home for Home Assistant
 *   https://github.com/mmornati/home-assistant-csnet-home
 *   Copyright Marco Mornati (mmornati) and the project's contributors
 *   Licensed under the Apache License, Version 2.0
 * Upstream: custom_components/csnet_home/api.py, custom_components/csnet_home/helpers.py
 * Modified for Homey: TypeScript port.
 * See CREDITS.md and NOTICE.
 */

import {
  HEATING_MAX_TEMPERATURE,
  HEATING_MIN_TEMPERATURE,
  Mode,
  REDACTED_KEYS,
  SWIMMING_POOL_MAX_TEMPERATURE,
  SWIMMING_POOL_MIN_TEMPERATURE,
  WATER_CIRCUIT_MAX_COOL,
  WATER_CIRCUIT_MAX_HEAT,
  WATER_CIRCUIT_MIN_COOL,
  WATER_CIRCUIT_MIN_HEAT,
  WATER_HEATER_MAX_TEMPERATURE,
  WATER_HEATER_MIN_TEMPERATURE,
  ZoneType,
} from './constants.js';
import type {
  CsnetDeviceStatus, CsnetElements, CsnetZone, JsonObject, TemperatureLimits,
} from './types.js';

export function isObject(value: unknown): value is JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function num(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

export function bool(value: unknown): boolean | null {
  if (typeof value === 'boolean') return value;
  if (value === 1 || value === '1' || value === 'true') return true;
  if (value === 0 || value === '0' || value === 'false') return false;
  return null;
}

export function str(value: unknown): string | null {
  if (typeof value === 'string') return value;
  if (typeof value === 'number') return String(value);
  return null;
}

/** Stable identifier of a zone: CSNet lets users rename rooms, so the name cannot be one. */
export function zoneKey(deviceId: unknown, roomId: unknown, zoneType: unknown): string {
  return `${String(deviceId)}-${String(roomId)}-${String(zoneType)}`;
}

/**
 * Parse the answer of /data/elements. Returns null when it is not a successful answer.
 *
 * Note on `settingTemperature`: the Home Assistant integration multiplies it by 10 for
 * elementType 5 (C1 water circuit) and returns other types as is. That scaling is not
 * applied here: the raw value is kept until recordings of a water-controlled circuit
 * show how CSNet encodes it.
 */
export function parseElements(answer: unknown): CsnetElements | null {
  if (!isObject(answer) || answer.status !== 'success' || !isObject(answer.data)) return null;
  const { data } = answer;

  const deviceStatus: Record<string, CsnetDeviceStatus> = {};
  if (Array.isArray(data.device_status)) {
    for (const device of data.device_status) {
      if (!isObject(device)) continue;
      deviceStatus[String(device.id)] = {
        name: str(device.name),
        status: num(device.status),
        firmware: str(device.firmware),
        lastComm: num(device.lastComm),
        rssi: num(device.rssi),
      };
    }
  }

  const zones: CsnetZone[] = [];
  const elements = Array.isArray(data.elements) ? data.elements : [];
  elements.forEach((element, index) => {
    if (!isObject(element)) return;
    zones.push({
      key: zoneKey(element.deviceId, element.roomId, element.elementType),
      deviceName: str(element.deviceName) || 'Remote',
      deviceId: num(element.deviceId),
      roomName: str(element.parentName) || `Room-${String(element.parentId)}-${index}`,
      parentId: num(element.parentId),
      roomId: num(element.roomId),
      zoneType: num(element.elementType),
      operationStatus: num(element.operationStatus),
      mode: num(element.mode),
      realMode: num(element.realMode),
      onOff: num(element.onOff),
      timerRunning: bool(element.timerRunning),
      alarmCode: num(element.alarmCode),
      c1Demand: bool(element.c1Demand),
      c2Demand: bool(element.c2Demand),
      ecoComfort: num(element.ecocomfort),
      doingBoost: bool(element.doingBoost),
      silentMode: num(element.silentMode),
      hasCooling: bool(element.hasCooling),
      hasAuto: bool(element.hasAuto),
      hasBoost: bool(element.hasBoost),
      deactivatedInCurrentMode: bool(element.deactivatedInCurrentMode),
      currentTemperature: num(element.currentTemperature),
      settingTemperature: num(element.settingTemperature),
      fan1Speed: num(element.fan1Speed),
      fan2Speed: num(element.fan2Speed),
      raw: element,
    });
  });

  return {
    installationId: typeof data.installation === 'number' || typeof data.installation === 'string' ? data.installation : null,
    installationName: str(data.name),
    weatherTemperature: num(data.weatherTemperature),
    deviceStatus,
    zones,
  };
}

/**
 * Return the indoor unit a zone belongs to in the answer of /data/installationdevices:
 * data[].indoors[id == indoorId], or the first indoor unit when indoorId is null. An unknown
 * id gives null: another unit's readings would be wrong for this zone.
 */
export function findIndoorUnit(installationDevices: unknown, indoorId: number | null = null): JsonObject | null {
  if (!isObject(installationDevices) || !Array.isArray(installationDevices.data)) return null;
  const devices = installationDevices.data.filter(isObject);

  if (indoorId !== null) {
    for (const device of devices) {
      const indoors = Array.isArray(device.indoors) ? device.indoors.filter(isObject) : [];
      const found = indoors.find((indoor) => indoor.id !== undefined && indoor.id !== null && String(indoor.id) === String(indoorId));
      if (found) return found;
    }
    return null;
  }

  const first = devices[0];
  if (first && Array.isArray(first.indoors) && isObject(first.indoors[0])) return first.indoors[0];
  return null;
}

/** One section (heatingStatus, heatingSetting...) of an indoor unit, or null. */
export function indoorSection(installationDevices: unknown, section: string, indoorId: number | null = null): JsonObject | null {
  const indoor = findIndoorUnit(installationDevices, indoorId);
  if (!indoor) return null;
  const value = indoor[section];
  return isObject(value) ? value : null;
}

/** Circuit number and whether it is the water circuit, as used in heat_setting keys. */
export function circuitForZone(zoneType: number): { circuit: number; water: boolean } {
  if (zoneType === ZoneType.C1_WATER) return { circuit: 1, water: true };
  if (zoneType === ZoneType.C2_WATER) return { circuit: 2, water: true };
  return { circuit: zoneType, water: false };
}

interface LimitKeys {
  heatMin: string;
  heatMax: string;
  coolMin: string;
  coolMax: string;
  defaultHeatMin: number;
  defaultHeatMax: number;
  defaultCoolMin: number;
  defaultCoolMax: number;
}

const LIMIT_KEYS: Readonly<Record<number, LimitKeys>> = {
  [ZoneType.C1_AIR]: {
    heatMin: 'heatAirMinC1',
    heatMax: 'heatAirMaxC1',
    coolMin: 'coolAirMinC1',
    coolMax: 'coolAirMaxC1',
    defaultHeatMin: HEATING_MIN_TEMPERATURE,
    defaultHeatMax: HEATING_MAX_TEMPERATURE,
    defaultCoolMin: HEATING_MIN_TEMPERATURE,
    defaultCoolMax: HEATING_MAX_TEMPERATURE,
  },
  [ZoneType.C2_AIR]: {
    heatMin: 'heatAirMinC2',
    heatMax: 'heatAirMaxC2',
    coolMin: 'coolAirMinC2',
    coolMax: 'coolAirMaxC2',
    defaultHeatMin: HEATING_MIN_TEMPERATURE,
    defaultHeatMax: HEATING_MAX_TEMPERATURE,
    defaultCoolMin: HEATING_MIN_TEMPERATURE,
    defaultCoolMax: HEATING_MAX_TEMPERATURE,
  },
  [ZoneType.C1_WATER]: {
    heatMin: 'heatMinC1',
    heatMax: 'heatMaxC1',
    coolMin: 'coolMinC1',
    coolMax: 'coolMaxC1',
    defaultHeatMin: WATER_CIRCUIT_MIN_HEAT,
    defaultHeatMax: WATER_CIRCUIT_MAX_HEAT,
    defaultCoolMin: WATER_CIRCUIT_MIN_COOL,
    defaultCoolMax: WATER_CIRCUIT_MAX_COOL,
  },
  [ZoneType.C2_WATER]: {
    heatMin: 'heatMinC2',
    heatMax: 'heatMaxC2',
    coolMin: 'coolMinC2',
    coolMax: 'coolMaxC2',
    defaultHeatMin: WATER_CIRCUIT_MIN_HEAT,
    defaultHeatMax: WATER_CIRCUIT_MAX_HEAT,
    defaultCoolMin: WATER_CIRCUIT_MIN_COOL,
    defaultCoolMax: WATER_CIRCUIT_MAX_COOL,
  },
};

/** A limit as the CSNet web app reads it: missing, 0 and -1 mean "use the default". */
function limitValue(value: unknown, fallback: number): number {
  const parsed = num(value);
  return parsed === null || parsed === 0 || parsed === -1 ? fallback : parsed;
}

/** Target temperature range of a zone in a mode (0 = cool; heat, auto and unknown take the heating range). */
export function temperatureLimits(
  zoneType: number,
  mode: number | null,
  installationDevices: unknown,
  indoorId: number | null = null,
): TemperatureLimits {
  if (zoneType === ZoneType.SWIMMING_POOL) {
    return { min: SWIMMING_POOL_MIN_TEMPERATURE, max: SWIMMING_POOL_MAX_TEMPERATURE };
  }
  const status = indoorSection(installationDevices, 'heatingStatus', indoorId);
  if (zoneType === ZoneType.DHW) {
    // CSNet sends no minimum for the tank
    return {
      min: WATER_HEATER_MIN_TEMPERATURE,
      max: limitValue(status?.dhwMax, WATER_HEATER_MAX_TEMPERATURE),
    };
  }
  const keys = LIMIT_KEYS[zoneType];
  if (!keys || !status) return { min: null, max: null };
  // auto and an unknown mode take the heating limits, as the orders do (see setTemperatureForm)
  if (mode === Mode.COOL) {
    return { min: limitValue(status[keys.coolMin], keys.defaultCoolMin), max: limitValue(status[keys.coolMax], keys.defaultCoolMax) };
  }
  return { min: limitValue(status[keys.heatMin], keys.defaultHeatMin), max: limitValue(status[keys.heatMax], keys.defaultHeatMax) };
}

const EMAIL = /[^\s@"]+@[^\s@"]+\.[^\s@"]+/;

/** Copy of a value with every key of REDACTED_KEYS, and every e-mail address, replaced, at any depth. */
export function redact<T>(value: T): T {
  if (typeof value === 'string' && EMAIL.test(value)) return '**REDACTED**' as T;
  if (Array.isArray(value)) return value.map((item) => redact(item)) as T;
  if (isObject(value)) {
    const out: JsonObject = {};
    for (const [key, item] of Object.entries(value)) {
      out[key] = REDACTED_KEYS.has(key) ? '**REDACTED**' : redact(item);
    }
    return out as T;
  }
  return value;
}
