import type { Driver } from 'homey';
import type DhwDevice from '../../drivers/dhw/device.js';
import {
  DHW_ZONE_LIMITS, targetZones, zoneLimits, zoneOf,
} from '../../lib/targetZones.js';

type Homey = Driver['homey'];
type Request = {
  homey: Homey;
  query: Record<string, string>;
  body: Record<string, unknown>;
};

/** The hot water device the widget shows, by its Homey id. */
function device(homey: Homey, id: unknown): DhwDevice {
  if (typeof id !== 'string' || id === '') throw new Error(homey.__('widget.no_device'));
  try {
    return homey.drivers.getDriver('dhw').getDeviceById(id) as DhwDevice;
  } catch {
    throw new Error(homey.__('widget.no_device'));
  }
}

export default {
  /** The tank, with the coloured ranges of the slider for the widget's limits. */
  async getState({ homey, query }: Request) {
    const state = device(homey, query.device).widgetState();
    const zones = targetZones(state.min, state.max, zoneLimits(query, DHW_ZONE_LIMITS));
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

  async setBoost({ homey, body }: Request) {
    await device(homey, body.device).setBoostFromWidget(body.on === true);
  },
};
