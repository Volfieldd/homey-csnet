import type { Driver } from 'homey';
import type HeatingZoneDevice from '../../drivers/heating-zone/device.js';
import {
  ROOM_ZONE_LIMITS, targetZones, WATER_ZONE_LIMITS, zoneLimits, zoneOf,
} from '../../lib/targetZones.js';

type Homey = Driver['homey'];
type Request = {
  homey: Homey;
  query: Record<string, string>;
  body: Record<string, unknown>;
};

/** The heating zone the widget shows, by its Homey id. */
function device(homey: Homey, id: unknown): HeatingZoneDevice {
  if (typeof id !== 'string' || id === '') throw new Error(homey.__('widget.no_zone'));
  try {
    return homey.drivers.getDriver('heating-zone').getDeviceById(id) as HeatingZoneDevice;
  } catch {
    throw new Error(homey.__('widget.no_zone'));
  }
}

export default {
  /** The circuit, with the coloured ranges of the slider for the widget's limits. */
  async getState({ homey, query }: Request) {
    const state = device(homey, query.device).widgetState();
    const defaults = state.water ? WATER_ZONE_LIMITS : ROOM_ZONE_LIMITS;
    const zones = targetZones(state.min, state.max, zoneLimits(query, defaults));
    return { ...state, zones, zone: zoneOf(state.target, zones) };
  },

  async setTarget({ homey, body }: Request) {
    const value = Number(body.value);
    if (!Number.isFinite(value)) throw new Error(homey.__('widget.bad_value'));
    await device(homey, body.device).setTargetFromWidget(value);
  },

  async setPower({ homey, body }: Request) {
    await device(homey, body.device).setPowerFromWidget(body.on === true);
  },

  async setPreset({ homey, body }: Request) {
    if (body.preset !== 'comfort' && body.preset !== 'eco') throw new Error(homey.__('errors.preset_not_supported'));
    await device(homey, body.device).setPreset(body.preset);
  },
};
