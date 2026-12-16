/*
 * Units the app shows its values in. CSNet and the app work in °C, bar and L/min;
 * the user picks what to show, each quantity on its own, or follows the Homey.
 *
 * Homey converts °C itself on its own temperature capabilities (the tiles); everything
 * else the app writes (widgets, health texts, its own capabilities, Flow cards) goes
 * through here.
 */

export const TEMPERATURE_UNITS = ['celsius', 'fahrenheit'] as const;
export const PRESSURE_UNITS = ['bar', 'psi', 'kpa'] as const;
export const FLOW_UNITS = ['lpm', 'gpm', 'm3h'] as const;

export type TemperatureUnit = typeof TEMPERATURE_UNITS[number];
export type PressureUnit = typeof PRESSURE_UNITS[number];
export type FlowUnit = typeof FLOW_UNITS[number];
export type Quantity = 'temperature' | 'temperature_delta' | 'pressure' | 'flow';

export interface Units {
  temperature: TemperatureUnit;
  pressure: PressureUnit;
  flow: FlowUnit;
}

/** The app settings holding the user's choice; 'auto' or missing: follow the Homey. */
export const UNIT_SETTINGS = {
  temperature: 'unit_temperature',
  pressure: 'unit_pressure',
  flow: 'unit_flow',
} as const;

export const METRIC_UNITS: Units = { temperature: 'celsius', pressure: 'bar', flow: 'lpm' };
export const IMPERIAL_UNITS: Units = { temperature: 'fahrenheit', pressure: 'psi', flow: 'gpm' };

export const PSI_PER_BAR = 14.503_773_8;
export const KPA_PER_BAR = 100;
/** US gallons per litre. */
export const GALLONS_PER_LITRE = 0.264_172_05;
/** m³/h for 1 L/min. */
export const M3H_PER_LPM = 0.06;

export const SYMBOLS: Readonly<Record<TemperatureUnit | PressureUnit | FlowUnit, string>> = {
  celsius: '°C',
  fahrenheit: '°F',
  bar: 'bar',
  psi: 'psi',
  kpa: 'kPa',
  lpm: 'L/min',
  gpm: 'gal/min',
  m3h: 'm³/h',
};

/** Decimals worth showing in each unit. */
export const DECIMALS: Readonly<Record<TemperatureUnit | PressureUnit | FlowUnit, number>> = {
  celsius: 1,
  fahrenheit: 1,
  bar: 2,
  psi: 1,
  kpa: 0,
  lpm: 1,
  gpm: 2,
  m3h: 2,
};

function pick<T extends string>(choice: unknown, allowed: readonly T[], fallback: T): T {
  return typeof choice === 'string' && (allowed as readonly string[]).includes(choice) ? choice as T : fallback;
}

/** The units to show: the user's choice for each quantity, the Homey's system for the rest. */
export function resolveUnits(
  choice: Partial<Record<keyof Units, unknown>>,
  system: unknown,
): Units {
  const base = system === 'imperial' ? IMPERIAL_UNITS : METRIC_UNITS;
  return {
    temperature: pick(choice.temperature, TEMPERATURE_UNITS, base.temperature),
    pressure: pick(choice.pressure, PRESSURE_UNITS, base.pressure),
    flow: pick(choice.flow, FLOW_UNITS, base.flow),
  };
}

const round = (value: number, decimals: number): number => {
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
};

/** The unit a quantity is shown in. */
export function unitOf(quantity: Quantity, units: Units): TemperatureUnit | PressureUnit | FlowUnit {
  switch (quantity) {
    case 'temperature':
    case 'temperature_delta':
      return units.temperature;
    case 'pressure':
      return units.pressure;
    default:
      return units.flow;
  }
}

/** A value of the app (°C, a °C difference, bar or L/min) in the unit shown, rounded. */
export function toDisplay(value: number, quantity: Quantity, units: Units): number {
  let converted = value;
  switch (quantity) {
    case 'temperature':
      if (units.temperature === 'fahrenheit') converted = value * 1.8 + 32;
      break;
    case 'temperature_delta':
      if (units.temperature === 'fahrenheit') converted = value * 1.8;
      break;
    case 'pressure':
      if (units.pressure === 'psi') converted = value * PSI_PER_BAR;
      else if (units.pressure === 'kpa') converted = value * KPA_PER_BAR;
      break;
    default:
      if (units.flow === 'gpm') converted = value * GALLONS_PER_LITRE;
      else if (units.flow === 'm3h') converted = value * M3H_PER_LPM;
  }
  return round(converted, DECIMALS[unitOf(quantity, units)]);
}

/** A value in the unit shown back to the app's unit (°C, bar, L/min), not rounded. */
export function fromDisplay(value: number, quantity: Quantity, units: Units): number {
  switch (quantity) {
    case 'temperature':
      return units.temperature === 'fahrenheit' ? (value - 32) / 1.8 : value;
    case 'temperature_delta':
      return units.temperature === 'fahrenheit' ? value / 1.8 : value;
    case 'pressure':
      if (units.pressure === 'psi') return value / PSI_PER_BAR;
      return units.pressure === 'kpa' ? value / KPA_PER_BAR : value;
    default:
      if (units.flow === 'gpm') return value / GALLONS_PER_LITRE;
      return units.flow === 'm3h' ? value / M3H_PER_LPM : value;
  }
}

/** The symbol of the unit a quantity is shown in. */
export function symbolOf(quantity: Quantity, units: Units): string {
  return SYMBOLS[unitOf(quantity, units)];
}

/** A value with its unit, as the texts show it: "1.5 bar", "34.8 °F" ('.' or ',' as decimal mark). */
export function formatValue(value: number, quantity: Quantity, units: Units, decimal = '.'): string {
  const number = String(toDisplay(value, quantity, units)).replace('.', decimal);
  return `${number}\u00a0${symbolOf(quantity, units)}`;
}
