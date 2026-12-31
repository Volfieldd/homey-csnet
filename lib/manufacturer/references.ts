/*
 * Every manufacturer figure and every rule of thumb of the application that the monitoring
 * leans on, each with a stable id. A MANUFACTURER_* origin means a document and a printed
 * page back the figure; a rule of the application has no document. Figures keep the unit
 * the manufacturer prints (profiles.ts converts them). Sources and doubts:
 * docs/manufacturer-references.md.
 */

import { DEFAULT_MAX_GAP_MS } from '../cycles.js';
import {
  DEFAULT_HEALTH_SETTINGS, DEFROST_LONG_MS, DEFROST_WINDOW_MS, DEFROSTS_PER_WINDOW, DHW_COLD_GAP, DHW_RECOVERED_GAP,
  HEALTH_DELAY_MS, NO_HEAT_DELTA, PRESSURE_FALL, PRESSURE_FALL_WITHIN_MS, PRESSURE_MIN_COVERAGE_MS, PRESSURE_OUTLIER,
  PRESSURE_RECENT_MS, PRESSURE_SAME_PUMP_SPEED, PRESSURE_SAME_TEMPERATURE, PRESSURE_SIGNAL_BAR, PRESSURE_WINDOW_MS,
  REFRIGERANT, SHORT_CYCLES, SILENT_AFTER_MS, SILENT_LOSS_MS, SLOW_HEATING_GAP, STALE_CONTACT_MS, TRANSITION_MS,
} from '../health.js';
import { COP_TREND, FLOW_TREND, PRESSURE_TREND } from '../trends.js';
import type { Confidence, Reference, RuleOrigin } from './types.js';

/** The R410A sizes the documents cover. The 2 to 3 HP units use R32: not here. */
export const S_COMBI_SIZES = [4, 5, 6] as const;
export const S_SIZES = [4, 5, 6, 8, 10] as const;

export const sCombiModel = (hp: number): string => `RWD-${hp.toFixed(1)}NW1E-220S`;
export const sModel = (hp: number): string => `RWM-${hp.toFixed(1)}N1E`;

const S_COMBI = S_COMBI_SIZES.map(sCombiModel);
const S = S_SIZES.map(sModel);
const SMALL = [...S_COMBI, ...[4, 5, 6].map(sModel)];
const LARGE = [8, 10].map(sModel);
const ALL = [...S_COMBI, ...S];

interface Document {
  document: string;
  revision: string;
}

/** Technical Catalogue, "Yutaki R32 / R410A series". */
const TC: Document = { document: 'TCGB0146', revision: 'rev.1 12/2022' };
/** Service Manual of the same series. */
const SM: Document = { document: 'SMGB0146', revision: 'rev.0 12/2022' };
/** Installation and Operation Manual of the indoor units. */
const IOM: Document = { document: 'PMML0575', revision: 'rev.1 09/2021' };

interface Figure {
  id: string;
  description: string;
  value: number | null;
  unit: string | null;
  confidence?: Confidence;
  conditions?: string;
  section?: string;
}

function manufacturer(source: Document, page: string, origin: RuleOrigin, models: readonly string[], figure: Figure): Reference {
  return {
    models,
    ...source,
    page,
    origin,
    section: null,
    conditions: null,
    confidence: 'high',
    ...figure,
  };
}

function application(
  id: string,
  description: string,
  value: number,
  unit: string,
  origin: RuleOrigin = 'APPLICATION_HEURISTIC',
): Reference {
  return {
    id, description, models: [], document: null, revision: null, section: null, page: null, conditions: null, value, unit, confidence: 'low', origin,
  };
}

// Technical Catalogue p.128 and p.65-66: figures of each size
const FLOW_MIN: Readonly<Record<number, number>> = {
  4: 1.0, 5: 1.1, 6: 1.2, 8: 2.0, 10: 2.2,
};
const FLOW_NOMINAL: Readonly<Record<number, number>> = {
  4: 1.9, 5: 2.4, 6: 2.6, 8: 3.4, 10: 4.1,
};
const FLOW_MAX_S: Readonly<Record<number, number>> = {
  4: 2.9, 5: 3.0, 6: 3.0, 8: 4.5, 10: 4.6,
};
const FLOW_MAX_S_COMBI: Readonly<Record<number, number>> = { 4: 2.7, 5: 2.8, 6: 2.8 };
const WATER_VOLUME: Readonly<Record<number, number>> = {
  4: 38, 5: 46, 6: 55, 8: 76, 10: 79,
};

function hydraulics(model: string, hp: number, maxima: Readonly<Record<number, number>>, nominalPage: string): Reference[] {
  const hydraulic = { section: '5.3.1' };
  const range = (page: string, figure: Figure) => manufacturer(TC, page, 'MANUFACTURER_OPERATING_RANGE', [model], figure);
  return [
    range('128', {
      ...hydraulic, id: `tc.flow_min.${model}`, description: 'Minimum water flow of the working range', value: FLOW_MIN[hp]!, unit: 'm3/h', conditions: 'Water 30/35 °C, outdoor 7/6 °C',
    }),
    range(nominalPage, {
      id: `tc.flow_nominal.${model}`,
      description: 'Nominal water flow of the rating point, not a normal value at every load',
      value: FLOW_NOMINAL[hp]!,
      unit: 'm3/h',
      conditions: 'Water 30/35 °C, 5 K',
    }),
    range('128', {
      ...hydraulic, id: `tc.flow_max.${model}`, description: 'Maximum water flow of the working range', value: maxima[hp]!, unit: 'm3/h', conditions: 'Water 30/35 °C, outdoor 7/6 °C',
    }),
    range('128', {
      ...hydraulic,
      id: `tc.water_volume_min.${model}`,
      description: 'Minimum water volume of the installation',
      value: WATER_VOLUME[hp]!,
      unit: 'L',
      conditions: 'ON/OFF differential of 4 K (footnote p.129)',
    }),
  ];
}

const HYDRAULIC_REFERENCES: Reference[] = [
  ...S_COMBI_SIZES.flatMap((hp) => hydraulics(sCombiModel(hp), hp, FLOW_MAX_S_COMBI, '66')),
  ...S_SIZES.flatMap((hp) => hydraulics(sModel(hp), hp, FLOW_MAX_S, '65')),
];

const MANUFACTURER_REFERENCES: Reference[] = [
  // water pressure
  manufacturer(TC, '128', 'MANUFACTURER_OPERATING_RANGE', ALL, {
    id: 'tc.pressure_min', section: '5.3.1', description: 'Minimum allowable water pressure', value: 0.1, unit: 'MPa',
  }),
  manufacturer(TC, '128', 'MANUFACTURER_OPERATING_RANGE', ALL, {
    id: 'tc.pressure_max', section: '5.3.1', description: 'Maximum allowable water pressure', value: 0.3, unit: 'MPa',
  }),
  manufacturer(IOM, '160', 'MANUFACTURER_OPERATING_RANGE', ALL, {
    id: 'iom.pressure_recommended_min', section: '10.1.2', description: 'Lower end of the water pressure wanted at the yearly check', value: 1.5, unit: 'bar',
  }),
  manufacturer(IOM, '160', 'MANUFACTURER_OPERATING_RANGE', ALL, {
    id: 'iom.pressure_recommended_max', section: '10.1.2', description: 'Upper end of the water pressure wanted at the yearly check', value: 2.0, unit: 'bar',
  }),
  manufacturer(SM, '39', 'MANUFACTURER_PROTECTION', S_COMBI, {
    id: 'sm.pressure_switch_open', section: '2.2.2', description: 'Low water pressure protection acts', value: 0.5, unit: 'bar', confidence: 'medium',
  }),
  manufacturer(SM, '39', 'MANUFACTURER_PROTECTION', S_COMBI, {
    id: 'sm.pressure_switch_close', section: '2.2.2', description: 'Low water pressure protection releases', value: 0.9, unit: 'bar', confidence: 'medium',
  }),
  manufacturer(TC, '76', 'MANUFACTURER_PROTECTION', S, {
    id: 'tc.safety_valve.s', description: 'Opening pressure of the space heating safety valve', value: 3, unit: 'bar',
  }),
  manufacturer(TC, '78', 'MANUFACTURER_PROTECTION', S_COMBI, {
    id: 'tc.safety_valve.s_combi', description: 'Opening pressure of the space heating safety valve', value: 3, unit: 'bar',
  }),
  manufacturer(TC, '78', 'MANUFACTURER_OPERATING_RANGE', S_COMBI, {
    id: 'tc.expansion_precharge', description: 'Factory air pre-load of the expansion vessel', value: 1.0, unit: 'bar',
  }),
  manufacturer(IOM, '155', 'MANUFACTURER_ALARM', ALL, {
    id: 'iom.alarm83_pressure', section: '9', description: 'Alarm 83: water pressure under this value', value: 0.5, unit: 'bar',
  }),
  manufacturer(SM, '733', 'MANUFACTURER_ALARM', S_COMBI, {
    id: 'sm.alarm83_delay', section: '6', description: 'Alarm 83: how long the low pressure lasts, with a pump requested', value: 60, unit: 's', confidence: 'medium',
  }),
  manufacturer(IOM, '155', 'MANUFACTURER_ALARM', ALL, {
    id: 'iom.alarm84_pressure', section: '9', description: 'Alarm 84: water pressure at or above this value', value: 3.7, unit: 'bar',
  }),

  // water flow
  manufacturer(SM, '724', 'MANUFACTURER_ALARM', SMALL, {
    id: 'sm.flow_protection.4_6hp',
    section: '6',
    description: 'Low flow protection of the 4 to 6 HP units (alarm 70)',
    value: 0.8,
    unit: 'm3/h',
    confidence: 'medium',
    conditions: 'For 60 s with a pump requested; also SM p.39',
  }),
  manufacturer(TC, '196', 'MANUFACTURER_ALARM', SMALL, {
    id: 'tc.flow_alarm.4_6hp', section: '8.8.5', description: 'Catalogue value of the low flow alarm, differs from the Service Manual: not applied', value: 12, unit: 'L/min', confidence: 'medium',
  }),
  manufacturer(SM, '724', 'MANUFACTURER_ALARM', LARGE, {
    id: 'sm.flow_protection.8_10hp', section: '6', description: 'Low flow protection of the 8 and 10 HP units, contradicted by the catalogue: not applied', value: 1.5, unit: 'm3/h', confidence: 'low',
  }),
  manufacturer(TC, '196', 'MANUFACTURER_ALARM', LARGE, {
    id: 'tc.flow_alarm.8_10hp', section: '8.8.5', description: 'Catalogue value of the low flow alarm, contradicts the Service Manual: not applied', value: 20, unit: 'L/min', confidence: 'low',
  }),
  manufacturer(SM, '724', 'MANUFACTURER_ALARM', ALL, {
    id: 'sm.alarm70_delay', section: '6', description: 'Alarm 70: how long the low flow lasts before the retry', value: 60, unit: 's', confidence: 'medium',
  }),

  // water and refrigerant temperatures
  manufacturer(SM, '727', 'MANUFACTURER_ALARM', ALL, {
    id: 'sm.alarm74_margin', section: '6', description: 'Alarm 74: outlet water above the maximum water temperature by this much, for 20 s', value: 5, unit: 'K', confidence: 'medium',
  }),
  manufacturer(SM, '728', 'MANUFACTURER_ALARM', ALL, {
    id: 'sm.alarm75_water', section: '6', description: 'Alarm 75: water at or under this temperature, for 30 s', value: 2, unit: '°C', confidence: 'medium',
  }),
  manufacturer(SM, '729', 'MANUFACTURER_ALARM', ALL, {
    id: 'sm.alarm76_refrigerant',
    section: '6',
    description: 'Alarm 76: gas or liquid pipe at or under this temperature, for 30 s',
    value: -10,
    unit: '°C',
    confidence: 'medium',
    conditions: 'With outlet water under 6 °C; -20 °C whatever the water',
  }),
  manufacturer(TC, '66', 'MANUFACTURER_OPERATING_RANGE', ALL, {
    id: 'tc.water_outlet_min', description: 'Lowest outlet water temperature in heating', value: 20, unit: '°C',
  }),
  manufacturer(TC, '66', 'MANUFACTURER_OPERATING_RANGE', ALL, {
    id: 'tc.water_outlet_max', description: 'Highest outlet water temperature in heating', value: 60, unit: '°C',
  }),
  manufacturer(TC, '64', 'MANUFACTURER_OPERATING_RANGE', ALL, {
    id: 'tc.heating_outdoor_min', description: 'Lowest outdoor temperature in heating (outdoor unit table)', value: -20, unit: '°C', conditions: 'The indoor unit tables (p.65-66) print -25 °C',
  }),

  // compressor, heaters, hot water, maintenance
  manufacturer(SM, '69', 'MANUFACTURER_PROTECTION', ALL, {
    id: 'sm.compressor_restart_guard', description: 'Minimum stop before the compressor starts again', value: 3, unit: 'min',
  }),
  manufacturer(IOM, '155', 'MANUFACTURER_PROTECTION', ALL, {
    id: 'iom.alarm100_count', section: '9', description: 'Alarms 02, 07, 08, 45 or 47 this many times within 6 h stop the compressor (100 / EE)', value: 3, unit: 'alarms',
  }),
  manufacturer(TC, '78', 'MANUFACTURER_PROTECTION', S_COMBI, {
    id: 'tc.heater_thermostat_manual', description: 'Electric heater thermostat with manual reset (±5 %)', value: 75, unit: '°C', confidence: 'medium',
  }),
  manufacturer(TC, '78', 'MANUFACTURER_PROTECTION', S_COMBI, {
    id: 'tc.heater_thermostat_cutout', description: 'Electric heater security thermostat cut-out', value: 90, unit: '°C', confidence: 'medium',
  }),
  manufacturer(IOM, '90', 'MANUFACTURER_PROTECTION', ALL, {
    id: 'iom.antilegionella_abandon', description: 'An anti-legionella cycle not reached after this long is abandoned', value: 6, unit: 'h',
  }),
  manufacturer(IOM, '160', 'MANUFACTURER_OPERATING_RANGE', ALL, {
    id: 'iom.maintenance_interval', section: '10.1.2', description: 'Indoor unit checked by a qualified technician at least this often', value: 12, unit: 'months',
  }),
];

/**
 * The application's own thresholds, one reference per rule. The values are the constants
 * the rules run on (the adjustable ones: their default), read from where the rules are, so
 * that a reference cannot say anything else.
 */
const MINUTE = 60_000;
const HOUR = 3_600_000;
const SECOND = 1_000;
const minutes = (ms: number) => ms / MINUTE;
const percent = (fraction: number) => Math.round(fraction * 100);
const DEFAULTS = DEFAULT_HEALTH_SETTINGS;

const APPLICATION_REFERENCES: Reference[] = [
  application('app.unit_silent.minutes', 'Unit not heard from by CSNet for this long', minutes(SILENT_AFTER_MS), 'min', 'DATA_QUALITY'),
  application('app.unit_silent.loss', 'Silence taken as a loss of the service', minutes(SILENT_LOSS_MS), 'min', 'DATA_QUALITY'),
  application('app.stale_contact', 'Older than this, a reading is not judged', minutes(STALE_CONTACT_MS), 'min', 'DATA_QUALITY'),
  application('app.reading_gap', 'Longest time between two readings of one series, at a reading a minute', DEFAULT_MAX_GAP_MS / SECOND, 's', 'DATA_QUALITY'),
  application('app.pressure_low.min', 'Low water pressure warning (default, adjustable)', DEFAULTS.pressureMin, 'bar'),
  application('app.pressure_low.delay', 'Confirmation of a low pressure, on two readings', minutes(HEALTH_DELAY_MS.pressure_low), 'min'),
  application('app.pressure_high.max', 'High water pressure warning (default, adjustable)', DEFAULTS.pressureMax, 'bar'),
  application('app.pressure_high.delay', 'Confirmation of a high pressure', minutes(HEALTH_DELAY_MS.pressure_high), 'min'),
  application('app.pressure_drop.drop', 'Pressure drop at a comparable water temperature (default, adjustable)', DEFAULTS.pressureDrop, 'bar'),
  application('app.pressure_drop.window', 'Readings a pressure drop is measured against', PRESSURE_WINDOW_MS / HOUR, 'h'),
  application('app.pressure_drop.coverage', 'Readings needed before a pressure drop is looked for', minutes(PRESSURE_MIN_COVERAGE_MS), 'min'),
  application('app.pressure_drop.water_gap', 'Return water this close for two pressures to be compared', PRESSURE_SAME_TEMPERATURE, 'K'),
  application('app.pressure_drop.recent', 'Latest readings whose median is compared', minutes(PRESSURE_RECENT_MS), 'min', 'STATISTICAL_DEVIATION'),
  application('app.pressure_drop.pump_gap', 'Pump speeds this close for two pressures to be compared', PRESSURE_SAME_PUMP_SPEED, '%'),
  application('app.pressure_drop.outlier', 'A reading this far from the median of the others is left out', PRESSURE_OUTLIER, 'bar', 'DATA_QUALITY'),
  application('app.pressure_drop.transition', 'Readings left out after a change of mode, pump state or a defrost', minutes(TRANSITION_MS), 'min', 'DATA_QUALITY'),
  application('app.pressure_fall.drop', 'Fast fall of the pressure to check now', PRESSURE_FALL, 'bar'),
  application('app.pressure_fall.within', 'Time the fast fall happens in', minutes(PRESSURE_FALL_WITHIN_MS), 'min'),
  application('app.pressure_high.signal', 'Pressure signalled near the usual safety valve', PRESSURE_SIGNAL_BAR, 'bar'),
  application('app.circulation.flow_min', 'No circulation under this flow while the pump runs (default, adjustable)', DEFAULTS.flowMin, 'L/min'),
  application('app.circulation.delay', 'Confirmation of a lack of circulation', minutes(HEALTH_DELAY_MS.circulation), 'min'),
  application('app.no_heat.delta', 'No heat made under this outlet to return difference', NO_HEAT_DELTA, 'K'),
  application('app.no_heat.delay', 'Confirmation of no heat', minutes(HEALTH_DELAY_MS.no_heat), 'min'),
  application('app.slow_heating.gap', 'Outlet water this far under its target', SLOW_HEATING_GAP, 'K'),
  application('app.slow_heating.delay', 'Confirmation of slow heating', minutes(HEALTH_DELAY_MS.slow_heating), 'min'),
  application('app.dhw_cold.gap', 'Hot water tank this far under its target', DHW_COLD_GAP, 'K'),
  application('app.dhw_cold.recovered_gap', 'Hot water tank recovered within this much of its target', DHW_RECOVERED_GAP, 'K'),
  application('app.dhw_cold.delay', 'Confirmation of a cold tank', HEALTH_DELAY_MS.dhw_cold / HOUR, 'h'),
  application('app.short_cycling.starts', 'Compressor starts in one hour (default, adjustable)', DEFAULTS.startsPerHour, 'starts/h'),
  application('app.short_cycling.repeated_starts', 'Starts an hour, two hours running, with short runs (default, adjustable)', SHORT_CYCLES.startsPerHour, 'starts/h'),
  application('app.short_cycling.short_run', 'Median run at or under this counts as short (default, adjustable)', SHORT_CYCLES.medianRunMinutes, 'min'),
  application('app.discharge_high.max', 'High discharge temperature warning (default, adjustable)', DEFAULTS.dischargeMax, '°C'),
  application('app.discharge_high.delay', 'Confirmation of a high discharge temperature', minutes(HEALTH_DELAY_MS.discharge_high), 'min'),
  application('app.refrigerant.discharge_gap', 'Experimental: discharge gas above the outlet water by this much', REFRIGERANT.dischargeGap, 'K'),
  application('app.refrigerant.evaporator_gap', 'Experimental: outdoor coil under the air by this much', REFRIGERANT.evaporatorGap, 'K'),
  application('app.refrigerant.delay', 'Confirmation of the refrigerant signs', minutes(HEALTH_DELAY_MS.refrigerant), 'min'),
  application('app.defrost_long.minutes', 'Long defrost', minutes(DEFROST_LONG_MS), 'min'),
  application('app.defrost_frequent.count', 'More defrosts than this within the window', DEFROSTS_PER_WINDOW, 'defrosts'),
  application('app.defrost_frequent.window', 'Window the defrosts are counted over', DEFROST_WINDOW_MS / HOUR, 'h'),
  application('app.backup_heater.outdoor', 'Backup heater not expected from this outdoor temperature (default, adjustable)', DEFAULTS.backupOutdoorMin, '°C'),
  application('app.backup_heater.delay', 'Confirmation of the backup heater', minutes(HEALTH_DELAY_MS.backup_heater), 'min'),
  application('app.pressure_trend.slope', 'Fall of the daily low pressure', PRESSURE_TREND.slope, 'bar/day', 'STATISTICAL_DEVIATION'),
  application('app.pressure_trend.fall', 'Total fitted fall needed', PRESSURE_TREND.minFall, 'bar', 'STATISTICAL_DEVIATION'),
  application('app.pressure_trend.horizon', 'Minimum would be reached within this long', PRESSURE_TREND.horizonDays, 'days', 'STATISTICAL_DEVIATION'),
  application('app.pressure_trend.water', 'Return water at most this far from the last day, to compare the pressures', PRESSURE_TREND.sameWater, 'K', 'STATISTICAL_DEVIATION'),
  application('app.flow_trend.drop', 'Flow under that of earlier days at the same pump speed step by this much', percent(FLOW_TREND.drop), '%', 'STATISTICAL_DEVIATION'),
  application('app.cop_trend.drop', 'COP under its own baseline at comparable outdoor temperature by this much', percent(COP_TREND.drop), '%', 'STATISTICAL_DEVIATION'),
];

export const REFERENCES: readonly Reference[] = [...MANUFACTURER_REFERENCES, ...HYDRAULIC_REFERENCES, ...APPLICATION_REFERENCES];

const BY_ID: ReadonlyMap<string, Reference> = new Map(REFERENCES.map((item) => [item.id, item]));

export function referenceById(id: string): Reference | null {
  return BY_ID.get(id) ?? null;
}
