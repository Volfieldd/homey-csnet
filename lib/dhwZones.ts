/**
 * The coloured ranges of the hot water widget's slider.
 *
 * Below `eco` the water is lukewarm and cheap to heat; up to `comfort` is the usual
 * comfort range; up to `hot` the heat pump works harder; above, the water scalds and
 * the backup heater usually takes over. The user can move the limits in the widget's
 * settings.
 */

export type DhwZoneId = 'eco' | 'comfort' | 'hot' | 'very_hot';

export interface DhwZone {
  id: DhwZoneId;
  /** °C, included */
  from: number;
  /** °C, the start of the next range */
  to: number;
}

export interface DhwZoneLimits {
  eco: number;
  comfort: number;
  hot: number;
}

export const DHW_ZONE_LIMITS: Readonly<DhwZoneLimits> = { eco: 45, comfort: 55, hot: 60 };

const IDS: readonly DhwZoneId[] = ['eco', 'comfort', 'hot', 'very_hot'];

/** Read a limit from the widget's settings, or the default. */
function limit(value: unknown, fallback: number): number {
  const parsed = typeof value === 'string' && value.trim() !== '' ? Number(value) : value;
  return typeof parsed === 'number' && Number.isFinite(parsed) ? parsed : fallback;
}

/** The limits from the widget's settings; missing or invalid ones take the default. */
export function dhwZoneLimits(settings: Partial<Record<keyof DhwZoneLimits, unknown>> = {}): DhwZoneLimits {
  return {
    eco: limit(settings.eco, DHW_ZONE_LIMITS.eco),
    comfort: limit(settings.comfort, DHW_ZONE_LIMITS.comfort),
    hot: limit(settings.hot, DHW_ZONE_LIMITS.hot),
  };
}

/**
 * The ranges between min and max, in order. Limits out of order are pushed up so the
 * ranges never overlap; a range with no room left is dropped.
 */
export function dhwZones(min: number, max: number, limits: DhwZoneLimits = DHW_ZONE_LIMITS): DhwZone[] {
  if (!(max > min)) return [];
  const edges = [min];
  for (const value of [limits.eco, limits.comfort, limits.hot]) {
    edges.push(Math.min(max, Math.max(value, edges[edges.length - 1])));
  }
  edges.push(max);
  return IDS
    .map((id, index) => ({ id, from: edges[index], to: edges[index + 1] }))
    .filter((zone) => zone.to > zone.from);
}

/** The range a temperature falls in (a limit belongs to the range it starts). */
export function dhwZoneOf(value: number | null, zones: readonly DhwZone[]): DhwZoneId | null {
  if (value === null || zones.length === 0) return null;
  let found = zones[0];
  for (const zone of zones) if (value >= zone.from) found = zone;
  return found.id;
}
