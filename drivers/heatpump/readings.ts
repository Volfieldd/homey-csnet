/**
 * The readings of the heat pump offered in its "a reading changed" and "a reading is
 * above" Flow cards: Homey makes no cards for sub-capabilities and custom capabilities.
 * The ids are those of the cards' dropdown (driver.flow.compose.json).
 */
export const HEATPUMP_READINGS: Readonly<Record<string, string>> = {
  outdoor: 'measure_temperature.outdoor',
  water_out: 'measure_temperature.water_out',
  water_in: 'measure_temperature.water_in',
  water_target: 'measure_temperature.water_target',
  water_flow: 'measure_water',
  water_pressure: 'csnet_water_pressure',
  pump_speed: 'csnet_pump_speed',
  compressor_frequency: 'csnet_compressor_frequency',
  electricity_today: 'csnet_electricity_today',
  heat_today: 'csnet_heat_today',
  cop_month: 'csnet_cop_month',
  cop_year: 'csnet_cop_year',
};

/**
 * Readings whose capability holds °C (Homey shows them in its own unit): the Flow cards
 * give and compare them in the temperature unit the user chose. Pressure and flow are
 * already in the chosen units in their capabilities.
 */
export const TEMPERATURE_READINGS: ReadonlySet<string> = new Set(['outdoor', 'water_out', 'water_in', 'water_target']);
