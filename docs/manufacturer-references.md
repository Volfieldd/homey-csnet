# Références constructeur et règles de l’application

Ce document dit d’où vient chaque seuil utilisé par la supervision. Le détail de chaque chiffre (document, page, confiance) est dans `lib/manufacturer/references.ts`, les profils de modèles dans `lib/manufacturer/profiles.ts`, les codes d’alarme dans `lib/manufacturer/alarmCatalog.ts`. L’application ne fait que lire : elle ne change aucun réglage et n’acquitte aucune protection.

Les manuels ne sont pas recopiés ici ni dans le code : seuls des chiffres et des reformulations sont repris.

## Sources

Les pages citées sont les pages imprimées.

| Sigle | Document | Mode de lecture |
|---|---|---|
| TC | TCGB0146 rev.1 (12/2022), catalogue technique Yutaki R32/R410A | PDF complet, texte vérifié. Copie issue d’un site tiers, non Hitachi. |
| IOM | PMML0575 rev.1 (09/2021), manuel d’installation et d’utilisation | Texte complet. Copie issue d’un site tiers. |
| IOM rev.2 | PMML0575 rev.2 (03/2022), chapitre des alarmes seul | Extrait tiers. |
| SM | SMGB0146 rev.0 (12/2022), manuel de service | Lu page par page sur ManualsLib, à travers un résumé automatique et non le texte brut. Les valeurs issues de ce seul document sont marquées « medium » au mieux. |

Aucune copie officielle hébergée par Hitachi n’a été obtenue.

## Périmètre

- Yutaki S Combi R410A : RWD-4.0, 5.0 et 6.0NW1E-220S (et -K).
- Yutaki S R410A : RWM-4.0, 5.0, 6.0, 8.0 et 10.0N1E.
- Exclus : les 2 à 3 CV (R32), le S80, le M, le H, et l’ancienne génération R410A (RWD-…NWE), à laquelle le manuel de service ne s’applique pas.

## Seuils constructeur retenus

### S Combi 5 CV (RWD-5.0NW1E-220S)

| Grandeur | Valeur | Source |
|---|---|---|
| Pression d’eau admissible | 1,0 à 3,0 bar (0,1 à 0,3 MPa) | TC p.128 |
| Pression souhaitée à l’entretien | 1,5 à 2,0 bar | IOM p.160 |
| Pressostat manque d’eau | ouvre à 0,5 bar, referme à 0,9 bar | SM p.39 |
| Soupape de sécurité chauffage | 3 bar | TC p.78 |
| Gonflage d’origine du vase | 1,0 bar | TC p.78 |
| Débit minimal / nominal / maximal | 1,1 / 2,4 / 2,8 m³/h (18,3 / 40 / 46,7 L/min) | TC p.128 et p.66 |
| Protection bas débit | 0,8 m³/h (13,3 L/min) pendant 60 s | SM p.39 et p.724 |
| Volume d’eau minimal | 46 L (différentiel marche/arrêt de 4 K) | TC p.128-129 |
| Puissance calorifique nominale (air 7/6 °C, eau 30/35 °C) | 14 kW | TC p.36 |

### Autres tailles

| Grandeur | 4 CV | 5 CV | 6 CV | 8 CV | 10 CV | Source |
|---|---|---|---|---|---|---|
| Débit minimal (m³/h) | 1,0 | 1,1 | 1,2 | 2,0 | 2,2 | TC p.128 |
| Débit nominal (m³/h) | 1,9 | 2,4 | 2,6 | 3,4 | 4,1 | TC p.65-66 |
| Débit maximal, S (m³/h) | 2,9 | 3,0 | 3,0 | 4,5 | 4,6 | TC p.128 |
| Débit maximal, S Combi (m³/h) | 2,7 | 2,8 | 2,8 | - | - | TC p.128 |
| Volume d’eau minimal (L) | 38 | 46 | 55 | 76 | 79 | TC p.128 |
| Protection bas débit (m³/h) | 0,8 | 0,8 | 0,8 | inconnue | inconnue | SM p.724 |
| Puissance calorifique nominale (kW) | 11 | 14 | 16 | 20 | 24 | TC p.36 |

Pour le Yutaki S, le seuil bas de pression retenu (0,5 bar) est celui de l’alarme 83 (IOM p.155) ; aucune valeur de réarmement n’est retenue, faute d’attribution claire dans le manuel de service (p.38). Soupape : 3 bar (TC p.76).

### Alarmes, protections, entretien

| Règle | Valeur | Source |
|---|---|---|
| Alarme 83 | pression sous 0,5 bar pendant 60 s, pompe demandée | IOM p.155, SM p.733 |
| Alarme 84 | 3,7 bar ou plus | IOM p.155, SM p.733 |
| Alarme 70 | bas débit pendant 60 s, un réessai d’une minute | SM p.724 |
| Alarme 74 | eau de sortie à 5 K au-dessus du maximum, 20 s | SM p.727 |
| Alarme 75 | eau à 2 °C ou moins, 30 s | SM p.728 |
| Alarme 76 | fluide à -10 °C avec eau sous 6 °C, ou à -20 °C, 30 s | SM p.729 |
| Protection compresseur (100 / EE) | alarmes 02, 07, 08, 45 ou 47 trois fois en 6 h | IOM p.155 |
| Arrêt minimal du compresseur | 3 min | SM p.69 |
| Thermostats de la résistance | 75 °C (réarmement manuel), 90 °C | TC p.78 |
| Anti-légionelle abandonnée | après 6 h sans atteindre la température | IOM p.90 |
| Entretien de l’unité intérieure | au moins une fois par an, par un technicien | IOM p.160 |
| Eau de sortie en chauffage | 20 à 60 °C | TC p.66 |

Un seuil de protection sert à situer une mesure. L’application ne déclare jamais elle-même qu’une protection a agi, et ne déduit jamais un code d’alarme à partir des mesures.

## Règles propres à l’application (ce ne sont pas des exigences Hitachi)

Identifiants `app.…`, sans document, confiance « low ».

| Règle | Seuil | Nature |
|---|---|---|
| Unité muette | 30 min sans nouvelles (perte après 2 h) ; mesure non jugée si elle a plus de 10 min | qualité des données |
| Série de mesures interrompue | plus de 95 s entre deux lectures à 1 min ; au-delà, 1,5 intervalle + 5 s | qualité des données |
| Pression basse | sous 1,0 bar (réglable), deux lectures à 60 s au moins | heuristique |
| Pression haute | au-dessus de 2,5 bar (réglable) 10 min : observation ; à 3 bar : signalée aussitôt (avec un modèle confirmé, la soupape constructeur est citée) | heuristique |
| Chute de pression | médiane de 10 min sous les lectures comparables des 3 h (eau à 3 K, pompe à 15 points), 60 min de données, écart de 0,2 bar ; chute rapide de 0,5 bar en 60 min | heuristique et écart statistique |
| Absence de circulation | moins de 5 L/min (réglable) pompe en marche, 5 min ; avec un modèle confirmé, débit nul observé aussitôt et signalé à la lecture suivante | heuristique |
| Pas de chaleur produite | écart sortie-retour sous 1 K, 45 min, hors chauffe du ballon | heuristique |
| Chauffe lente | 5 K sous la consigne, 120 min, hors chauffe du ballon | heuristique |
| Ballon froid | 8 K sous la consigne pendant 6 h (rétabli à 3 K) | heuristique |
| Cycles courts | plus de 6 démarrages par heure (réglable) | heuristique |
| Cycles courts répétés | 4 démarrages ou plus par heure deux heures de suite, au moins 6 marches de durée médiane 10 min au plus ; point d’entretien après 3 jours sur 14 (réglables) | heuristique |
| Refoulement chaud | plus de 100 °C (réglable), 10 min | heuristique |
| Manque de fluide (expérimental) | 50 K et 14 K, 60 min | heuristique |
| Dégivrage long / fréquent | 15 min / plus de 4 en 2 h | heuristique |
| Appoint électrique | dès 5 °C extérieurs (réglable), 60 min | heuristique |
| Tendance de pression | -0,01 bar/jour, 0,1 bar de chute, minimum atteint sous 60 jours, entre jours à température de retour proche (±3 K) | écart statistique |
| Tendances de débit et de COP | 20 % sous la référence de l’installation ; COP du chauffage seul, entre jours à au moins 10 kWh de chauffage | écart statistique |

À noter : le seuil d’application « 5 L/min » est bien plus bas que la protection documentée d’un 4 à 6 CV (13,3 L/min). Sans modèle confirmé, seul ce seuil s’applique et l’unité s’arrête probablement avant qu’il ne serve. Avec un modèle 4 à 6 CV confirmé, le seuil devient 13,3 L/min en chauffage établi depuis 5 min ; en dehors (eau chaude, démarrage), il reste à 5 L/min. De même, 2,5 bar est plus strict que le maximum admissible de 3 bar : ce n’est qu’une observation.

## Contradictions et incertitudes

1. **Bas débit, 4 à 6 CV** : le manuel de service donne 0,8 m³/h (13,3 L/min) ; le catalogue (p.196) et le manuel de l’ancienne génération NWE donnent 12 L/min (0,72 m³/h). La valeur retenue est celle du manuel de service, propre aux NW1E.
2. **Bas débit, 8 et 10 CV** : 1,5 m³/h (SM p.724) contre 20 L/min, soit 1,2 m³/h (TC p.196). Aucune valeur appliquée.
3. Le seuil de protection (0,8 m³/h) et le débit minimal de fonctionnement (1,1 m³/h en 5 CV) sont deux choses différentes.
4. **Température extérieure minimale en chauffage** : -20 °C (TC p.64) contre -25 °C (TC p.65-66).
5. **Alarme 80** : 1 minute (IOM p.155) contre 90 s (SM p.732).
6. **Alarme 75** : la page de l’alarme (SM p.728) ne cite que l’eau d’entrée ; le tableau des protections (p.39) cite l’entrée ou la sortie. Elle manque aussi au tableau S / S Combi de l’IOM.
7. **Thermostats de la résistance** : les libellés 75 / 90 °C diffèrent entre les tableaux S et S Combi du catalogue.
8. **Code 19** : sonde de sortie d’échangeur sur S et S Combi ; un autre tableau générique des groupes extérieurs le donne au moteur de ventilateur intérieur.
9. Aucun document trouvé ne fixe de limite de cycles courts, de nombre de démarrages par heure, de fréquence ou de durée de dégivrage, ni de COP attendu.
10. Le code de puissance envoyé par CSNet est interprété comme des huitièmes de cheval : c’est une hypothèse, non vérifiée sur une unité réelle. La taille proposée reste « probable ».

## À vérifier sur la plaque signalétique

Les seuils d’un modèle ne s’appliquent qu’une fois le modèle **confirmé** par l’utilisateur.

1. Référence de l’unité intérieure : `RWD-x.0NW1E-220S` (S Combi) ou `RWM-x.0N1E` (S). Une référence finissant par `NWE` désigne l’ancienne génération ; `RW1E` ou `R1E`, une machine R32 : dans les deux cas, garder le profil générique.
2. Référence du groupe extérieur : `RAS-xWHVNPE` (monophasé) ou `RAS-xWHNPE` (triphasé).
3. Fluide frigorigène inscrit : R410A.

CSNet indique la famille (S ou S Combi), mais ni la génération ni, avec certitude, la puissance.
