/*
 * The model profiles: the generic one, which sets no limit of its own, and the documented
 * R410A Yutaki S and S Combi (never R32, never a mix of families). A model's limits apply
 * only once the user has confirmed it from the nameplate: what CSNet gives is not enough
 * to tell the size, and nothing to tell the generation.
 */

import {
  referenceById, sCombiModel, sModel, S_COMBI_SIZES, S_SIZES,
} from './references.js';
import {
  GENERIC_PROFILE_ID, type IdentificationStatus, type LimitKey, type ModelLimits, type ModelProfile, type UnitProfile,
} from './types.js';

export const PROFILES_VERSION = '1.0.0';

export const S_SERIES = 'Yutaki S';
export const S_COMBI_SERIES = 'Yutaki S Combi';

const NO_LIMITS: ModelLimits = {
  pressureMinBar: null,
  pressureMaxBar: null,
  pressureSwitchOpenBar: null,
  pressureSwitchCloseBar: null,
  safetyValveBar: null,
  flowMinLpm: null,
  flowNominalLpm: null,
  flowMaxLpm: null,
  flowProtectionLpm: null,
  minWaterVolumeL: null,
};

export const GENERIC_PROFILE: ModelProfile = {
  id: GENERIC_PROFILE_ID,
  name: 'Generic',
  series: null,
  refrigerant: null,
  hp: null,
  nominalKw: null,
  indoorRefs: [],
  outdoorRefs: [],
  generic: true,
  limits: NO_LIMITS,
  references: {},
  version: PROFILES_VERSION,
};

/** Nominal heating capacity, 7/6 °C, water 30/35 °C (TCGB0146 p.36). */
const NOMINAL_KW: Readonly<Record<number, number>> = {
  4: 11, 5: 14, 6: 16, 8: 20, 10: 24,
};

/** To bar, L/min or litres, from the unit the manufacturer prints. */
function canonical(value: number, unit: string | null): number {
  if (unit === 'MPa') return Math.round(value * 1000) / 100;
  if (unit === 'm3/h') return Math.round((value * 10_000) / 60) / 10;
  return value;
}

/** The limits read from the references, so that a figure and its source cannot differ. */
function limitsFrom(references: Partial<Record<LimitKey, string>>): ModelLimits {
  const limits: ModelLimits = { ...NO_LIMITS };
  for (const [key, id] of Object.entries(references) as [LimitKey, string][]) {
    const reference = referenceById(id);
    if (!reference || reference.value === null) throw new Error(`Unknown reference ${id}`);
    limits[key] = canonical(reference.value, reference.unit);
  }
  return limits;
}

function profile(series: typeof S_SERIES | typeof S_COMBI_SERIES, hp: number): ModelProfile {
  const combi = series === S_COMBI_SERIES;
  const model = combi ? sCombiModel(hp) : sModel(hp);
  const references: Partial<Record<LimitKey, string>> = {
    pressureMinBar: 'tc.pressure_min',
    pressureMaxBar: 'tc.pressure_max',
    // for the S, only the alarm's value is documented clearly enough
    pressureSwitchOpenBar: combi ? 'sm.pressure_switch_open' : 'iom.alarm83_pressure',
    ...(combi ? { pressureSwitchCloseBar: 'sm.pressure_switch_close' } : {}),
    safetyValveBar: combi ? 'tc.safety_valve.s_combi' : 'tc.safety_valve.s',
    flowMinLpm: `tc.flow_min.${model}`,
    flowNominalLpm: `tc.flow_nominal.${model}`,
    flowMaxLpm: `tc.flow_max.${model}`,
    // 8 and 10 HP: the documents contradict each other, so none
    ...(hp <= 6 ? { flowProtectionLpm: 'sm.flow_protection.4_6hp' } : {}),
    minWaterVolumeL: `tc.water_volume_min.${model}`,
  };
  const phases = hp >= 8 ? ['WHNPE'] : ['WHVNPE', 'WHNPE'];
  return {
    id: `${combi ? 'yutaki-s-combi' : 'yutaki-s'}-r410a-${hp}hp`,
    name: `${series} ${hp} HP (R410A)`,
    series,
    refrigerant: 'R410A',
    hp,
    nominalKw: NOMINAL_KW[hp]!,
    indoorRefs: combi ? [model, `${model}-K`] : [model],
    outdoorRefs: phases.map((suffix) => `RAS-${hp}${suffix}`),
    generic: false,
    limits: limitsFrom(references),
    references,
    version: PROFILES_VERSION,
  };
}

export const PROFILES: readonly ModelProfile[] = [
  GENERIC_PROFILE,
  ...S_COMBI_SIZES.map((hp) => profile(S_COMBI_SERIES, hp)),
  ...S_SIZES.map((hp) => profile(S_SERIES, hp)),
];

/** A model's name, a size in horsepower written with the reader's decimal mark. */
export const profileName = (profile: ModelProfile, decimal: '.' | ','): string => profile.name.replace(/(\d)\.(\d)/, `$1${decimal}$2`);

export function profileById(id: unknown): ModelProfile | null {
  return PROFILES.find((item) => item.id === id) ?? null;
}

/** The profile whose limits may be used: the model's only once confirmed. */
export function applicableProfile(unitProfile: UnitProfile | null | undefined): ModelProfile {
  if (unitProfile?.status !== 'confirmed') return GENERIC_PROFILE;
  return profileById(unitProfile.profileId) ?? GENERIC_PROFILE;
}

/** What CSNet tells of an indoor unit (heatingStatus). */
export interface UnitClues {
  unitModel: number | null | undefined;
  ouCapacityCode: number | null | undefined;
}

export interface ProfileSuggestion {
  /** The family CSNet reports, among those with profiles; else null. */
  series: string | null;
  seriesStatus: Extract<IdentificationStatus, 'detected'> | null;
  /** A guess from the capacity code, to be checked on the nameplate: never applied. */
  profileId: string | null;
  profileStatus: Extract<IdentificationStatus, 'probable'> | null;
  /** The profiles of the family, for the user to choose from. */
  candidates: readonly string[];
}

/** heatingStatus.unitModel: 0 is a Yutaki S, 1 a Yutaki S Combi ("SC"). */
const SERIES_BY_UNIT_MODEL: Readonly<Record<number, string>> = { 0: S_SERIES, 1: S_COMBI_SERIES };

export function suggestProfile({ unitModel, ouCapacityCode }: UnitClues): ProfileSuggestion {
  const series = typeof unitModel === 'number' ? SERIES_BY_UNIT_MODEL[unitModel] ?? null : null;
  const family = series === null ? [] : PROFILES.filter((item) => item.series === series);
  // taken as eighths of a horsepower in the low seven bits: an assumption, hence "probable"
  const hp = typeof ouCapacityCode === 'number' && Number.isInteger(ouCapacityCode) && ouCapacityCode > 0
    // eslint-disable-next-line no-bitwise
    ? (ouCapacityCode & 0x7f) / 8 : null;
  const guess = family.find((item) => item.hp === hp) ?? null;
  return {
    series,
    seriesStatus: series === null ? null : 'detected',
    profileId: guess?.id ?? null,
    profileStatus: guess ? 'probable' : null,
    candidates: family.map((item) => item.id),
  };
}

const STATUSES: readonly IdentificationStatus[] = ['detected', 'declared', 'probable', 'confirmed'];
/** Longest nameplate reference kept. */
export const MAX_REF_LENGTH = 40;

/** A nameplate reference: letters, digits and the punctuation such references use. */
function nameplate(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const clean = value
    .slice(0, 200)
    .replace(/\s+/g, ' ')
    .replace(/[^A-Za-z0-9 ./()_-]/g, '')
    .replace(/^[^A-Za-z0-9]+/, '')
    .slice(0, MAX_REF_LENGTH)
    .trim();
  return clean || null;
}

/** A real date written YYYY-MM-DD, from 2000 on; after `today` when given: null. */
function date(value: unknown, today?: string): string | null {
  if (typeof value !== 'string' || !/^20\d{2}-\d{2}-\d{2}$/.test(value)) return null;
  const time = Date.parse(`${value}T00:00:00Z`);
  if (Number.isNaN(time) || new Date(time).toISOString().slice(0, 10) !== value) return null;
  return today !== undefined && value > today ? null : value;
}

/**
 * A stored or posted unit profile, or null when it names no known profile or status.
 * The other fields are cleaned; what cannot be kept is null.
 */
export function parseUnitProfile(value: unknown, today?: string): UnitProfile | null {
  if (typeof value !== 'object' || value === null) return null;
  const {
    profileId, status, indoorRef, outdoorRef, lastMaintenance,
  } = value as Record<string, unknown>;
  const known = profileById(profileId);
  const identified = STATUSES.find((item) => item === status);
  if (!known || !identified) return null;
  return {
    profileId: known.id,
    status: identified,
    indoorRef: nameplate(indoorRef),
    outdoorRef: nameplate(outdoorRef),
    lastMaintenance: date(lastMaintenance, today),
  };
}
