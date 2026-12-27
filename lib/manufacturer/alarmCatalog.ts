/*
 * What the documents say of each alarm code of the R410A Yutaki S and S Combi, in our own
 * words: meaning, when it is raised, what it does, what to look at, and where that comes
 * from. A code is only ever looked up: none is worked out from readings. Nothing here
 * resets or changes anything on the unit. The S80, M and R32-only codes are left out.
 */

/* eslint-disable max-len -- one line per language, kept side by side */

import { decodeCode } from '../alarm.js';
import { PROFILES, S_COMBI_SERIES } from './profiles.js';
import type { Confidence } from './types.js';

export const ALARM_LANGUAGES = ['en', 'fr', 'nl', 'de'] as const;
export type AlarmLanguage = typeof ALARM_LANGUAGES[number];

/** The part of the installation an alarm comes from. */
export type AlarmOrigin = 'indoor' | 'outdoor' | 'controller' | 'communication' | 'system';

/**
 * What the documents say the unit does: 'critical' everything stops; 'major' stops with
 * the water pump left running or one circuit cut; 'minor' control goes on in a fallback;
 * 'unspecified' the consequence is not documented.
 */
export type AlarmSeverity = 'critical' | 'major' | 'minor' | 'unspecified';

export interface AlarmSource {
  document: string;
  revision: string;
  /** Printed page. */
  page: string;
}

export interface AlarmText {
  meaning: string;
  /** null: not documented. */
  trigger: string | null;
  consequence: string | null;
  checks: string;
}

export interface AlarmEntry {
  /** The numeric code, decoded (5B is 91, 5C is 92, EE is 238). */
  code: number;
  /** As the unit shows it. */
  display: string;
  origin: AlarmOrigin;
  severity: AlarmSeverity;
  /** 'medium' when a figure was only read through a summary of the Service Manual. */
  confidence: Confidence;
  sources: readonly AlarmSource[];
  profileIds: readonly string[];
  texts: Readonly<Record<AlarmLanguage, AlarmText>>;
}

const iom = (page: string): AlarmSource => ({ document: 'PMML0575', revision: 'rev.1 09/2021', page });
const iom2 = (page: string): AlarmSource => ({ document: 'PMML0575', revision: 'rev.2 03/2022', page });
const sm = (page: string): AlarmSource => ({ document: 'SMGB0146', revision: 'rev.0 12/2022', page });

const ALL_PROFILES = PROFILES.filter((item) => !item.generic).map((item) => item.id);
const COMBI_PROFILES = PROFILES.filter((item) => item.series === S_COMBI_SERIES).map((item) => item.id);

/** meaning, trigger, consequence, checks */
type Words = readonly [string, string | null, string | null, string];
type AllWords = Readonly<Record<AlarmLanguage, Words>>;

function entry(
  code: number,
  origin: AlarmOrigin,
  severity: AlarmSeverity,
  sources: readonly AlarmSource[],
  words: AllWords,
  extra: Partial<Pick<AlarmEntry, 'display' | 'profileIds' | 'confidence'>> = {},
): AlarmEntry {
  const texts = Object.fromEntries(ALARM_LANGUAGES.map((language) => {
    const [meaning, trigger, consequence, checks] = words[language];
    return [language, {
      meaning, trigger, consequence, checks,
    }];
  })) as Record<AlarmLanguage, AlarmText>;
  return {
    code,
    display: String(code),
    origin,
    severity,
    sources,
    profileIds: ALL_PROFILES,
    confidence: sources.some((source) => source.document === 'SMGB0146') ? 'medium' : 'high',
    texts,
    ...extra,
  };
}

// Phrases several codes share
const STOP_ALL: Readonly<Record<AlarmLanguage, string>> = {
  en: 'Indoor and outdoor units stop.',
  fr: 'Les unités intérieure et extérieure s’arrêtent.',
  nl: 'Binnen- en buitenunit stoppen.',
  de: 'Innen- und Außengerät stoppen.',
};
const STOP_BUT_PUMP: Readonly<Record<AlarmLanguage, string>> = {
  en: 'Everything stops except the water pump.',
  fr: 'Tout s’arrête sauf le circulateur.',
  nl: 'Alles stopt behalve de waterpomp.',
  de: 'Alles stoppt außer der Wasserpumpe.',
};

/** Names of a sensor in each language. */
type Names = Readonly<Record<AlarmLanguage, string>>;

/** A temperature sensor read as open or short-circuited. */
function thermistor(code: number, names: Names, origin: AlarmOrigin = 'indoor', sources = [iom('154')], extra: Parameters<typeof entry>[5] = {}): AlarmEntry {
  return entry(code, origin, 'unspecified', sources, {
    en: [`Fault of the ${names.en} temperature sensor`, 'Sensor circuit open or short-circuited.', null, 'A technician checks the connector, the wiring and the sensor.'],
    fr: [`Défaut de la sonde de température ${names.fr}`, 'Circuit de la sonde ouvert ou en court-circuit.', null, 'Faire contrôler le connecteur, le câblage et la sonde par un technicien.'],
    nl: [`Storing van de temperatuursensor ${names.nl}`, 'Sensorcircuit onderbroken of kortgesloten.', null, 'Laat een technicus de stekker, de bedrading en de sensor controleren.'],
    de: [`Störung des Temperaturfühlers ${names.de}`, 'Fühlerkreis unterbrochen oder kurzgeschlossen.', null, 'Stecker, Verkabelung und Fühler von einem Techniker prüfen lassen.'],
  }, extra);
}

const WIRING: AllWords['en'] = [
  'Indoor and outdoor units do not communicate', 'The outdoor unit is not detected.', null,
  'Have a technician check the outdoor unit supply, the fuse, the wiring between the units and the connectors.',
];

const ENTRIES: readonly AlarmEntry[] = [
  // outdoor unit and refrigerant circuit
  entry(2, 'outdoor', 'critical', [iom('157')], {
    en: ['High pressure protection of the outdoor unit', 'The high pressure switch opens.', 'The compressor is stopped by the protection.', 'Check that air flows freely, the outdoor coil is clean, the fan turns and water circulates. Have a refrigeration technician check the charge and circuit.'],
    fr: ['Protection haute pression du groupe extérieur', 'Le pressostat haute pression s’ouvre.', 'La protection arrête le compresseur.', 'Passage d’air libre et échangeur extérieur propre, ventilateur, débit d’eau ; charge et circuit frigorifique par un frigoriste.'],
    nl: ['Hogedrukbeveiliging van de buitenunit', 'De hogedrukschakelaar opent.', 'De beveiliging stopt de compressor.', 'Vrije luchtstroom en schone buitenwarmtewisselaar, ventilator, waterdebiet; vulling en koelcircuit door een koeltechnicus.'],
    de: ['Hochdruckschutz des Außengeräts', 'Der Hochdruckschalter öffnet.', 'Der Schutz stoppt den Verdichter.', 'Freier Luftweg und sauberer Außenwärmetauscher, Ventilator, Wasserdurchfluss; Füllung und Kältekreis durch einen Kältetechniker.'],
  }),
  entry(3, 'communication', 'unspecified', [iom('154'), iom('157')], {
    en: WIRING,
    fr: ['Pas de communication entre les unités intérieure et extérieure', 'Le groupe extérieur n’est pas détecté.', null, 'Alimentation du groupe extérieur, fusible, liaison entre unités et connecteurs (par un technicien).'],
    nl: ['Geen communicatie tussen binnen- en buitenunit', 'De buitenunit wordt niet gevonden.', null, 'Voeding van de buitenunit, zekering, bedrading tussen de units en stekkers (door een technicus).'],
    de: ['Keine Kommunikation zwischen Innen- und Außengerät', 'Das Außengerät wird nicht erkannt.', null, 'Versorgung des Außengeräts, Sicherung, Verbindungsleitung und Stecker (durch einen Techniker).'],
  }),
  entry(4, 'outdoor', 'unspecified', [iom('157')], {
    en: ['Communication fault inside the outdoor unit (inverter board)', 'The outdoor boards no longer exchange.', null, 'Have a technician check the connectors, wiring and fuse of the outdoor boards.'],
    fr: ['Défaut de communication dans le groupe extérieur (carte inverter)', 'Les cartes du groupe extérieur n’échangent plus.', null, 'Connecteurs, câblage et fusible des cartes extérieures (par un technicien).'],
    nl: ['Communicatiefout in de buitenunit (inverterprint)', 'De printen van de buitenunit wisselen niets meer uit.', null, 'Stekkers, bedrading en zekering van de printen (door een technicus).'],
    de: ['Kommunikationsfehler im Außengerät (Inverterplatine)', 'Die Platinen des Außengeräts tauschen keine Daten mehr aus.', null, 'Stecker, Verkabelung und Sicherung der Platinen (durch einen Techniker).'],
  }),
  entry(5, 'outdoor', 'unspecified', [iom('157')], {
    en: ['Power supply phase fault', 'A phase is reversed or missing, or the supply waveform is abnormal.', null, 'Have an electrician check the power supply and the phase order.'],
    fr: ['Défaut de phase de l’alimentation', 'Phase inversée ou absente, ou onde d’alimentation anormale.', null, 'Alimentation et ordre des phases, par un électricien.'],
    nl: ['Fasefout van de voeding', 'Een fase is verwisseld of ontbreekt, of de voedingsspanning is abnormaal.', null, 'Voeding en fasevolgorde, door een elektricien.'],
    de: ['Phasenfehler der Stromversorgung', 'Eine Phase ist vertauscht oder fehlt, oder die Netzform ist gestört.', null, 'Stromversorgung und Phasenfolge durch einen Elektriker.'],
  }),
  entry(6, 'outdoor', 'unspecified', [iom('157')], {
    en: ['Inverter voltage too low or too high', 'Supply voltage outside what the inverter accepts.', null, 'Have an electrician check the supply voltage and cable.'],
    fr: ['Tension de l’inverter trop basse ou trop haute', 'Tension d’alimentation hors de ce que l’inverter accepte.', null, 'Tension et câble d’alimentation, par un électricien.'],
    nl: ['Inverterspanning te laag of te hoog', 'Voedingsspanning buiten wat de inverter aankan.', null, 'Voedingsspanning en voedingskabel, door een elektricien.'],
    de: ['Inverterspannung zu niedrig oder zu hoch', 'Versorgungsspannung außerhalb des zulässigen Bereichs.', null, 'Spannung und Zuleitung durch einen Elektriker.'],
  }),
  entry(7, 'outdoor', 'unspecified', [iom('157')], {
    en: ['Discharge gas superheat too low', 'Superheat at the compressor outlet stays too low.', null, 'Have a refrigeration technician check the charge, sensors, wiring and expansion valve.'],
    fr: ['Surchauffe au refoulement trop faible', 'La surchauffe en sortie de compresseur reste trop basse.', null, 'Charge, sondes, câblage et détendeur, par un frigoriste.'],
    nl: ['Persgasoververhitting te laag', 'De oververhitting na de compressor blijft te laag.', null, 'Koudemiddelvulling, sensoren, bedrading en expansieventiel, door een koeltechnicus.'],
    de: ['Druckgasüberhitzung zu niedrig', 'Die Überhitzung am Verdichteraustritt bleibt zu niedrig.', null, 'Füllmenge, Fühler, Verkabelung und Expansionsventil durch einen Kältetechniker.'],
  }),
  entry(8, 'outdoor', 'unspecified', [iom('157')], {
    en: ['Discharge gas temperature too high', 'Temperature at the top of the compressor too high.', null, 'Have a refrigeration technician look for a lack of refrigerant, a leak or a closed or clogged expansion valve.'],
    fr: ['Température de refoulement trop élevée', 'Température trop haute en tête de compresseur.', null, 'Manque de fluide ou fuite, détendeur fermé ou bouché : frigoriste.'],
    nl: ['Persgastemperatuur te hoog', 'Temperatuur bovenaan de compressor te hoog.', null, 'Te weinig koudemiddel of lek, expansieventiel dicht of verstopt: koeltechnicus.'],
    de: ['Druckgastemperatur zu hoch', 'Temperatur am Verdichterkopf zu hoch.', null, 'Kältemittelmangel oder Leck, Expansionsventil geschlossen oder verstopft: Kältetechniker.'],
  }),
  // indoor temperature sensors
  entry(10, 'indoor', 'critical', [iom('154'), sm('677')], {
    en: ['Fault of the second hot water tank sensor', 'Reading outside the plausible range, hot water enabled.', STOP_ALL.en, 'Have a technician check the connector, the wiring and the sensor.'],
    fr: ['Défaut de la seconde sonde du ballon d’eau chaude', 'Mesure hors de la plage plausible, eau chaude activée.', STOP_ALL.fr, 'Connecteur, câblage et sonde, par un technicien.'],
    nl: ['Storing van de tweede boilersensor', 'Meting buiten het aannemelijke bereik, tapwater ingeschakeld.', STOP_ALL.nl, 'Stekker, bedrading en sensor, door een technicus.'],
    de: ['Störung des zweiten Speicherfühlers', 'Messwert außerhalb des plausiblen Bereichs, Warmwasser aktiv.', STOP_ALL.de, 'Stecker, Verkabelung und Fühler durch einen Techniker.'],
  }, { profileIds: COMBI_PROFILES }),
  thermistor(11, {
    en: 'of the return water', fr: 'd’eau en entrée', nl: 'van het retourwater', de: 'am Wassereintritt',
  }),
  thermistor(12, {
    en: 'of the outlet water', fr: 'd’eau en sortie', nl: 'van het aanvoerwater', de: 'am Wasseraustritt',
  }),
  thermistor(13, {
    en: 'of the indoor liquid pipe', fr: 'de la ligne liquide intérieure', nl: 'van de vloeistofleiding binnen', de: 'der Flüssigkeitsleitung innen',
  }),
  thermistor(14, {
    en: 'of the indoor gas pipe', fr: 'de la ligne gaz intérieure', nl: 'van de gasleiding binnen', de: 'der Gasleitung innen',
  }),
  thermistor(15, {
    en: 'of circuit 2 water (if fitted)', fr: 'd’eau du circuit 2 (si présent)', nl: 'van circuit 2 (indien aanwezig)', de: 'des Heizkreises 2 (falls vorhanden)',
  }),
  thermistor(16, {
    en: 'of the hot water tank (if fitted)', fr: 'du ballon d’eau chaude (si présent)', nl: 'van de boiler (indien aanwezig)', de: 'des Warmwasserspeichers (falls vorhanden)',
  }),
  thermistor(17, {
    en: 'auxiliary 2 (if fitted)', fr: 'auxiliaire 2 (si présente)', nl: 'hulpsensor 2 (indien aanwezig)', de: 'Zusatzfühler 2 (falls vorhanden)',
  }),
  thermistor(18, {
    en: 'auxiliary 1 (if fitted)', fr: 'auxiliaire 1 (si présente)', nl: 'hulpsensor 1 (indien aanwezig)', de: 'Zusatzfühler 1 (falls vorhanden)',
  }),
  thermistor(19, {
    en: 'at the water exchanger outlet', fr: 'en sortie de l’échangeur à eau', nl: 'na de waterwarmtewisselaar', de: 'am Austritt des Wasserwärmetauschers',
  }),
  // outdoor sensors
  thermistor(20, {
    en: 'of the discharge gas', fr: 'de refoulement', nl: 'van het persgas', de: 'des Druckgases',
  }, 'outdoor', [iom('157')]),
  entry(21, 'outdoor', 'unspecified', [iom('157')], {
    en: ['Fault of the high pressure sensor', 'Sensor circuit open or short-circuited.', null, 'Have a technician check the connector, the wiring and the sensor.'],
    fr: ['Défaut du capteur de haute pression', 'Circuit du capteur ouvert ou en court-circuit.', null, 'Connecteur, câblage et capteur, par un technicien.'],
    nl: ['Storing van de hogedruksensor', 'Sensorcircuit onderbroken of kortgesloten.', null, 'Stekker, bedrading en sensor, door een technicus.'],
    de: ['Störung des Hochdrucksensors', 'Sensorkreis unterbrochen oder kurzgeschlossen.', null, 'Stecker, Verkabelung und Sensor durch einen Techniker.'],
  }),
  thermistor(22, {
    en: 'of the outdoor air', fr: 'd’air extérieur', nl: 'van de buitenlucht', de: 'der Außenluft',
  }, 'outdoor', [iom('157')]),
  thermistor(24, {
    en: 'of the evaporator', fr: 'd’évaporation', nl: 'van de verdamper', de: 'der Verdampfung',
  }, 'outdoor', [iom('157')]),
  thermistor(25, {
    en: 'auxiliary 3 (if fitted)', fr: 'auxiliaire 3 (si présente)', nl: 'hulpsensor 3 (indien aanwezig)', de: 'Zusatzfühler 3 (falls vorhanden)',
  }),
  entry(26, 'indoor', 'critical', [iom('154'), sm('695')], {
    en: ['Fault of the water pressure sensor', 'Sensor signal outside 0.5 to 3.5 V.', STOP_ALL.en, 'Have a technician check the sensor, its wiring and the indoor board. Compare with the pressure gauge.'],
    fr: ['Défaut du capteur de pression d’eau', 'Signal du capteur hors de 0,5 à 3,5 V.', STOP_ALL.fr, 'Connecteur et câblage du capteur, capteur et carte intérieure, par un technicien. Comparer avec le manomètre.'],
    nl: ['Storing van de waterdruksensor', 'Sensorsignaal buiten 0,5 tot 3,5 V.', STOP_ALL.nl, 'Stekker en bedrading, sensor en binnenprint, door een technicus. Vergelijk met de manometer.'],
    de: ['Störung des Wasserdrucksensors', 'Sensorsignal außerhalb 0,5 bis 3,5 V.', STOP_ALL.de, 'Stecker und Kabel, Sensor und Innenplatine durch einen Techniker. Mit dem Manometer vergleichen.'],
  }),
  // settings and system
  entry(31, 'system', 'unspecified', [iom('157')], {
    en: ['Capacity setting of the indoor and outdoor units does not fit', 'Capacity code wrong or total out of range.', null, 'Have the installer check the capacity settings of the boards.'],
    fr: ['Réglage de puissance des unités incohérent', 'Code de puissance erroné ou total hors limites.', null, 'Réglages de puissance des cartes, par l’installateur.'],
    nl: ['Vermogensinstelling van de units klopt niet', 'Verkeerde vermogenscode of totaal buiten bereik.', null, 'Vermogensinstellingen van de printen, door de installateur.'],
    de: ['Leistungseinstellung der Geräte passt nicht', 'Falscher Leistungscode oder Summe außerhalb des Bereichs.', null, 'Leistungseinstellungen der Platinen durch den Installateur.'],
  }),
  entry(35, 'system', 'unspecified', [iom('157')], {
    en: ['Indoor unit numbering wrong', 'Duplicate unit number or too many units.', null, 'Have the installer check the unit addresses.'],
    fr: ['Numérotation des unités intérieures erronée', 'Numéro en double ou trop d’unités.', null, 'Adresses des unités, par l’installateur.'],
    nl: ['Nummering van de binnenunits onjuist', 'Dubbel nummer of te veel units.', null, 'Adressen van de units, door de installateur.'],
    de: ['Nummerierung der Innengeräte falsch', 'Doppelte Nummer oder zu viele Geräte.', null, 'Geräteadressen durch den Installateur.'],
  }),
  entry(36, 'system', 'unspecified', [iom('157')], {
    en: ['Indoor unit combination not allowed', null, null, 'Have the installer check that the units are compatible.'],
    fr: ['Combinaison d’unités intérieures non permise', null, null, 'Compatibilité des unités, par l’installateur.'],
    nl: ['Niet-toegestane combinatie van binnenunits', null, null, 'Compatibiliteit van de units, door de installateur.'],
    de: ['Unzulässige Kombination der Innengeräte', null, null, 'Kompatibilität der Geräte durch den Installateur.'],
  }),
  entry(38, 'outdoor', 'unspecified', [iom('157')], {
    en: ['Fault of the outdoor protection detection circuit', null, null, 'Have a technician check the boards and the wiring.'],
    fr: ['Défaut du circuit de détection des protections extérieures', null, null, 'Cartes et câblage, par un technicien.'],
    nl: ['Storing in het detectiecircuit van de beveiligingen', null, null, 'Printen en bedrading, door een technicus.'],
    de: ['Störung der Erfassungsschaltung der Schutzeinrichtungen', null, null, 'Platinen und Verkabelung durch einen Techniker.'],
  }),
  entry(40, 'controller', 'unspecified', [iom('154')], {
    en: ['Controller setting not compatible with the installation', 'The configuration does not allow operation.', null, 'Have the installer check the controller configuration.'],
    fr: ['Réglage de la télécommande incompatible avec l’installation', 'La configuration ne permet pas de fonctionner.', null, 'Configuration de la télécommande, par l’installateur.'],
    nl: ['Instelling van de bediening past niet bij de installatie', 'Met deze configuratie is geen werking mogelijk.', null, 'Configuratie van de bediening, door de installateur.'],
    de: ['Reglereinstellung passt nicht zur Anlage', 'Die Konfiguration erlaubt keinen Betrieb.', null, 'Konfiguration des Reglers durch den Installateur.'],
  }),
  entry(45, 'outdoor', 'critical', [iom('157')], {
    en: ['Discharge pressure far too high', 'The high pressure safety device acts.', 'The protection stops the compressor.', 'Check for a blocked outdoor coil or recirculated air, and the water flow. Have a refrigeration technician check the charge.'],
    fr: ['Pression de refoulement beaucoup trop élevée', 'La sécurité haute pression agit.', 'La protection arrête le compresseur.', 'Échangeur extérieur obstrué ou recyclage d’air, débit d’eau ; charge et incondensables par un frigoriste.'],
    nl: ['Persdruk veel te hoog', 'De hogedrukbeveiliging grijpt in.', 'De beveiliging stopt de compressor.', 'Verstopte buitenwarmtewisselaar of luchtkortsluiting, waterdebiet; vulling en gassen in het circuit door een koeltechnicus.'],
    de: ['Verflüssigungsdruck viel zu hoch', 'Die Hochdrucksicherung spricht an.', 'Der Schutz stoppt den Verdichter.', 'Verschmutzter Außenwärmetauscher oder Luftkurzschluss, Wasserdurchfluss; Füllung und Fremdgase durch einen Kältetechniker.'],
  }),
  entry(47, 'outdoor', 'critical', [iom('157')], {
    en: ['Suction pressure far too low', 'The protection against vacuum operation acts.', 'The protection stops the compressor.', 'Have a refrigeration technician check for a leak, a lack of refrigerant or clogging, and check the expansion valve and fan.'],
    fr: ['Pression d’aspiration beaucoup trop basse', 'La protection contre la marche sous vide agit.', 'La protection arrête le compresseur.', 'Fuite ou manque de fluide, bouchage, détendeur, ventilateur : frigoriste.'],
    nl: ['Zuigdruk veel te laag', 'De beveiliging tegen vacuümbedrijf grijpt in.', 'De beveiliging stopt de compressor.', 'Lek of te weinig koudemiddel, verstopping, expansieventiel, ventilator: koeltechnicus.'],
    de: ['Saugdruck viel zu niedrig', 'Der Schutz gegen Vakuumbetrieb spricht an.', 'Der Schutz stoppt den Verdichter.', 'Leck oder Kältemittelmangel, Verstopfung, Expansionsventil, Ventilator: Kältetechniker.'],
  }),
  entry(48, 'outdoor', 'critical', [iom('157')], {
    en: ['Compressor over-current', 'The over-current protection acts.', 'The protection stops the compressor.', 'Check for a clogged exchanger or an overload. Have a technician check the inverter board and compressor.'],
    fr: ['Surintensité du compresseur', 'La protection contre les surintensités agit.', 'La protection arrête le compresseur.', 'Échangeur encrassé, surcharge ; carte inverter et compresseur par un technicien.'],
    nl: ['Overstroom van de compressor', 'De overstroombeveiliging grijpt in.', 'De beveiliging stopt de compressor.', 'Vervuilde warmtewisselaar, overbelasting; inverterprint en compressor door een technicus.'],
    de: ['Überstrom des Verdichters', 'Der Überstromschutz spricht an.', 'Der Schutz stoppt den Verdichter.', 'Verschmutzter Wärmetauscher, Überlast; Inverterplatine und Verdichter durch einen Techniker.'],
  }),
  entry(51, 'outdoor', 'unspecified', [iom('157')], {
    en: ['Fault of the inverter current sensor', null, null, 'Have a technician check the current sensor wiring and the boards.'],
    fr: ['Défaut du capteur de courant de l’inverter', null, null, 'Câblage du capteur et cartes, par un technicien.'],
    nl: ['Storing van de stroomsensor van de inverter', null, null, 'Bedrading van de sensor en printen, door een technicus.'],
    de: ['Störung des Stromsensors des Inverters', null, null, 'Sensorverkabelung und Platinen durch einen Techniker.'],
  }),
  entry(53, 'outdoor', 'unspecified', [iom('157')], {
    en: ['Inverter module protection', 'The inverter heatsink temperature rises or the module is abnormal.', null, 'Check for a clogged outdoor coil. Have a technician check the inverter and compressor.'],
    fr: ['Protection du module inverter', 'Échauffement du radiateur de l’inverter ou module anormal.', null, 'Échangeur extérieur encrassé ; inverter et compresseur par un technicien.'],
    nl: ['Beveiliging van de invertermodule', 'De koelvin van de inverter wordt te warm of de module is abnormaal.', null, 'Vervuilde buitenwarmtewisselaar; inverter en compressor door een technicus.'],
    de: ['Schutz des Invertermoduls', 'Der Kühlkörper wird zu warm oder das Modul ist gestört.', null, 'Verschmutzter Außenwärmetauscher; Inverter und Verdichter durch einen Techniker.'],
  }),
  entry(54, 'outdoor', 'unspecified', [iom('157')], {
    en: ['Abnormal inverter heatsink temperature', null, null, 'Check the outdoor coil and fan.'],
    fr: ['Température anormale du radiateur de l’inverter', null, null, 'Échangeur et ventilateur du groupe extérieur.'],
    nl: ['Abnormale temperatuur van de koelvin van de inverter', null, null, 'Warmtewisselaar en ventilator van de buitenunit.'],
    de: ['Abnormale Kühlkörpertemperatur des Inverters', null, null, 'Wärmetauscher und Ventilator des Außengeräts.'],
  }),
  entry(55, 'outdoor', 'unspecified', [iom('157')], {
    en: ['Inverter module fault', null, null, 'Have a technician check the inverter board.'],
    fr: ['Défaut du module inverter', null, null, 'Carte inverter, par un technicien.'],
    nl: ['Storing van de invertermodule', null, null, 'Inverterprint, door een technicus.'],
    de: ['Störung des Invertermoduls', null, null, 'Inverterplatine durch einen Techniker.'],
  }),
  entry(57, 'outdoor', 'unspecified', [iom('157')], {
    en: ['Outdoor fan motor protection', null, null, 'Check that the fan turns freely. Have a technician check the motor and wiring.'],
    fr: ['Protection du moteur du ventilateur extérieur', null, null, 'Ventilateur libre de tourner ; moteur et câblage par un technicien.'],
    nl: ['Beveiliging van de buitenventilatormotor', null, null, 'Ventilator kan vrij draaien; motor en bedrading door een technicus.'],
    de: ['Schutz des Außenventilatormotors', null, null, 'Ventilator frei drehbar; Motor und Kabel durch einen Techniker.'],
  }),
  entry(91, 'outdoor', 'unspecified', [iom('157')], {
    en: ['Outdoor fan over-current protection', null, null, 'Check that the fan turns freely. Have a technician check the motor and board.'],
    fr: ['Protection contre la surintensité du ventilateur extérieur', null, null, 'Ventilateur libre de tourner ; moteur et carte par un technicien.'],
    nl: ['Overstroombeveiliging van de buitenventilator', null, null, 'Ventilator kan vrij draaien; motor en print door een technicus.'],
    de: ['Überstromschutz des Außenventilators', null, null, 'Ventilator frei drehbar; Motor und Platine durch einen Techniker.'],
  }, { display: '5B' }),
  entry(92, 'outdoor', 'unspecified', [iom('158')], {
    en: ['Fault of the outdoor fan current detection', null, null, 'Have a technician check the fan board.'],
    fr: ['Défaut de détection du courant du ventilateur extérieur', null, null, 'Carte du ventilateur, par un technicien.'],
    nl: ['Storing in de stroommeting van de buitenventilator', null, null, 'Ventilatorprint, door een technicus.'],
    de: ['Störung der Stromerfassung des Außenventilators', null, null, 'Ventilatorplatine durch einen Techniker.'],
  }, { display: '5C' }),
  // cascade and central control, only when configured
  entry(61, 'communication', 'critical', [iom('155')], {
    en: ['No message from the cascade controller', 'Nothing received for 180 s on a unit set up for cascade.', 'Indoor and outdoor units stop until communication is back.', 'Check that the cascade controller is powered, and the H-Link wiring.'],
    fr: ['Aucun message du contrôleur de cascade', 'Rien reçu pendant 180 s sur une unité réglée en cascade.', 'Les unités s’arrêtent jusqu’au retour de la communication.', 'Alimentation du contrôleur de cascade, câblage H-Link.'],
    nl: ['Geen bericht van de cascaderegelaar', '180 s niets ontvangen op een unit in cascade.', 'De units stoppen tot de communicatie terug is.', 'Voeding van de cascaderegelaar, H-Link-bedrading.'],
    de: ['Keine Nachricht vom Kaskadenregler', '180 s nichts empfangen bei einem Gerät im Kaskadenbetrieb.', 'Die Geräte stoppen, bis die Verbindung wieder steht.', 'Versorgung des Kaskadenreglers, H-Link-Verkabelung.'],
  }),
  entry(62, 'system', 'critical', [iom2('315')], {
    en: ['Cascade and central control configurations conflict', 'Central and cascade messages do not match the settings.', 'Indoor and outdoor units stop until the system is set up properly.', 'Have the installer check the control configuration.'],
    fr: ['Conflit entre commande centrale et cascade', 'Les messages reçus ne correspondent pas à la configuration.', 'Les unités s’arrêtent jusqu’à correction de la configuration.', 'Configuration de la régulation, par l’installateur.'],
    nl: ['Conflict tussen centrale bediening en cascade', 'De ontvangen berichten passen niet bij de instellingen.', 'De units stoppen tot het systeem juist is ingesteld.', 'Configuratie van de regeling, door de installateur.'],
    de: ['Widerspruch zwischen Zentralsteuerung und Kaskade', 'Die Nachrichten passen nicht zur Konfiguration.', 'Die Geräte stoppen, bis das System richtig eingestellt ist.', 'Konfiguration der Regelung durch den Installateur.'],
  }),
  entry(63, 'communication', 'unspecified', [iom2('315')], {
    en: ['No communication with the central control', null, null, 'Have a technician check the indoor fuse and the central control wiring.'],
    fr: ['Pas de communication avec la commande centrale', null, null, 'Fusible intérieur et câblage de la commande centrale, par un technicien.'],
    nl: ['Geen communicatie met de centrale bediening', null, null, 'Zekering binnen en bedrading van de centrale bediening, door een technicus.'],
    de: ['Keine Verbindung zur Zentralsteuerung', null, null, 'Sicherung innen und Verkabelung der Zentralsteuerung durch einen Techniker.'],
  }),
  // hydraulic and indoor protections
  entry(70, 'indoor', 'critical', [iom('155'), sm('724')], {
    en: ['Water flow too low or water pump fault', 'Low flow for 60 s while a pump is requested (4-6 HP: under 0.8 m³/h).', 'One retry (P70) of 1 minute, then everything stops.', 'Check that the valves are open, the filter is clean, no air is trapped, the pressure is right and the pump runs. Have a technician test flow detection.'],
    fr: ['Débit d’eau insuffisant ou défaut du circulateur', 'Débit trop faible pendant 60 s alors qu’une pompe est demandée (4-6 CV : sous 0,8 m³/h).', 'Un réessai (P70) d’une minute, puis tout s’arrête.', 'Vannes ouvertes, filtre et tamis propres, air dans le circuit, pression d’eau, circulateur alimenté et tournant ; détection de débit par un technicien.'],
    nl: ['Waterdebiet te laag of storing van de pomp', '60 s te weinig debiet terwijl een pomp gevraagd is (4-6 pk: onder 0,8 m³/h).', 'Eén nieuwe poging (P70) van 1 minuut, daarna stopt alles.', 'Kranen open, filter en zeef schoon, lucht in het circuit, waterdruk, pomp gevoed en draaiend; debietmeting door een technicus.'],
    de: ['Wasserdurchfluss zu gering oder Pumpenstörung', '60 s zu wenig Durchfluss bei angeforderter Pumpe (4-6 PS: unter 0,8 m³/h).', 'Ein Wiederholversuch (P70) von 1 Minute, dann stoppt alles.', 'Ventile offen, Filter und Sieb sauber, Luft im Kreis, Wasserdruck, Pumpe versorgt und laufend; Durchflusserfassung durch einen Techniker.'],
  }),
  entry(72, 'indoor', 'critical', [iom('155'), sm('725')], {
    en: ['Safety thermostat of the electric heater tripped', 'The heater gets hotter than its safety temperature.', 'Everything stops and the heater is disabled; pumps run until the water is under 55 °C.', 'Check the water flow, air in the circuit, heater contactors and fuses. Have a technician find the cause before the thermostat is reset.'],
    fr: ['Thermostat de sécurité de la résistance électrique déclenché', 'La résistance dépasse sa température de sécurité.', 'Tout s’arrête et la résistance est neutralisée ; les pompes tournent jusqu’à une eau sous 55 °C.', 'Débit d’eau et air dans le circuit, contacteurs et fusibles de la résistance. Faire trouver la cause par un technicien avant tout réarmement.'],
    nl: ['Veiligheidsthermostaat van het verwarmingselement uitgevallen', 'Het element wordt warmer dan zijn veiligheidstemperatuur.', 'Alles stopt en het element is uitgeschakeld; de pompen draaien tot het water onder 55 °C is.', 'Waterdebiet en lucht in het circuit, relais en zekeringen van het element. Laat een technicus de oorzaak vinden vóór het resetten.'],
    de: ['Sicherheitsthermostat des Elektroheizstabs ausgelöst', 'Der Heizstab wird heißer als seine Sicherheitstemperatur.', 'Alles stoppt und der Heizstab ist gesperrt; die Pumpen laufen, bis das Wasser unter 55 °C ist.', 'Durchfluss und Luft im Kreis, Schütze und Sicherungen des Heizstabs. Vor dem Rücksetzen die Ursache von einem Techniker finden lassen.'],
  }),
  entry(73, 'indoor', 'major', [iom('155'), sm('726')], {
    en: ['Water of the mixed circuit 2 too hot', 'Circuit 2 water above its maximum plus the offset for 20 s.', 'Operation stops, including the circuit 2 pump.', 'Have a technician check the circuit 2 mixing valve and sensor and the heater contactors.'],
    fr: ['Eau du circuit mélangé 2 trop chaude', 'Eau du circuit 2 au-dessus de son maximum plus la marge pendant 20 s.', 'Le fonctionnement s’arrête, pompe du circuit 2 comprise.', 'Vanne de mélange et sonde du circuit 2, contacteurs de la résistance, par un technicien.'],
    nl: ['Water van mengcircuit 2 te warm', 'Water van circuit 2 boven het maximum plus marge gedurende 20 s.', 'De werking stopt, ook de pomp van circuit 2.', 'Mengklep en sensor van circuit 2, relais van het element, door een technicus.'],
    de: ['Wasser des Mischkreises 2 zu heiß', 'Wasser des Kreises 2 20 s über Maximum plus Zuschlag.', 'Der Betrieb stoppt, auch die Pumpe des Kreises 2.', 'Mischventil und Fühler des Kreises 2, Heizstabschütze durch einen Techniker.'],
  }),
  entry(74, 'indoor', 'major', [iom('155'), sm('727')], {
    en: ['Outlet water too hot', 'Outlet water 5 K or more above the maximum for 20 s.', `One retry (P74) of 6 minutes. ${STOP_BUT_PUMP.en}`, 'Have a technician check the outlet sensor, the water flow and for stuck heater or boiler contactors.'],
    fr: ['Eau de sortie trop chaude', 'Eau de sortie au moins 5 K au-dessus du maximum pendant 20 s.', `Un réessai (P74) de 6 minutes. ${STOP_BUT_PUMP.fr}`, 'Sonde de sortie, contacteurs de résistance ou chaudière restés collés, débit d’eau, par un technicien.'],
    nl: ['Aanvoerwater te warm', 'Aanvoerwater 20 s lang 5 K of meer boven het maximum.', `Eén nieuwe poging (P74) van 6 minuten. ${STOP_BUT_PUMP.nl}`, 'Aanvoersensor, vastzittende relais van element of ketel, waterdebiet, door een technicus.'],
    de: ['Vorlaufwasser zu heiß', 'Vorlauf 20 s lang 5 K oder mehr über dem Maximum.', `Ein Wiederholversuch (P74) von 6 Minuten. ${STOP_BUT_PUMP.de}`, 'Vorlauffühler, klebende Schütze von Heizstab oder Kessel, Durchfluss, durch einen Techniker.'],
  }),
  entry(75, 'indoor', 'major', [iom2('315'), sm('728')], {
    en: ['Frost protection: water too cold', 'Water at 2 °C or below for 30 s.', STOP_BUT_PUMP.en, 'Frost risk: keep the unit powered. Have a technician check the water sensors and flow.'],
    fr: ['Protection antigel : eau trop froide', 'Eau à 2 °C ou moins pendant 30 s.', STOP_BUT_PUMP.fr, 'Risque de gel : laisser l’appareil alimenté ; faire contrôler les sondes d’eau et le débit.'],
    nl: ['Vorstbeveiliging: water te koud', 'Water 30 s op 2 °C of lager.', STOP_BUT_PUMP.nl, 'Vorstgevaar: houd het toestel onder spanning; laat watersensoren en debiet controleren.'],
    de: ['Frostschutz: Wasser zu kalt', 'Wasser 30 s bei 2 °C oder darunter.', STOP_BUT_PUMP.de, 'Frostgefahr: Gerät am Netz lassen; Wasserfühler und Durchfluss prüfen lassen.'],
  }),
  entry(76, 'indoor', 'major', [iom('155'), sm('729')], {
    en: ['Frost protection: refrigerant too cold at the water exchanger', 'Gas or liquid pipe at -10 °C or below with outlet water under 6 °C, or at -20 °C or below, for 30 s.', STOP_BUT_PUMP.en, 'Check water flow, volume and exchanger fouling. Have a refrigeration technician check sensors, charge, leaks and expansion valve.'],
    fr: ['Protection antigel : fluide trop froid à l’échangeur à eau', 'Ligne gaz ou liquide à -10 °C ou moins avec eau de sortie sous 6 °C, ou à -20 °C ou moins, pendant 30 s.', STOP_BUT_PUMP.fr, 'Débit et volume d’eau, encrassement de l’échangeur ; sondes, charge, fuite et détendeur par un frigoriste.'],
    nl: ['Vorstbeveiliging: koudemiddel te koud bij de waterwisselaar', 'Gas- of vloeistofleiding 30 s op -10 °C of lager bij aanvoerwater onder 6 °C, of op -20 °C of lager.', STOP_BUT_PUMP.nl, 'Waterdebiet en -volume, vervuiling van de wisselaar; sensoren, vulling, lek en expansieventiel door een koeltechnicus.'],
    de: ['Frostschutz: Kältemittel am Wasserwärmetauscher zu kalt', 'Gas- oder Flüssigkeitsleitung 30 s bei -10 °C oder tiefer und Vorlauf unter 6 °C, oder bei -20 °C oder tiefer.', STOP_BUT_PUMP.de, 'Durchfluss und Wassermenge, verschmutzter Wärmetauscher; Fühler, Füllung, Leck und Expansionsventil durch einen Kältetechniker.'],
  }),
  entry(77, 'controller', 'minor', [iom('155'), sm('730')], {
    en: ['Wireless receiver not responding', 'No communication for 10 minutes.', 'Control goes on with the last setpoint received; clears by itself.', 'Check the receiver power and wiring.'],
    fr: ['Récepteur sans fil muet', 'Aucune communication pendant 10 minutes.', 'La régulation continue sur la dernière consigne reçue ; disparaît d’elle-même.', 'Alimentation et câblage du récepteur.'],
    nl: ['Draadloze ontvanger reageert niet', '10 minuten geen communicatie.', 'De regeling gaat verder met het laatste setpoint; verdwijnt vanzelf.', 'Voeding en bedrading van de ontvanger.'],
    de: ['Funkempfänger antwortet nicht', '10 Minuten keine Kommunikation.', 'Die Regelung läuft mit dem letzten Sollwert weiter; hebt sich selbst auf.', 'Versorgung und Verkabelung des Empfängers.'],
  }),
  entry(78, 'controller', 'minor', [iom('155'), sm('731')], {
    en: ['Radio thermostat not heard', 'No radio communication for 1 hour.', 'Control goes on with the last setpoint received.', 'Check the thermostat batteries, range and pairing.'],
    fr: ['Thermostat radio non reçu', 'Aucune communication radio pendant 1 heure.', 'La régulation continue sur la dernière consigne reçue.', 'Piles, portée et appairage du thermostat.'],
    nl: ['Draadloze thermostaat niet ontvangen', '1 uur geen radiocommunicatie.', 'De regeling gaat verder met het laatste setpoint.', 'Batterijen, bereik en koppeling van de thermostaat.'],
    de: ['Funkthermostat nicht empfangen', '1 Stunde keine Funkverbindung.', 'Die Regelung läuft mit dem letzten Sollwert weiter.', 'Batterien, Reichweite und Kopplung des Thermostats.'],
  }),
  entry(79, 'system', 'critical', [iom('155'), sm('731')], {
    en: ['Indoor and outdoor capacities do not match', 'Mismatch detected continuously.', STOP_ALL.en, 'Have the installer check the capacity switches and boards. Compare both nameplates.'],
    fr: ['Puissances des unités intérieure et extérieure non concordantes', 'Discordance détectée en permanence.', STOP_ALL.fr, 'Commutateurs de puissance et cartes, par l’installateur. Vérifier les deux plaques signalétiques.'],
    nl: ['Vermogens van binnen- en buitenunit komen niet overeen', 'Voortdurend een afwijking vastgesteld.', STOP_ALL.nl, 'Vermogensschakelaars en printen, door de installateur. Controleer beide typeplaatjes.'],
    de: ['Leistungen von Innen- und Außengerät passen nicht', 'Abweichung dauerhaft erkannt.', STOP_ALL.de, 'Leistungsschalter und Platinen durch den Installateur. Beide Typenschilder prüfen.'],
  }),
  entry(80, 'controller', 'critical', [iom('155'), sm('732')], {
    en: ['No communication with the unit controller', 'Nothing exchanged for 1 to 1.5 minutes (the documents differ).', STOP_ALL.en, 'Have a technician check the controller wiring and addresses.'],
    fr: ['Pas de communication avec la télécommande de l’unité', 'Aucun échange pendant 1 à 1,5 minute (les documents divergent).', STOP_ALL.fr, 'Câblage et adresses de la télécommande, par un technicien.'],
    nl: ['Geen communicatie met de bediening', '1 tot 1,5 minuut geen uitwisseling (de documenten verschillen).', STOP_ALL.nl, 'Bedrading en adressen van de bediening, door een technicus.'],
    de: ['Keine Kommunikation mit dem Regler', '1 bis 1,5 Minuten kein Austausch (die Unterlagen weichen ab).', STOP_ALL.de, 'Verkabelung und Adressen des Reglers durch einen Techniker.'],
  }),
  entry(81, 'indoor', 'critical', [iom('155'), sm('732')], {
    en: ['Power cut or low voltage', 'Abnormal supply during operation for more than 60 s.', 'Everything stops; clears after 10 s of normal supply.', 'Check the power supply and breaker. If it recurs, call an electrician.'],
    fr: ['Coupure ou tension d’alimentation trop basse', 'Alimentation anormale en fonctionnement pendant plus de 60 s.', 'Tout s’arrête ; disparaît après 10 s d’alimentation normale.', 'Alimentation et disjoncteur ; si cela se répète : électricien.'],
    nl: ['Stroomuitval of te lage spanning', 'Meer dan 60 s abnormale voeding tijdens bedrijf.', 'Alles stopt; verdwijnt na 10 s normale voeding.', 'Voeding en automaat; bij herhaling: elektricien.'],
    de: ['Stromausfall oder Unterspannung', 'Länger als 60 s gestörte Versorgung im Betrieb.', 'Alles stoppt; hebt sich nach 10 s normaler Versorgung auf.', 'Versorgung und Sicherungsautomat; bei Wiederholung: Elektriker.'],
  }),
  entry(83, 'indoor', 'critical', [iom('155'), sm('733')], {
    en: ['Water pressure too low', 'Under 0.5 bar for more than 60 s while a pump is requested.', 'Everything stops; releasing it needs the unit stopped and the pressure back above 0.9 bar.', 'Check the pressure gauge, leaks, safety valve and expansion vessel, then refill as the manual says. Repeated falls mean a leak.'],
    fr: ['Pression d’eau trop basse', 'Moins de 0,5 bar pendant plus de 60 s alors qu’une pompe est demandée.', 'Tout s’arrête ; l’acquittement exige l’arrêt de l’appareil et une pression remontée au-dessus de 0,9 bar.', 'Manomètre, fuites, soupape qui goutte, vase d’expansion ; appoint par l’installateur ou selon la notice. Des baisses répétées signalent une fuite.'],
    nl: ['Waterdruk te laag', 'Meer dan 60 s onder 0,5 bar terwijl een pomp gevraagd is.', 'Alles stopt; vrijgave vraagt een gestopt toestel en weer meer dan 0,9 bar.', 'Manometer, lekken, druppelende overstort, expansievat; bijvullen door de installateur of volgens de handleiding. Herhaalde daling wijst op een lek.'],
    de: ['Wasserdruck zu niedrig', 'Länger als 60 s unter 0,5 bar bei angeforderter Pumpe.', 'Alles stoppt; Freigabe nur bei gestopptem Gerät und wieder über 0,9 bar.', 'Manometer, Lecks, tropfendes Sicherheitsventil, Ausdehnungsgefäß; Nachfüllen durch den Installateur oder nach Anleitung. Wiederholter Abfall weist auf ein Leck hin.'],
  }),
  entry(84, 'indoor', 'critical', [iom('155'), sm('733')], {
    en: ['Water pressure too high', 'Sensor reads 3.7 bar or more.', STOP_ALL.en, 'Have the installer check the pressure gauge, expansion vessel charge, filling valve and safety valve.'],
    fr: ['Pression d’eau trop élevée', 'Le capteur mesure 3,7 bar ou plus.', STOP_ALL.fr, 'Manomètre, gonflage du vase d’expansion, robinet de remplissage resté ouvert, soupape : par l’installateur.'],
    nl: ['Waterdruk te hoog', 'De sensor meet 3,7 bar of meer.', STOP_ALL.nl, 'Manometer, voordruk van het expansievat, open gebleven vulkraan, overstort: door de installateur.'],
    de: ['Wasserdruck zu hoch', 'Der Sensor misst 3,7 bar oder mehr.', STOP_ALL.de, 'Manometer, Vordruck des Ausdehnungsgefäßes, offener Füllhahn, Sicherheitsventil: durch den Installateur.'],
  }),
  entry(85, 'indoor', 'unspecified', [iom('155')], {
    en: ['Condensate level too high (optional float switch)', 'Water high in the drain pan.', null, 'Check the drain and the drain pump.'],
    fr: ['Niveau de condensats trop haut (flotteur en option)', 'Eau haute dans le bac à condensats.', null, 'Évacuation et pompe de relevage.'],
    nl: ['Condenswater te hoog (optionele vlotter)', 'Water hoog in de lekbak.', null, 'Afvoer en condenspomp.'],
    de: ['Kondensatstand zu hoch (optionaler Schwimmerschalter)', 'Wasser in der Wanne zu hoch.', null, 'Ablauf und Kondensatpumpe.'],
  }),
  ...[[100, '100'], [238, 'EE']].map(([code, display]) => entry(Number(code), 'outdoor', 'critical', [iom(code === 100 ? '155' : '158')], {
    en: ['Compressor protection (shown 100 indoors, EE outdoors)', 'Alarm 02, 07, 08, 45 or 47 three times within 6 hours.', 'The compressor is locked out by protection.', 'Have a refrigeration technician find why the alarm repeats. Do not just reset it.'],
    fr: ['Protection du compresseur (100 à l’intérieur, EE à l’extérieur)', 'Alarme 02, 07, 08, 45 ou 47 trois fois en 6 heures.', 'Le compresseur est bloqué par sécurité.', 'Rechercher la cause de l’alarme répétée : frigoriste. Ne pas se contenter d’acquitter.'],
    nl: ['Compressorbeveiliging (100 binnen, EE buiten)', 'Alarm 02, 07, 08, 45 of 47 drie keer binnen 6 uur.', 'De compressor wordt uit veiligheid geblokkeerd.', 'Zoek de oorzaak van het herhaalde alarm: koeltechnicus. Niet alleen resetten.'],
    de: ['Verdichterschutz (innen 100, außen EE)', 'Alarm 02, 07, 08, 45 oder 47 dreimal in 6 Stunden.', 'Der Verdichter wird zum Schutz gesperrt.', 'Ursache des wiederholten Alarms suchen: Kältetechniker. Nicht nur zurücksetzen.'],
  }, { display: String(display) })),
  // unit controller
  entry(202, 'controller', 'unspecified', [iom('158')], {
    en: ['Wrong unit controller settings', null, null, 'Have the installer check the controller settings.'],
    fr: ['Réglages de la télécommande incorrects', null, null, 'Réglages de la télécommande, par l’installateur.'],
    nl: ['Onjuiste instellingen van de bediening', null, null, 'Instellingen van de bediening, door de installateur.'],
    de: ['Falsche Reglereinstellungen', null, null, 'Reglereinstellungen durch den Installateur.'],
  }),
  entry(203, 'controller', 'unspecified', [iom('158')], {
    en: ['The second unit controller stops answering', null, null, 'Check the controller wiring.'],
    fr: ['La télécommande secondaire ne répond plus', null, null, 'Câblage de la télécommande.'],
    nl: ['De tweede bediening antwoordt niet meer', null, null, 'Bedrading van de bediening.'],
    de: ['Der Nebenregler antwortet nicht mehr', null, null, 'Reglerverkabelung.'],
  }),
  entry(204, 'controller', 'unspecified', [iom('158')], {
    en: ['The indoor unit stops answering the controller', null, null, 'Check the wiring between the controller and the indoor unit.'],
    fr: ['L’unité intérieure ne répond plus à la télécommande', null, null, 'Câblage entre télécommande et unité intérieure.'],
    nl: ['De binnenunit antwoordt de bediening niet meer', null, null, 'Bedrading tussen bediening en binnenunit.'],
    de: ['Das Innengerät antwortet dem Regler nicht mehr', null, null, 'Verkabelung zwischen Regler und Innengerät.'],
  }),
  entry(205, 'controller', 'unspecified', [iom2('318')], {
    en: ['No message from the central control', null, null, 'Check the central control and its wiring.'],
    fr: ['Aucun message de la commande centrale', null, null, 'Commande centrale et son câblage.'],
    nl: ['Geen bericht van de centrale bediening', null, null, 'Centrale bediening en bedrading.'],
    de: ['Keine Nachricht der Zentralsteuerung', null, null, 'Zentralsteuerung und Verkabelung.'],
  }),
];

export const ALARM_CATALOG: readonly AlarmEntry[] = [...ENTRIES].sort((a, b) => a.code - b.code);

const BY_CODE: ReadonlyMap<number, AlarmEntry> = new Map(ALARM_CATALOG.map((item) => [item.code, item]));
/** The codes CSNet sends with a letter that are documented here. */
const LETTERED: ReadonlySet<number> = new Set([91, 92, 238]);
/** heatingStatus.unitModel of a Yutaki S and S Combi. */
const COVERED_UNIT_MODELS: ReadonlySet<number> = new Set([0, 1]);

/**
 * The entry of a code as CSNet gives it (letters BCD encoded), or null when the code is
 * unknown, or when `unitModel` names a family these documents do not cover.
 */
export function alarmEntry(code: number | null | undefined, unitModel?: number | null): AlarmEntry | null {
  if (typeof code !== 'number' || !Number.isInteger(code) || code <= 0) return null;
  if (typeof unitModel === 'number' && unitModel >= 0 && !COVERED_UNIT_MODELS.has(unitModel)) return null;
  const { value, bcd } = decodeCode(code);
  // 3E (value 62) is not the indoor alarm 62
  if (bcd && !LETTERED.has(value)) return null;
  return BY_CODE.get(value) ?? null;
}

/** The texts of an entry in a language, English for another one. */
export function alarmText(item: AlarmEntry, language: string): AlarmText {
  const known = ALARM_LANGUAGES.find((each) => each === language);
  return item.texts[known ?? 'en'];
}
