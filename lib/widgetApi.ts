import type { Device, Driver } from 'homey';

export type WidgetHomey = Driver['homey'];

/** What Homey passes to a widget API handler. */
export interface WidgetRequest {
  homey: WidgetHomey;
  query: Record<string, string>;
  body: Record<string, unknown>;
}

/**
 * The device a widget shows, by its Homey id, among one driver's devices. An unknown
 * id (a device deleted since the widget was set up) gives the error `missingKey`.
 */
export function widgetDevice<T extends Device>(homey: WidgetHomey, driverId: string, id: unknown, missingKey: string): T {
  if (typeof id !== 'string' || id === '') throw new Error(homey.__(missingKey));
  try {
    return homey.drivers.getDriver(driverId).getDeviceById(id) as T;
  } catch {
    throw new Error(homey.__(missingKey));
  }
}

/** A target temperature sent by a widget, or an error for the user. */
export function widgetTarget(homey: WidgetHomey, value: unknown): number {
  const target = Number(value);
  if (!Number.isFinite(target)) throw new Error(homey.__('widget.bad_value'));
  return target;
}
