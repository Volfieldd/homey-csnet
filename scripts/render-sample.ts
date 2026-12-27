/*
 * Renders a report made only of invented "test data", one of each block, to check the
 * layout by eye: node --import tsx scripts/render-sample.ts /tmp/sample.pdf
 * A path ending in .html gives the HTML export instead.
 */
import { writeFileSync } from 'node:fs';

import type {
  Block, ChartPoint, ReportLabels, ReportModel,
} from '../lib/report/model.js';
import { renderHtml } from '../lib/report/renderHtml.js';
import { renderPdf } from '../lib/report/renderPdf.js';

const labels: ReportLabels = {
  page: 'Page {page} sur {pages}',
  continued: '(suite)',
  colon: ' : ',
  unknown: 'inconnu',
  none: 'aucune',
  checkPoint: 'Point à contrôler',
  conform: 'Conforme',
  toFix: 'À corriger',
  notChecked: 'Non vérifié',
  fact: 'Constat',
  date: 'Date',
  duration: 'Durée',
  value: 'Valeur',
  reference: 'Référence',
  state: 'État',
  hypothesis: 'Hypothèse',
  check: 'À vérifier',
  priorityHigh: 'Priorité 1 : agir',
  priorityMedium: 'Priorité 2 : surveiller',
  priorityLow: 'Priorité 3 : au prochain entretien',
  priorityInfo: 'Pour information',
  source: 'Source',
  period: 'Période',
  resolution: 'Résolution',
  points: 'Points exploitables',
  coverage: 'Couverture',
  exclusions: 'Exclusions',
  noData: 'Aucune donnée exploitable',
  missingData: 'Données manquantes',
  minMax: 'Minimum à maximum',
};

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const START = Date.UTC(2030, 0, 1);
const END = START + 30 * DAY;
const HOLE = { from: START + 11 * DAY, to: START + 14 * DAY };

/** Invented readings: a slow fall, a daily swing, a hole and a single dip. */
function series(base: number, swing: number, fall: number, phase = 0): ChartPoint[] {
  const points: ChartPoint[] = [];
  for (let time = START; time <= END; time += HOUR / 4) {
    if (time > HOLE.from && time < HOLE.to) continue;
    const days = (time - START) / DAY;
    const dip = Math.abs(days - 21) < 0.05 ? -swing * 4 : 0;
    points.push([time, base + swing * Math.sin(days * 2 * Math.PI + phase) - fall * days + dip]);
  }
  return points;
}

const meta = (points: number) => ({
  source: 'données de test, journal inventé',
  period: '01/01/2030 au 31/01/2030',
  resolution: '15 min',
  points,
  coverage: 0.897,
  exclusions: ['dégivrages', 'production d’eau chaude sanitaire', 'redémarrages de moins de 15 minutes'],
});

const long = 'Commentaire long, entièrement inventé, qui vérifie que le texte français revient à la ligne sans déborder : '
  + 'la pression relevée à froid (≥ 1,5 bar attendu) a légèrement baissé d’une semaine à l’autre → à surveiller, Δ de −0,2 bar, '
  + 'sans conclure à une fuite tant que l’installateur n’a pas vérifié le vase d’expansion et les purgeurs.';

const charts: Block[] = [
  {
    kind: 'chart',
    chart: {
      title: 'Pression d’eau (données de test)',
      unit: 'bar',
      x: { kind: 'time', from: START, to: END },
      series: [{
        label: 'Pression moyenne',
        points: series(1.7, 0.08, 0.012),
        maxGap: HOUR,
        envelope: series(1.7, 0.08, 0.012).map(([x, y]) => [x, y! - 0.08, y! + 0.08] as const),
      }],
      bands: [{ from: 1.5, to: 2, label: 'Plage conseillée (exemple)' }],
      thresholds: [{ value: 1, label: 'Seuil d’alerte de l’application' }],
      markers: [{ at: START + 8 * DAY, label: 'Appoint d’eau déclaré (test)' }, { at: START + 8.3 * DAY, label: 'Purge déclarée (test)' }],
      gaps: [HOLE],
      meta: meta(2592),
      note: 'Lecture : la zone hachurée n’a aucune mesure ; la courbe n’est jamais prolongée au travers.',
    },
  },
  {
    kind: 'chart',
    chart: {
      title: 'Températures d’eau (données de test)',
      unit: '°C',
      x: { kind: 'time', from: START, to: END },
      series: [
        { label: 'Départ', points: series(38, 2, 0, 0), maxGap: HOUR },
        { label: 'Retour', points: series(32, 1.5, 0, 0.6), maxGap: HOUR },
        { label: 'Consigne', points: series(41, 0.3, 0, 1.2), maxGap: HOUR },
        { label: 'Extérieur', points: series(6, 4, 0.05, 2), maxGap: HOUR },
      ],
      gaps: [HOLE],
      meta: meta(10368),
    },
  },
  {
    kind: 'chart',
    chart: {
      title: 'Démarrages et dégivrages par jour (données de test)',
      unit: 'nombre',
      x: { kind: 'category', categories: ['01/01', '02/01', '03/01', '04/01', '05/01', '06/01', '07/01'] },
      series: [
        {
          label: 'Démarrages', style: 'bars', maxGap: null, points: [[0, 12], [1, 15], [2, 9], [3, null], [4, 22], [5, 18], [6, 0]],
        },
        {
          label: 'Dégivrages', style: 'bars', maxGap: null, points: [[0, 3], [1, 4], [2, 2], [3, null], [4, 9], [5, 7], [6, 1]],
        },
        {
          label: 'Relances d’eau chaude', style: 'bars', maxGap: null, points: [[0, 1], [1, 2], [2, 1], [3, null], [4, 2], [5, 1], [6, 1]],
        },
      ],
      meta: meta(6),
    },
  },
  {
    kind: 'chart',
    chart: {
      title: 'Puissance calorifique selon la température extérieure (données de test)',
      unit: 'kW',
      x: { kind: 'linear', label: 'Température extérieure (°C)' },
      series: [
        {
          label: 'Janvier', style: 'points', maxGap: null, points: Array.from({ length: 60 }, (_, i): ChartPoint => [(i % 15) - 3, 7 - ((i % 15) - 3) * 0.3 + (i % 4) * 0.2]),
        },
        {
          label: 'Février', style: 'points', maxGap: null, points: Array.from({ length: 40 }, (_, i): ChartPoint => [(i % 13) - 1, 5.5 - ((i % 13) - 1) * 0.25 + (i % 3) * 0.15]),
        },
      ],
      meta: meta(100),
    },
  },
  {
    kind: 'chart',
    chart: {
      title: 'Intensité du compresseur (données de test, rien à montrer)',
      unit: 'A',
      x: { kind: 'time', from: START, to: START + DAY },
      series: [{ label: 'Intensité', points: [], maxGap: HOUR }],
      meta: {
        ...meta(0), coverage: null, resolution: '1 min', exclusions: [],
      },
    },
  },
];

export const sample: ReportModel = {
  language: 'fr',
  format: { decimal: ',', timeZone: 'Europe/Paris' },
  labels,
  title: {
    title: 'Rapport de maintenance - DONNÉES DE TEST',
    subtitle: 'Pompe à chaleur air-eau, installation fictive',
    facts: [
      { key: 'Installation', value: 'Installation d’essai (fictive)' },
      { key: 'Période analysée', value: '01/01/2030 au 31/01/2030' },
      { key: 'Modèle', value: null },
      { key: 'Dernier entretien déclaré', value: '15/09/2029' },
    ],
    notice: 'Toutes les valeurs sont inventées. Ce document n’est ni un certificat ni un rapport officiel du fabricant : il ne remplace pas le contrôle d’un professionnel.',
  },
  header: { left: 'CSNet Home · rapport de maintenance', right: 'DONNÉES DE TEST' },
  footer: { text: 'Données de test, aucune installation réelle. Application non officielle, sans lien avec le fabricant ; lecture seule, aucun réglage modifié.' },
  sections: [
    {
      title: 'Synthèse',
      blocks: [
        {
          kind: 'kpis',
          cards: [
            {
              label: 'Pression d’eau minimale', value: '1,28', unit: 'bar', note: 'le 22/01 à 03:15', state: { level: 'watch', label: 'À surveiller' },
            },
            {
              label: 'Débit médian à pleine vitesse de pompe', value: '28,4', unit: 'L/min', state: { level: 'ok', label: 'Stable' },
            },
            {
              label: 'Alarmes de l’unité', value: '1', state: { level: 'act', label: 'À traiter' },
            },
            {
              label: 'COP du mois', value: null, unit: '', note: 'compteurs non lus', state: { level: 'unknown', label: 'Inconnu' },
            },
            { label: 'Démarrages par heure', value: '2,1', note: 'règle propre à l’application' },
            { label: 'Production', value: '1 234 567 890 123', unit: 'kWh cumulés' },
            { label: 'Couverture des mesures', value: '89', unit: '%' },
          ],
        },
        { kind: 'paragraph', text: long },
        { kind: 'paragraph', text: 'Repères : ≥ ≤ → Δ − œ € « » ’ ë ï ä ö ü ß, et un nom d’appareil avec émoji 🔥 Salon.', small: true },
      ],
    },
    {
      title: 'Priorités',
      blocks: [
        {
          kind: 'items',
          items: (['high', 'medium', 'low', 'info'] as const).map((priority, i) => ({
            title: `Élément de test n° ${i + 1} : intitulé volontairement long pour vérifier le retour à la ligne d’un titre de priorité`,
            priority,
            fact: long,
            date: '22/01/2030 03:15',
            duration: '2 h 10 min',
            value: '1,28 bar',
            reference: 'Règle de l’application (pas une exigence du fabricant)',
            state: 'Toujours en cours',
            hypothesis: 'Vase d’expansion ou purge récente (hypothèse, non vérifiée)',
            check: 'Contrôler la pression à froid et noter la valeur.',
          })),
        },
      ],
    },
    { title: 'Graphiques', newPage: true, blocks: charts },
    {
      title: 'Événements',
      blocks: [
        { kind: 'heading', text: 'Tableau long (données de test)' },
        {
          kind: 'table',
          columns: [
            { label: 'Date', width: 2 }, { label: 'Événement', width: 3 }, { label: 'Valeur relevée', width: 1.4, align: 'right' }, { label: 'Commentaire', width: 5 },
          ],
          rows: Array.from({ length: 45 }, (_, i) => [
            `${String((i % 28) + 1).padStart(2, '0')}/01/2030`,
            i % 5 === 0 ? 'Pression basse (test)' : 'Relevé de routine',
            i % 7 === 0 ? null : `${(1.2 + (i % 10) / 20).toFixed(2).replace('.', ',')} bar`,
            i % 9 === 0 ? long : 'Rien à signaler.',
          ]),
        },
      ],
    },
    {
      title: 'Fiche d’entretien',
      newPage: true,
      blocks: [
        { kind: 'paragraph', text: 'À remplir à la main par la personne qui intervient.' },
        {
          kind: 'keyValues',
          entries: [{ key: 'Fluide frigorigène (déclaré)', value: null }, { key: 'Réglage de la courbe de chauffe relevé', value: 'Courbe de chauffe de test' }],
        },
        {
          kind: 'checklist',
          lines: Array.from({ length: 34 }, (_, i) => (i % 6 === 0
            ? `Point de contrôle ${i + 1} : vérifier l’étanchéité des raccords hydrauliques, l’état du filtre et l’absence de traces de corrosion (test)`
            : `Point de contrôle ${i + 1} (test)`)),
        },
        { kind: 'notes', title: 'Observations', lines: 14 },
        { kind: 'signature', fields: ['Nom de l’intervenant', 'Date', 'Signature'] },
      ],
    },
  ],
};

const target = process.argv[2];
if (!target) {
  console.error('Usage: node --import tsx scripts/render-sample.ts <file.pdf|file.html>');
  process.exitCode = 1;
} else {
  writeFileSync(target, target.endsWith('.html') ? renderHtml(sample) : renderPdf(sample));
  console.log(`Written: ${target}`);
}
