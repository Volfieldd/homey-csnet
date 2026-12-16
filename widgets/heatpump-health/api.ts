import type HeatPumpDevice from '../../drivers/heatpump/device.js';
import { widgetDevice, type WidgetRequest } from '../../lib/widgetApi.js';

export default {
  /** The heat pump's health: the monitoring's problems and the unit's own alarm. */
  async getState({ homey, query }: WidgetRequest) {
    return widgetDevice<HeatPumpDevice>(homey, 'heatpump', query.device, 'widget.no_heatpump').widgetState();
  },
};
