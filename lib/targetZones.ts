/**
 * The coloured ranges of the widgets' target sliders: eco (blue), comfort (green),
 * hot (orange) and very hot (red), split by three limits the user can move in the
 * widget's settings.
 */

export type ZoneId = 'eco' | 'comfort' | 'hot' | 'very_hot';

export interface Zone {
  id: ZoneId;
  /** °C, included */
  from: number;
  /** °C, the start of the next range */
  to: number;
}

export interface ZoneLimits {
  eco: number;
  comfort: number;
  hot: number;
}

/**
 * Hot water: lukewarm and cheap below 45 °C, showers and dishes up to 55 °C, the heat
 * pump works harder up to 60 °C; above, the water scalds and the backup heater usually
 * takes over.
 */
export const DHW_ZONE_LIMITS: Readonly<ZoneLimits> = { eco: 45, comfort: 55, hot: 60 };

/** Room temperature: 19 °C is the usual advice; each degree above costs about 7 %. */
export const ROOM_ZONE_LIMITS: Readonly<ZoneLimits> = { eco: 19, comfort: 21, hot: 23 };

/**
 * Water temperature of a circuit controlled on the water: the lower, the more efficient
 * the heat pump (underfloor heating around 35 °C, radiators up to 45-55 °C).
 */
export const WATER_ZONE_LIMITS: Readonly<ZoneLimits> = { eco: 35, comfort: 45, hot: 55 };

const IDS: readonly ZoneId[] = ['eco', 'comfort', 'hot', 'very_hot'];

/** Read a limit from the widget's settings, or the default. */
function limit(value: unknown, fallback: number): number {
  const parsed = typeof value === 'string' && value.trim() !== '' ? Number(value) : value;
  return typeof parsed === 'number' && Number.isFinite(parsed) ? parsed : fallback;
}

/** The limits from the widget's settings; missing or invalid ones take the default. */
export function zoneLimits(
  settings: Partial<Record<keyof ZoneLimits, unknown>> = {},
  defaults: Readonly<ZoneLimits> = DHW_ZONE_LIMITS,
): ZoneLimits {
  return {
    eco: limit(settings.eco, defaults.eco),
    comfort: limit(settings.comfort, defaults.comfort),
    hot: limit(settings.hot, defaults.hot),
  };
}

/**
 * The ranges between min and max, in order. Limits out of order are pushed up so the
 * ranges never overlap; a range with no room left is dropped.
 */
export function targetZones(min: number, max: number, limits: ZoneLimits = DHW_ZONE_LIMITS): Zone[] {
  if (!(max > min)) return [];
  const edges = [min];
  let previous = min;
  for (const value of [limits.eco, limits.comfort, limits.hot]) {
    previous = Math.min(max, Math.max(value, previous));
    edges.push(previous);
  }
  edges.push(max);
  const zones: Zone[] = [];
  IDS.forEach((id, index) => {
    const from = edges[index];
    const to = edges[index + 1];
    if (from !== undefined && to !== undefined && to > from) zones.push({ id, from, to });
  });
  return zones;
}

/** The range a temperature falls in (a limit belongs to the range it starts). */
export function zoneOf(value: number | null, zones: readonly Zone[]): ZoneId | null {
  if (value === null || zones.length === 0) return null;
  let [found] = zones;
  for (const zone of zones) if (value >= zone.from) found = zone;
  return found?.id ?? null;
}
