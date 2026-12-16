import type HeatingZoneDevice from '../../drivers/heating-zone/device.js';
import {
  ROOM_ZONE_LIMITS, targetZones, WATER_ZONE_LIMITS, zoneLimits, zoneOf,
} from '../../lib/targetZones.js';
import {
  widgetDevice, widgetTarget, type WidgetHomey, type WidgetRequest,
} from '../../lib/widgetApi.js';

/** The heating zone the widget shows, by its Homey id. */
function device(homey: WidgetHomey, id: unknown): HeatingZoneDevice {
  return widgetDevice<HeatingZoneDevice>(homey, 'heating-zone', id, 'widget.no_zone');
}

export default {
  /** The circuit, with the coloured ranges of the slider for the widget's limits. */
  async getState({ homey, query }: WidgetRequest) {
    const state = device(homey, query.device).widgetState();
    const defaults = state.water ? WATER_ZONE_LIMITS : ROOM_ZONE_LIMITS;
    const zones = targetZones(state.min, state.max, zoneLimits(query, defaults));
    return { ...state, zones, zone: zoneOf(state.target, zones) };
  },

  async setTarget({ homey, body }: WidgetRequest) {
    await device(homey, body.device).setTargetFromWidget(widgetTarget(homey, body.value));
  },

  async setPower({ homey, body }: WidgetRequest) {
    await device(homey, body.device).setPowerFromWidget(body.on === true);
  },

  async setPreset({ homey, body }: WidgetRequest) {
    if (body.preset !== 'comfort' && body.preset !== 'eco') throw new Error(homey.__('errors.preset_not_supported'));
    await device(homey, body.device).setPreset(body.preset);
  },
};
