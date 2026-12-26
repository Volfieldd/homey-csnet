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
  outdoor_average: 'measure_temperature.outdoor_average',
  exchanger_out: 'measure_temperature.exchanger_out',
  discharge: 'measure_temperature.discharge',
  evaporator: 'measure_temperature.evaporator',
  gas: 'measure_temperature.gas',
  liquid: 'measure_temperature.liquid',
  compressor_current: 'csnet_compressor_current',
  discharge_pressure: 'csnet_discharge_pressure',
  suction_pressure: 'csnet_suction_pressure',
  heat_power: 'csnet_heat_power',
  electric_power: 'csnet_electric_power',
  starts_per_hour: 'csnet_starts_per_hour',
  run_duration: 'csnet_run_duration',
};

type Title = Readonly<Record<'en' | 'fr' | 'nl' | 'de', string>>;

/**
 * Capabilities added once the unit reports them (not every Yutaki has every probe), with
 * the title of the sub-capabilities: setCapabilityOptions gives it after addCapability.
 */
export const OPTIONAL_CAPABILITIES: Readonly<Record<string, Title | null>> = {
  'measure_temperature.outdoor_average': {
    en: 'Outdoor temperature (average)', fr: 'Température extérieure (moyenne)', nl: 'Buitentemperatuur (gemiddeld)', de: 'Außentemperatur (Mittel)',
  },
  'measure_temperature.exchanger_out': {
    en: 'Heat pump outlet water', fr: 'Eau en sortie de pompe à chaleur', nl: 'Water uit de warmtepomp', de: 'Wasser am Wärmepumpenaustritt',
  },
  'measure_temperature.discharge': {
    en: 'Compressor discharge', fr: 'Refoulement du compresseur', nl: 'Persgas compressor', de: 'Heißgas Verdichter',
  },
  'measure_temperature.evaporator': {
    en: 'Evaporator (outdoor coil)', fr: 'Évaporateur (batterie extérieure)', nl: 'Verdamper (buitenunit)', de: 'Verdampfer (Außengerät)',
  },
  'measure_temperature.gas': {
    en: 'Refrigerant gas pipe', fr: 'Fluide, ligne gaz', nl: 'Koudemiddel gasleiding', de: 'Kältemittel Gasleitung',
  },
  'measure_temperature.liquid': {
    en: 'Refrigerant liquid pipe', fr: 'Fluide, ligne liquide', nl: 'Koudemiddel vloeistofleiding', de: 'Kältemittel Flüssigkeitsleitung',
  },
  csnet_compressor_current: null,
  csnet_discharge_pressure: null,
  csnet_suction_pressure: null,
  csnet_heat_power: null,
  csnet_electric_power: null,
  csnet_heating_curve: null,
  'csnet_heating_curve.c2': {
    en: 'Heating curve (circuit 2)', fr: "Loi d'eau (circuit 2)", nl: 'Stooklijn (circuit 2)', de: 'Heizkurve (Kreis 2)',
  },
  csnet_starts_per_hour: null,
  csnet_run_duration: null,
  csnet_mixing_valve: null,
  csnet_backup_heater: null,
  csnet_dhw_heater: null,
};

/**
 * Readings whose capability holds °C (Homey shows them in its own unit): the Flow cards
 * give and compare them in the temperature unit the user chose. Pressure and flow are
 * already in the chosen units in their capabilities.
 */
export const TEMPERATURE_READINGS: ReadonlySet<string> = new Set([
  'outdoor', 'water_out', 'water_in', 'water_target', 'outdoor_average', 'exchanger_out', 'discharge', 'evaporator', 'gas', 'liquid',
]);
