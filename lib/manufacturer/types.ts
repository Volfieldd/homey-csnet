/*
 * What is known of a heat pump model, and where each figure comes from. A rule of the
 * application is never shown as a requirement of Hitachi: its origin says which it is.
 */

export type RuleOrigin =
  | 'MANUFACTURER_ALARM'
  | 'MANUFACTURER_PROTECTION'
  | 'MANUFACTURER_OPERATING_RANGE'
  | 'INSTALLER_SETTING'
  | 'APPLICATION_HEURISTIC'
  | 'STATISTICAL_DEVIATION'
  | 'DATA_QUALITY';

export type Confidence = 'high' | 'medium' | 'low';

/** A figure and its source. */
export interface Reference {
  id: string;
  /** English, one line, in our own words. */
  description: string;
  /** Model references it applies to; empty: none in particular (application rules). */
  models: readonly string[];
  /** null for the application's own rules. */
  document: string | null;
  revision: string | null;
  section: string | null;
  /** Printed page. */
  page: string | null;
  conditions: string | null;
  value: number | null;
  unit: string | null;
  confidence: Confidence;
  origin: RuleOrigin;
}

/** The limits of a model; null: not documented, so no rule of its own. */
export interface ModelLimits {
  pressureMinBar: number | null;
  pressureMaxBar: number | null;
  pressureSwitchOpenBar: number | null;
  pressureSwitchCloseBar: number | null;
  safetyValveBar: number | null;
  flowMinLpm: number | null;
  flowNominalLpm: number | null;
  flowMaxLpm: number | null;
  /** Under it the unit's own protection acts (after its delay): never computed by us. */
  flowProtectionLpm: number | null;
  minWaterVolumeL: number | null;
}

export type LimitKey = keyof ModelLimits;

export interface ModelProfile {
  id: string;
  name: string;
  /** 'Yutaki S', 'Yutaki S Combi', or null for the generic profile. */
  series: string | null;
  refrigerant: string | null;
  hp: number | null;
  nominalKw: number | null;
  indoorRefs: readonly string[];
  outdoorRefs: readonly string[];
  generic: boolean;
  limits: ModelLimits;
  /** Reference id behind each documented limit. */
  references: Partial<Record<LimitKey, string>>;
  version: string;
}

/** How sure the model of a unit is: only 'confirmed' applies a model's own limits. */
export type IdentificationStatus = 'detected' | 'declared' | 'probable' | 'confirmed';

/** What is kept for one heat pump in the app's settings. */
export interface UnitProfile {
  profileId: string;
  status: IdentificationStatus;
  /** As read on the nameplate, typed by the user. */
  indoorRef: string | null;
  outdoorRef: string | null;
  /** YYYY-MM-DD */
  lastMaintenance: string | null;
}

export const GENERIC_PROFILE_ID = 'generic';
