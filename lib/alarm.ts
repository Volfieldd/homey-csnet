/*
 * Derived from CSNet Home for Home Assistant
 *   https://github.com/mmornati/home-assistant-csnet-home
 *   Copyright Marco Mornati (mmornati) and the project's contributors
 *   Licensed under the Apache License, Version 2.0
 * Upstream: custom_components/csnet_home/alarm_codes.py
 * Modified for Homey: TypeScript port of the Yutaki part (codes, texts, origins and check
 *   points); the service manual pages and the other unit families are left out.
 * See CREDITS.md and NOTICE.
 */

/**
 * What a Yutaki alarm code means, told the way CSNet Manager tells it.
 *
 * CSNet Manager's alarm page turns a code into a key of its translation files, then
 * shows the text of that key in the user's language. These are the tables of that
 * page, so the app shows the same texts as CSNet Manager. The texts themselves are
 * Hitachi's: they are read from CSNet Manager, not copied here.
 */

/** heatingStatus.unitModel of a Yutaki S80, M and Yutampo. */
const YUTAKI_S80 = 2;
const YUTAKI_M = 3;
const YUTAMPO = 5;
/** heatingStatus.ouCode of an outdoor unit using R290. */
const OU_CODE_R290 = 8;
/** The code CSNet records when the IoT module lost the cloud. */
const CONNECTION_LOST_CODE = -1;

/** CSNet texts are keyed by these. */
export type Texts = Readonly<Record<string, string>>;

/** What CSNet Manager needs to know of a unit to describe its alarms. */
export interface AlarmUnit {
  /** heatingStatus.unitModel */
  unitModel?: number | null;
  /** heatingStatus.ouCode */
  ouCode?: number | null;
}

/** What an alarm code means for a unit. */
export interface AlarmDetails {
  code: number;
  /** As the unit's display and CSNet Manager show it ("18", "3E"). */
  display: string;
  description: string | null;
  /** The part of the unit the alarm comes from. */
  origin: string | null;
  /** What to check, one point per line. */
  checkPoints: string | null;
}

/** Texts used when CSNet's files have none. */
const FALLBACK_TEXTS: Texts = {
  csonline_766: 'Cloud connection lost',
  csonline_767: 'The IoT interface stopped communicating with the CSNet server',
  'IUDATA.62': 'See the service manual',
};

// The tables of CSNet Manager's alarm page: code -> translation key.
/* eslint-disable object-property-newline -- tables, kept dense */

const YUTAKI_BCD_DESCRIPTION_KEYS: Readonly<Record<number, string>> = {
  62: 'STR_ALARM_EXP_3E', 91: 'STR_ALARM_EXP_5B', 92: 'STR_ALARM_EXP_5C', 238: 'STR_ALARM_EXP_EE',
};
const YUTAKI_DESCRIPTION_KEYS: Readonly<Record<number, string>> = {
  2: 'STR_ALARM_EXP_2', 3: 'STR_ALARM_EXP_3', 4: 'STR_ALARM_EXP_4', 5: 'STR_ALARM_EXP_5',
  6: 'STR_ALARM_EXP_6', 7: 'STR_ALARM_EXP_7', 8: 'STR_ALARM_EXP_8', 10: 'STR_ALARM_EXP_10',
  11: 'STR_ALARM_EXP_11', 12: 'STR_ALARM_EXP_12', 13: 'STR_ALARM_EXP_13', 14: 'STR_ALARM_EXP_14',
  15: 'STR_ALARM_EXP_15', 16: 'STR_ALARM_EXP_16', 17: 'STR_ALARM_EXP_17', 18: 'STR_ALARM_EXP_18',
  19: 'STR_ALARM_EXP_19', 20: 'STR_ALARM_EXP_20', 21: 'STR_ALARM_EXP_21', 22: 'STR_ALARM_EXP_22',
  23: 'STR_ALARM_EXP_23', 24: 'STR_ALARM_EXP_24', 25: 'STR_ALARM_EXP_25', 26: 'STR_ALARM_EXP_26',
  27: 'STR_ALARM_EXP_27_ECONOMIZER', 28: 'STR_ALARM_EXP_128', 29: 'STR_ALARM_EXP_29', 31: 'STR_ALARM_EXP_31',
  33: 'STR_ALARM_EXP_11', 34: 'STR_ALARM_EXP_12', 35: 'STR_ALARM_EXP_35', 36: 'STR_ALARM_EXP_36',
  38: 'STR_ALARM_EXP_38', 40: 'STR_ALARM_EXP_40', 41: 'STR_ALARM_EXP_41', 42: 'STR_ALARM_EXP_42',
  43: 'STR_ALARM_EXP_43', 44: 'STR_ALARM_EXP_44', 45: 'STR_ALARM_EXP_45', 46: 'STR_ALARM_EXP_46',
  47: 'STR_ALARM_EXP_47', 48: 'STR_ALARM_EXP_48', 49: 'STR_ALARM_OU_49', 51: 'STR_ALARM_EXP_51',
  53: 'STR_ALARM_EXP_53', 54: 'STR_ALARM_EXP_54', 55: 'STR_ALARM_EXP_55', 57: 'STR_ALARM_EXP_57',
  59: 'STR_ALARM_OU_59', 60: 'STR_ALARM_EXP_60', 61: 'csonline_69', 63: 'WaterModuleAlarm.63',
  70: 'STR_ALARM_EXP_70', 71: 'STR_ALARM_EXP_70', 72: 'STR_ALARM_EXP_72', 73: 'STR_ALARM_EXP_73',
  74: 'STR_ALARM_EXP_74', 75: 'STR_ALARM_EXP_75', 76: 'STR_ALARM_EXP_76', 77: 'STR_ALARM_EXP_77',
  78: 'STR_ALARM_EXP_78', 79: 'STR_ALARM_EXP_79', 80: 'STR_ALARM_EXP_80', 81: 'STR_ALARM_EXP_81',
  83: 'STR_ALARM_EXP_83', 84: 'STR_ALARM_EXP_84', 85: 'STR_ALARM_EXP_85', 90: 'STR_ALARM_EXP_90',
  91: 'STR_ALARM_EXP_5B', 92: 'STR_ALARM_EXP_5C', 101: 'STR_ALARM_EXP_101', 102: 'STR_ALARM_EXP_102',
  103: 'STR_ALARM_EXP_103', 104: 'STR_ALARM_EXP_104', 105: 'STR_ALARM_EXP_105', 106: 'STR_ALARM_EXP_106',
  107: 'WaterModuleAlarm.107', 124: 'STR_ALARM_EXP_124', 125: 'STR_ALARM_EXP_125', 126: 'STR_ALARM_EXP_126',
  127: 'STR_ALARM_EXP_127', 128: 'STR_ALARM_EXP_128', 129: 'STR_ALARM_EXP_129', 130: 'STR_ALARM_EXP_130',
  132: 'STR_ALARM_EXP_132', 134: 'STR_ALARM_EXP_134', 135: 'STR_ALARM_EXP_135', 136: 'STR_ALARM_EXP_136',
  151: 'STR_ALARM_EXP_151', 152: 'STR_ALARM_EXP_152', 153: 'STR_ALARM_EXP_153', 154: 'STR_ALARM_EXP_154',
  155: 'STR_ALARM_EXP_155', 156: 'STR_ALARM_EXP_156', 157: 'STR_ALARM_EXP_157', 202: 'STR_ALARM_EXP_202',
  203: 'STR_ALARM_EXP_203', 204: 'STR_ALARM_EXP_204', 205: 'STR_ALARM_EXP_205', 208: 'STR_ALARM_EXP_208',
  209: 'STR_ALARM_EXP_209', 211: 'STR_ALARM_EXP_211', 212: 'STR_ALARM_EXP_212', 213: 'STR_ALARM_EXP_213',
  214: 'STR_ALARM_EXP_214', 215: 'STR_ALARM_EXP_215', 216: 'STR_ALARM_EXP_216', 217: 'STR_ALARM_EXP_217',
  218: 'STR_ALARM_EXP_218', 220: 'STR_ALARM_EXP_220', 238: 'STR_ALARM_EXP_EE',
};
const YUTAKI_BCD_ORIGIN_KEYS: Readonly<Record<number, string>> = {
  62: 'STR_ORIGIN_INVERTER', 91: 'STR_ORIGIN_OUTDOOR_FAN', 92: 'STR_ORIGIN_OUTDOOR_FAN',
  238: 'STR_ORIGIN_COMPRESSOR',
};
const YUTAKI_ORIGIN_KEYS: Readonly<Record<number, string>> = {
  2: 'STR_REFRIGERANT_CYCLE', 3: 'STR_ORIGIN_TRANSMISSION', 4: 'STR_ORIGIN_TRANSMISSION',
  5: 'STR_ORIGIN_POWER_SUPPLY', 6: 'STR_ORIGIN_VOLTAGE', 7: 'STR_REFRIGERANT_CYCLE',
  8: 'STR_REFRIGERANT_CYCLE', 10: 'STR_ORIGIN_INDOOR', 23: 'STR_ORIGIN_2ND_CYCLE', 27: 'STR_ORIGIN_OUTDOOR',
  31: 'STR_ORIGIN_SYSTEM', 35: 'STR_ORIGIN_SYSTEM', 36: 'STR_ORIGIN_SYSTEM', 41: 'STR_ORIGIN_INDOOR',
  42: 'STR_REFRIGERANT_CYCLE', 43: 'STR_REFRIGERANT_CYCLE', 44: 'STR_REFRIGERANT_CYCLE',
  45: 'STR_REFRIGERANT_CYCLE', 46: 'STR_REFRIGERANT_CYCLE', 47: 'STR_REFRIGERANT_CYCLE',
  48: 'STR_ORIGIN_INVERTER', 49: 'STR_REFRIGERANT_CYCLE', 51: 'STR_ORIGIN_INVERTER',
  53: 'STR_ORIGIN_INVERTER', 54: 'STR_ORIGIN_INVERTER', 55: 'STR_ORIGIN_INVERTER',
  57: 'STR_ORIGIN_OUTDOOR_FAN', 60: 'STR_ORIGIN_COMUNICATION', 61: 'STR_ORIGIN_COMUNICATION',
  77: 'STR_ORIGIN_INDOOR_UNIT_CONTROLLER', 78: 'STR_ORIGIN_INDOOR_UNIT_CONTROLLER', 79: 'STR_ORIGIN_SYSTEM',
  80: 'STR_ORIGIN_INDOOR_UNIT_CONTROLLER', 81: 'STR_ORIGIN_INDOOR', 85: 'STR_ORIGIN_INDOOR',
  91: 'STR_ORIGIN_OUTDOOR_FAN', 92: 'STR_ORIGIN_OUTDOOR_FAN', 101: 'STR_ORIGIN_2ND_CYCLE',
  102: 'STR_ORIGIN_2ND_CYCLE', 103: 'STR_ORIGIN_2ND_CYCLE', 104: 'STR_ORIGIN_2ND_CYCLE',
  105: 'STR_ORIGIN_2ND_CYCLE', 106: 'STR_ORIGIN_2ND_CYCLE', 124: 'STR_ORIGIN_2ND_CYCLE',
  125: 'STR_ORIGIN_2ND_CYCLE', 126: 'STR_ORIGIN_2ND_CYCLE', 127: 'STR_ORIGIN_2ND_CYCLE',
  128: 'STR_ORIGIN_2ND_CYCLE', 129: 'STR_ORIGIN_2ND_CYCLE', 130: 'STR_ORIGIN_2ND_CYCLE',
  132: 'STR_ORIGIN_2ND_CYCLE', 134: 'STR_ORIGIN_2ND_CYCLE', 135: 'STR_ORIGIN_2ND_CYCLE',
  136: 'STR_ORIGIN_2ND_CYCLE', 151: 'STR_ORIGIN_2ND_CYCLE', 152: 'STR_ORIGIN_2ND_CYCLE',
  153: 'STR_ORIGIN_2ND_CYCLE', 154: 'STR_ORIGIN_2ND_CYCLE', 155: 'STR_ORIGIN_2ND_CYCLE',
  156: 'STR_ORIGIN_2ND_CYCLE', 157: 'STR_ORIGIN_2ND_CYCLE', 202: 'STR_ORIGIN_INDOOR',
  203: 'STR_ORIGIN_INDOOR', 204: 'STR_ORIGIN_INDOOR', 205: 'STR_ORIGIN_INDOOR',
  208: 'STR_ORIGIN_CASCADE_CONTROLLER', 209: 'STR_ORIGIN_CASCADE_CONTROLLER',
  211: 'STR_ORIGIN_CASCADE_MODULE', 212: 'STR_ORIGIN_CASCADE_MODULE', 213: 'STR_ORIGIN_CASCADE_MODULE',
  214: 'STR_ORIGIN_CASCADE_MODULE', 215: 'STR_ORIGIN_CASCADE_MODULE', 216: 'STR_ORIGIN_CASCADE_MODULE',
  217: 'STR_ORIGIN_CASCADE_MODULE', 218: 'STR_ORIGIN_CASCADE_MODULE', 220: 'STR_ORIGIN_UNIT_CONTROLLER',
  238: 'STR_ORIGIN_COMPRESSOR',
};

// Origins that depend on the unit (the "Origin Type Note" groups of the web app)
const ORIGIN_NOTE_1 = new Set([11, 12, 13, 14, 75, 76, 83]);
const ORIGIN_NOTE_2 = new Set([15, 16, 17, 18, 19, 25, 33, 34, 40, 72, 73, 74]);
const ORIGIN_NOTE_3 = new Set([20, 21, 22, 24, 28, 29, 38, 59]);
// Outdoor on an R290 unit, indoor otherwise
const ORIGIN_R290_OUTDOOR = new Set([26, 71, 84, 90]);
/* eslint-enable object-property-newline */

// [^<>]: a text with many '<' and no '>' stays linear
const TAG = /<[^<>]*>/g;
const BREAK = /<br\s*\/?>/gi;
const ENTITIES: Readonly<Record<string, string>> = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ',
};

/** A CSNet text without its HTML: line breaks kept, other tags removed. */
export function cleanText(text: unknown): string | null {
  if (typeof text !== 'string') return null;
  const plain = text
    .replace(BREAK, '\n')
    .replace(TAG, '')
    .replace(/&(#\d+|#x[\da-f]+|[a-z]+);/gi, (entity: string, name: string) => {
      if (name.startsWith('#')) {
        const hex = name[1] === 'x' || name[1] === 'X';
        const code = Number.parseInt(name.slice(hex ? 2 : 1), hex ? 16 : 10);
        // an invalid code point is kept as written (fromCodePoint would throw)
        return code > 0 && code <= 0x10FFFF ? String.fromCodePoint(code) : entity;
      }
      return ENTITIES[name.toLowerCase()] ?? entity;
    });
  const lines = plain.split('\n').map((line) => line.split(/\s+/).filter(Boolean).join(' ')).filter(Boolean);
  return lines.length > 0 ? lines.join('\n') : null;
}

/** True for a code written with a letter (BCD encoded in its low byte). */
export function hasAlarmLetter(code: number): boolean {
  return (code & 0xff00) > 0;
}

/** The code a BCD-encoded low byte stands for, as CSNet Manager decodes it. */
export function reverseBcd(value: number): number {
  return (Math.floor(value / 10) - 1) * 16 + (value % 10) + 10;
}

/** The value the alarm tables use for a code, and whether it was BCD encoded. */
export function decodeCode(code: number): { value: number; bcd: boolean } {
  if (code > 0 && hasAlarmLetter(code)) return { value: reverseBcd(code & 0xff), bcd: true };
  return { value: code, bcd: false };
}

/** A code as the unit's display and CSNet Manager show it. */
export function displayCode(code: number | null | undefined): string {
  if (typeof code !== 'number' || !Number.isInteger(code) || code === 0) return '0';
  if (code < 0) return String(code);
  const { value, bcd } = decodeCode(code);
  return bcd ? value.toString(16).toUpperCase() : String(code);
}

function lookup(texts: Texts, key: string | undefined): string | null {
  return key ? cleanText(texts[key]) : null;
}

function label(texts: Texts, key: string): string {
  return lookup(texts, key) ?? FALLBACK_TEXTS[key]!;
}

function descriptionKey(value: number, bcd: boolean, unit: AlarmUnit): string | undefined {
  if (bcd && value in YUTAKI_BCD_DESCRIPTION_KEYS) return YUTAKI_BCD_DESCRIPTION_KEYS[value];
  if (value === 19 && unit.unitModel === YUTAKI_S80) return 'WaterModuleAlarm.19.s80';
  return YUTAKI_DESCRIPTION_KEYS[value];
}

function originKey(value: number, bcd: boolean, unit: AlarmUnit): string | undefined {
  if (bcd && value in YUTAKI_BCD_ORIGIN_KEYS) return YUTAKI_BCD_ORIGIN_KEYS[value];
  const r290 = unit.ouCode === OU_CODE_R290;
  const yutakiM = unit.unitModel === YUTAKI_M;
  if (ORIGIN_NOTE_1.has(value)) {
    if (r290) return 'STR_ORIGIN_OUTDOOR';
    return yutakiM ? 'STR_YUTAKI_M' : 'STR_ORIGIN_INDOOR';
  }
  if (ORIGIN_NOTE_2.has(value) || value === 70) return yutakiM ? 'STR_YUTAKI_M' : 'STR_ORIGIN_INDOOR';
  if (ORIGIN_NOTE_3.has(value)) return yutakiM ? 'STR_YUTAKI_M' : 'STR_ORIGIN_OUTDOOR';
  if (ORIGIN_R290_OUTDOOR.has(value)) return r290 ? 'STR_ORIGIN_OUTDOOR' : 'STR_ORIGIN_INDOOR';
  return YUTAKI_ORIGIN_KEYS[value];
}

/**
 * What an alarm code means for a unit, or null when there is no alarm. Without texts
 * (CSNet's files could not be read) only the code is known: nothing is made up.
 */
export function describeAlarm(code: number | null | undefined, unit: AlarmUnit = {}, texts: Texts = {}): AlarmDetails | null {
  if (typeof code !== 'number' || !Number.isInteger(code) || code === 0) return null;
  const display = displayCode(code);

  if (code === CONNECTION_LOST_CODE) {
    return {
      code,
      display,
      origin: null,
      checkPoints: null,
      description: `${label(texts, 'csonline_766')}. ${label(texts, 'csonline_767')}`,
    };
  }

  const { value, bcd } = decodeCode(code);
  let description = lookup(texts, descriptionKey(value, bcd, unit));
  if (description === null && Object.keys(texts).length > 0) description = label(texts, 'IUDATA.62');
  return {
    code,
    display,
    description,
    origin: lookup(texts, originKey(value, bcd, unit)),
    checkPoints: unit.unitModel === YUTAMPO ? null : lookup(texts, `Factors.${value}`),
  };
}
