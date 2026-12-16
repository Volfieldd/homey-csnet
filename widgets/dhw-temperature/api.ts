import type DhwDevice from '../../drivers/dhw/device.js';
import {
  DHW_ZONE_LIMITS, targetZones, zoneLimits, zoneOf,
} from '../../lib/targetZones.js';
import {
  widgetDevice, widgetTarget, type WidgetHomey, type WidgetRequest,
} from '../../lib/widgetApi.js';

/** The hot water device the widget shows, by its Homey id. */
function device(homey: WidgetHomey, id: unknown): DhwDevice {
  return widgetDevice<DhwDevice>(homey, 'dhw', id, 'widget.no_device');
}

export default {
  /** The tank, with the coloured ranges of the slider for the widget's limits. */
  async getState({ homey, query }: WidgetRequest) {
    const state = device(homey, query.device).widgetState();
    const zones = targetZones(state.min, state.max, zoneLimits(query, DHW_ZONE_LIMITS));
    return { ...state, zones, zone: zoneOf(state.target, zones) };
  },

  async setTarget({ homey, body }: WidgetRequest) {
    await device(homey, body.device).setTargetFromWidget(widgetTarget(homey, body.value));
  },

  async setPower({ homey, body }: WidgetRequest) {
    await device(homey, body.device).setPowerFromWidget(body.on === true);
  },

  async setBoost({ homey, body }: WidgetRequest) {
    await device(homey, body.device).setBoostFromWidget(body.on === true);
  },
};
