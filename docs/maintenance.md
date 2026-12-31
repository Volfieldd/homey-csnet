# Maintenance prédictive : fonctionnement, seuils, exploitation

L'application ne fait que lire CSNet Manager pour la supervision et le rapport : elle n'y change aucun réglage, n'acquitte aucune protection et n'envoie rien ailleurs. Les chiffres constructeur et leur origine sont dans [manufacturer-references.md](manufacturer-references.md).

Cette page décrit la version 0.4.0.

## Paramètres

Réglages de l'application (page « Maintenance et diagnostic ») :

| Réglage | Valeurs | Défaut |
|---|---|---|
| Conserver un relevé par minute (journal) | oui / non | non |
| Jours de relevés par minute | 7 à 400 | 90 |
| Jours d'historique long (synthèses 15 min et journalières) | 7 à 400 | 400 |
| Jours d'interventions conservées | 400 à 3650, vide = toutes | toutes |
| Modèle de la pompe, par unité (« confirmé » après lecture de la plaque) | profils de `lib/manufacturer/profiles.ts` | générique |
| Date du dernier entretien, par unité | date | aucune |
| Intervalle de lecture de CSNet | 1, 2, 5 ou 10 min | 1 min |

Réglages de l'appareil « Pompe à chaleur » (surveillance). Chaque famille de contrôles s'active ou non ; un contrôle désactivé disparaît sans notification de fin.

| Réglage (identifiant) | Défaut | Plage |
|---|---|---|
| Notifier dans la timeline (`health_notify`) | oui | |
| Notifier aussi les points pour le prochain entretien (`health_notify_maintenance`) | non | |
| Pression minimale / maximale, bar (`health_pressure_min`, `_max`) | 1 / 2,5 | 0,1 à 3 / 1 à 4 |
| Chute de pression, bar (`health_pressure_drop`) | 0,2 | 0,05 à 2 |
| Débit minimal, L/min (`health_flow_min`) | 5 | 0 à 100 |
| Démarrages maximum par heure (`health_starts_per_hour`) | 6 | 1 à 60 |
| Cycles courts : démarrages par heure (`health_cycles_starts`) | 4 | 2 à 20 |
| Cycles courts : durée médiane de marche, min (`health_cycles_minutes`) | 10 | 1 à 60 |
| Cycles courts : jours avant un avertissement, sur 14 (`health_cycles_days`) | 3 | 1 à 14 |
| Température de refoulement maximale, °C (`health_discharge_max`) | 100 | 60 à 130 |
| Appoint inutile au-dessus de, °C extérieurs (`health_backup_outdoor`) | 5 | -20 à 20 |
| Manque de fluide, expérimental (`health_refrigerant`) | non | |

## Journal, historique, conservation

- **Journal** : un fichier CSV par jour, une ligne par lecture et par pompe. Valeur inconnue = case vide, jamais 0 ; booléens 0 ou 1. Heures en UTC, séparateur `;`.
- **Historique long** : synthèses par 15 minutes (min, moyenne, max) et une synthèse par jour terminé. Alimenté quand le journal est activé.
- **Événements** : 400 jours après la dernière observation, 300 au plus par pompe (1 Mio en tout). **Interventions** : les 1000 dernières ; une purge par âge n'a lieu que si une durée est choisie (400 à 3650 jours). **Changements observés** (vitesse de pompe, courbe de chauffe, seuils) : 400 jours, 1000 au plus par pompe ; la page affiche les 100 derniers. Événements, interventions, modèle et changements sont des réglages de l'application, tenus journal activé ou non.
- **Limites de taille** : 256 Mo de journal, 200 Mo d'historique, toutes pompes. Quand une limite est atteinte, les jours les plus anciens partent avant la durée demandée (jamais le jour en cours).
- Les fichiers sont dans un dossier de `/userdata/` au nom impossible à deviner, car Homey les sert sans authentification. Ne pas partager l'adresse d'un fichier.
- **Supprimer toutes les données de maintenance** efface le journal, l'historique, les événements, les interventions, les changements observés et la mémoire de surveillance des appareils. Les modèles confirmés et les durées de conservation restent. L'ancien bouton **Supprimer tous les relevés** efface désormais le journal **et** l'historique long.

## Colonnes du journal

Les 28 colonnes de la version 0.3.0 gardent leur nom et leur ordre :

`time`, `unit`, `last_contact`, `phase`, `compressor`, `compressor_hz`, `compressor_a`, `water_out`, `water_in`, `water_target`, `flow_l_min`, `pump_speed`, `outdoor`, `defrost`, `heat_kw`, `backup_heater`, `dhw_heater`, `c1_status`, `c1_temperature`, `c1_target`, `c2_status`, `c2_temperature`, `c2_target`, `dhw_status`, `dhw_temperature`, `dhw_target`, `dhw_boost`, `alarm_code`

Colonnes ajoutées à la suite :

`schema_version`, `water_pressure_bar`, `exchanger_out`, `discharge_temperature`, `evaporator_temperature`, `gas_temperature`, `liquid_temperature`, `discharge_pressure_bar`, `suction_pressure_bar`, `pump_running`, `cooling`, `electric_power_kw`, `electric_power_source` (`estimated`), `heat_power_source` (`calculated`), `electricity_total_kwh`, `heat_total_kwh`, `electricity_today_kwh`, `heat_today_kwh`, `electricity_month_kwh`, `heat_month_kwh`, `cop_month`, `cop_year`, `outdoor_average`, `dhw_temperature_top`, `dhw_temperature_bottom`, `dhw_antilegionella`, `heating_curve`, `operating_mode`, `alarm_text`, `data_quality` (`ok`, `carried_over`, `silent`), `acquisition_timestamp`

Une colonne reste vide quand l'unité ou CSNet ne donne pas la valeur.

Colonnes demandées et non créées, faute de donnée correspondante dans ce que l'application reçoit de CSNet Manager :

| Colonne demandée | Pourquoi elle manque |
|---|---|
| `pump_requested` | l'état et la vitesse effective de la pompe sont transmis, pas la demande |
| `pump_configured_speed` | seule la vitesse effective est transmise ; aucune consigne n'en est déduite |
| `protection_code` | aucun code d'arrêt ou de protection distinct du code d'alarme |
| `source_timestamp` | pas d'horodatage par mesure ; `last_contact` (dernier contact avec l'unité) et `acquisition_timestamp` (lecture de la liste des unités) en tiennent lieu |
| `alarm_unit` | un seul code d'alarme par unité intérieure, identifiée par `unit` |
| `compressor_running` | c'est la colonne `compressor`, conservée sous son nom |

## Alertes et événements

Niveaux :

| Niveau | Sens | Effet |
|---|---|---|
| 1 | intervention rapide : alarmes de l'unité avec arrêt de protection ou défaut électrique ou frigorifique confirmé, soit les codes de gravité critique du dictionnaire et les 75 et 76 (02, 10, 26, 45, 47, 48, 61, 62, 70, 72, 75, 76, 79, 80, 81, 83, 84, 100, 238) | alarme de l'appareil, timeline |
| 2 | règle de l'application : anomalie à contrôler | état « Problème », alarme de l'appareil, timeline |
| 2 | les autres alarmes de l'unité | alarme de l'appareil, timeline |
| 3 | à voir à l'entretien | état « À surveiller » ; timeline seulement avec « Notifier aussi les points pour le prochain entretien » |
| 4 | observation | liste des événements seulement : ni état, ni widget, ni carte Flow, ni timeline |

La timeline reste coupée si « Notifier dans la timeline » est désactivé. La carte Flow « Un problème a été détecté » se déclenche pour les règles de surveillance des niveaux 2 et 3, quel que soit ce réglage, et à nouveau quand un niveau monte. Une anomalie qui oscille autour de son seuil ne la relance pas (pas avant 24 h au même niveau) ; la carte « Le problème est terminé » attend 15 minutes sans retour. Ce qui a été annoncé terminé puis revient et dure 1 h est annoncé de nouveau. Une nouvelle chute de pression (ou un nouvel épisode confirmé) survenant pendant qu'une répétition attend le prochain entretien relance la carte et la notification, 24 h au moins après la précédente. Les alarmes de l'unité ne changent pas l'état de surveillance et gardent leurs cartes d'alarme. Dans la timeline, une fin n'est écrite que si l'ouverture l'a été.

États d'un événement : candidat, actif, acquitté, résolu, non concluant. Un candidat est une anomalie dans son délai de confirmation : il n'est ni notifié, ni compté dans l'état, ni repris dans le rapport, et ne reçoit ni commentaire ni intervention ; confirmé, il devient actif en gardant sa première observation, sinon il est supprimé. Un délai seulement suspendu (dégivrage, valeur absente) le conserve. La durée observée et la médiane ne comptent que les relevés qui montrent encore l'anomalie, pas l'hystérésis ni le délai de fin. Sans lecture fraîche pendant 6 h, un événement ouvert devient non concluant : l'absence de données ne résout jamais rien. Le même fait qui revient moins de 7 jours après la fin ajoute un épisode au même événement. Chaque événement garde : première et dernière observation, durée observée et durée calendaire, occurrences, valeur extrême, médiane, contexte, niveau, confiance, origine, cause possible, vérifications conseillées, date et critère de résolution, commentaire, interventions liées.

Les alarmes constructeur (code de l'unité) sont distinctes des règles de l'application : l'origine de chaque événement est indiquée. L'application ne déduit jamais un code d'alarme à partir des mesures.

## Seuils

Aucun seuil ci-dessous n'est une exigence Hitachi, sauf mention « constructeur ». Règles communes :

- rien n'est jugé sur une valeur absente, reportée ou vieille de plus de 10 minutes (sauf l'unité muette) ;
- aucune temporisation ne survit à un trou de lecture : plus de 95 s entre deux lectures à 1 min, ou plus de 1,5 intervalle + 5 s au-delà ;
- un redémarrage de l'application ne relance pas une alerte en cours ;
- « constructeur » suppose un modèle **confirmé** ; « heuristique » est un choix de l'application ; « statistique » compare l'installation à elle-même.

### Règles de la version 0.4.0

| Règle (niveau) | Pourquoi | Valeur et confirmation | Origine | Résolution | Réglable | Limites et exclusions |
|---|---|---|---|---|---|---|
| Unité muette (4, puis 2) | les valeurs affichées ne sont plus celles de la pompe | plus de 30 min sans nouvelles ; problème à 2 h | heuristique | nouvelles de 30 min au plus | activation | peut venir du cloud ou du Wi-Fi |
| Pression basse (2) | manque d'eau | sous 1 bar, pendant 60 s (deux lectures) | heuristique ; 1 bar est aussi le minimum admissible (TC p.128) | 1,05 bar pendant 5 min | 1 bar, activation | lecture CSNet arrondie |
| Pression haute (4) | vase d'expansion, remplissage trop fort | au-dessus de 2,5 bar pendant 10 min | heuristique | 2,45 bar pendant 10 min | 2,5 bar, activation | la dilatation est normale |
| Pression près de la soupape (2) | risque de décharge | 3 bar ou plus, signalé aussitôt ; confiance élevée après 1 min | constructeur avec modèle confirmé : soupape 3 bar (TC p.76, p.78) ; sinon heuristique | sous 2,95 bar pendant 10 min | activation (avec la pression) | |
| Chute de pression (4) | fuite, vase, purge | médiane des 10 dernières min sous la médiane des lectures comparables des 3 h d'au moins 0,2 bar ; 60 min de lectures comparables (eau à 3 K, pompe à 15 points, même mode, même état de pompe) | heuristique | remontée à moins de 0,1 bar (la moitié du seuil) de la référence, ou 1 h stable à 0,1 bar près dans la plage | 0,2 bar, activation | 5 min après un changement de mode ou de pompe ou un dégivrage exclues, comme les valeurs à plus de 0,3 bar de la médiane ; 2 épisodes en 7 jours : niveau 3 |
| Chute rapide (2) | à contrôler sans attendre ; ne prouve pas une fuite | 0,5 bar en 60 min (ou le seuil de chute s'il est plus grand) | heuristique | comme ci-dessus | non | une montée brève ne sert pas de point de départ |
| Circulation (2) | filtre, air, pompe | sous 5 L/min pompe en marche pendant 5 min | heuristique | débit revenu au-dessus du seuil | 5 L/min, activation | débit par pas d'environ 1,7 L/min ; sans état de pompe, c'est le compresseur qui compte |
| Protection bas débit (2), modèle 4 à 6 CV confirmé | l'unité s'arrête sur défaut de débit | en chauffage établi depuis 5 min, sous 13,3 L/min pendant 5 min | constructeur (SM p.39, p.724) pour le chiffre ; les durées sont propres à l'application | débit revenu au-dessus du seuil | non | jamais présenté comme l'alarme 70 |
| Débit nul (4, puis 2), tout modèle confirmé | pompe en marche sans aucun débit | observation aussitôt, problème à la lecture suivante | heuristique | débit revenu au-dessus du seuil | activation (avec la circulation) | hors eau chaude et dégivrage ; sans modèle confirmé, seule la règle des 5 min s'applique |
| Débit hors plage (4) | circuit à vérifier | hors des débits minimal et maximal du modèle confirmé, 5 min de chauffage établi, 5 min de confirmation | constructeur (TC p.128) | retour dans la plage | activation (avec la circulation) | jamais pendant l'eau chaude, le froid ou un dégivrage ; 3 épisodes sous le minimum en 7 jours : niveau 3 |
| Pas de chaleur (2) | compresseur sans effet | écart départ-retour sous 1 K pendant 45 min | heuristique | écart de 2 K | activation | hors froid, dégivrage et chauffe du ballon (la sonde de départ peut alors rester froide) |
| Chauffe lente (3) | puissance insuffisante | plus de 5 K sous la consigne pendant 120 min | heuristique | à 2 K de la consigne | activation | grand froid, relance |
| Ballon froid (3) | eau chaude non produite | 8 K sous la consigne pendant 6 h | heuristique | à 3 K de la consigne | activation | ballon éteint ou programmé exclu |
| Cycles courts (3) | usure du compresseur | plus de 6 démarrages sur une heure | heuristique | 4 ou moins pendant 15 min, avec 45 min comptées | 6, activation | eau chaude, froid et dégivrage non comptés ; invisible si la lecture est trop espacée |
| Cycles courts répétés (4, puis 3) | idem | 2 h de suite à 4 démarrages ou plus, marches médianes de 10 min au plus, au moins 6 marches (proportionnel au réglage des démarrages, dans la surveillance comme dans le rapport) ; niveau 3 après 3 jours sur 14 | heuristique | 15 min sans la condition ; au niveau 3, quand les 3 jours sur 14 ne sont plus atteints et que les démarrages sont retombés | démarrages, durée, jours | 50 min exploitables par heure ; une marche plus courte que l'intervalle de lecture n'est pas vue |
| Refoulement chaud (4) | compresseur sollicité | plus de 100 °C pendant 10 min | heuristique | 95 °C | 100 °C, activation | 3 épisodes en 7 jours : niveau 3 |
| Manque de fluide (3, expérimental) | indice indirect | refoulement 50 K au-dessus de l'eau et évaporateur 14 K sous l'air, après 15 min de marche, pendant 60 min | heuristique | sous 40 K ou sous 10 K | désactivé par défaut | dépend de la météo et de l'eau ; ne prouve rien |
| Dégivrage long (4) | évaporateur, sonde | plus de 15 min | heuristique | aucun dégivrage long pendant 3 h de suivi | activation | 3 épisodes en 7 jours : niveau 3 |
| Dégivrages fréquents (4) | givre anormal | plus de 4 en 2 h | heuristique | 2 ou moins en 2 h | activation | dépend de l'humidité, non transmise ; 3 épisodes en 7 jours : niveau 3 |
| Appoint électrique (3) | consommation | appoint en marche à 5 °C extérieurs ou plus pendant 60 min | heuristique | appoint arrêté, ou sous 3 °C | 5 °C, activation | relance et anti-légionelle possibles |
| Tendance de pression (3) | fuite lente | pente des pressions basses du jour d'au moins -0,01 bar/jour sur 14 jours, entre jours à température de retour proche du dernier (±3 K, 5 jours au moins), 0,1 bar de chute, minimum atteint sous 60 jours | statistique | pente au-dessus de -0,005 bar/jour | activation | repart après un appoint, une purge, le vase, un incident, des radiateurs, un entretien ou une pièce |
| Tendance de débit (3) | encrassement | à un même palier de vitesse de pompe (pas de 5 points), débit 20 % sous les jours précédents à ce palier (2 jours contre 7, 4 au moins, sur 30 jours ; 10 relevés par jour au palier) ; chauffage seulement, ni eau chaude, ni froid, ni dégivrage | statistique | moins de 10 % au même palier ; clos « non répété » si le palier n'a plus servi depuis 7 jours avec débit | activation | aucune proportionnalité débit-vitesse n'est supposée : un palier sans antériorité ne dit rien ; repart après une purge, un filtre, un équilibrage, un changement de vitesse, etc. |
| Tendance de COP (3) | rendement | COP du chauffage seul, 20 % sous des jours à température extérieure proche (±3 K, 4 au moins) et à besoin de chauffage comparable (×1,5 au plus), à au moins 10 kWh de chauffage | statistique | moins de 10 % | activation | confiance faible : consigne d'eau et appoint non appariés |

Une observation devenue point d'entretien par répétition (niveau 3) reste affichée jusqu'à 7 jours après le dernier épisode.

### Anciens et nouveaux seuils

Ancien : version 0.3.0 (`lib/health.ts` de `origin/main`). « Problème » et « À surveiller » y étaient les deux seuls degrés, et chacun allait dans la timeline. Les réglages de l'appareil déjà présents gardent leur identifiant et leur valeur.

| Contrôle | 0.3.0 : seuil, confirmation, degré, fin | 0.4.0 | Raison du changement |
|---|---|---|---|
| Unité muette | plus de 30 min, aussitôt, Problème ; fin à 30 min au plus | observation à 30 min, Problème à 2 h | une coupure courte du cloud ou du Wi-Fi n'est pas une panne |
| Pression basse | sous 1 bar 5 min, Problème ; fin à 1,05 bar | sous 1 bar 60 s ; fin à 1,05 bar pendant 5 min | signaler plus tôt, clore sans rebond |
| Pression haute | au-dessus de 2,5 bar 10 min, À surveiller ; fin à 2,45 bar | 2,5 bar : observation ; 3 bar : Problème aussitôt ; fin 10 min | la dilatation dépasse souvent 2,5 bar sans danger ; 3 bar est la soupape |
| Chute de pression | 0,2 bar sous la **plus haute** lecture comparable des 3 h, 10 min, Problème ; fin seulement près de cette référence | 0,2 bar sous la **médiane** : observation ; 0,5 bar en 1 h : Problème ; 2 épisodes en 7 jours : À surveiller ; fin aussi par 1 h stable | un pic isolé servait de référence et l'alerte pouvait durer sans fin |
| Circulation | sous 5 L/min 5 min, Problème ; fin à 5 L/min | idem, plus protection du modèle confirmé, débit nul, plage (observation), répétition | 5 L/min est très en dessous de la protection d'un 4 à 6 CV |
| Pas de chaleur | écart sous 1 K 45 min, Problème ; fin à 2 K | mêmes seuils ; attend pendant la chauffe du ballon | la sonde de départ du circuit peut alors rester froide |
| Chauffe lente | 5 K sous la consigne 120 min, À surveiller ; fin à 2 K | mêmes seuils ; attend pendant la chauffe du ballon | idem |
| Ballon froid | 8 K pendant 6 h, À surveiller ; fin à 3 K | inchangé | |
| Cycles courts | plus de 6 démarrages par heure, À surveiller ; fin avec 45 min comptées sans dépassement | même déclenchement ; fin à 4 ou moins pendant 15 min ; règle « cycles courts répétés » en plus | 6 min de marche et 6 min d'arrêt (5 démarrages par heure) n'étaient pas vus |
| Refoulement chaud | plus de 100 °C 10 min, À surveiller ; fin à 95 °C | observation ; À surveiller à 3 épisodes en 7 jours | un épisode isolé n'est pas un point d'entretien |
| Manque de fluide | 50 K et 14 K, 60 min, À surveiller, désactivé ; fin sous 40 ou 10 K | inchangé | |
| Dégivrage long | plus de 15 min, À surveiller ; fin sans dégivrage long depuis 3 h | observation ; À surveiller à 3 épisodes | idem refoulement |
| Dégivrages fréquents | plus de 4 en 2 h, À surveiller ; fin à 2 ou moins | observation ; À surveiller à 3 épisodes | dépend du temps qu'il fait |
| Appoint électrique | dès 5 °C pendant 60 min, À surveiller ; fin arrêté ou sous 3 °C | inchangé | |
| Tendances de pression, débit, COP | seuils ci-dessus, À surveiller | mêmes seuils ; pression à température de retour proche ; COP du chauffage seul ; repartent après une intervention déclarée | une eau plus froide passait pour une fuite, et l'eau chaude du printemps pour une baisse de rendement ; une référence d'avant travaux n'est plus comparable |

### Dans le rapport

Une priorité de pression demande au moins deux lectures hors des limites du modèle confirmé (1,0 et 3,0 bar, TC p.128) ; le débit n'est jugé qu'en chauffage établi (pompe et compresseur depuis 5 min) ; le lien entre pression et température d'eau n'est avancé que sur les variations d'une même journée. Qualité des données d'une mesure : élevée à partir de 90 % de couverture, partielle à partir de 50 %, insuffisante en dessous, indisponible sans lecture.

## Références constructeur utilisées

Pages imprimées. TC : TCGB0146 rev.1 (12/2022). IOM : PMML0575 rev.1 (09/2021). SM : SMGB0146 rev.0 (12/2022). La liste complète, les réserves et les contradictions sont dans [manufacturer-references.md](manufacturer-references.md). Valeurs chiffrées pour le S Combi 5 CV quand elles dépendent du modèle.

| Chiffre | Valeur | Document, page | Emploi |
|---|---|---|---|
| Pression d'eau admissible | 1,0 à 3,0 bar | TC p.128 | lignes et dépassements du rapport |
| Pression souhaitée à l'entretien | 1,5 à 2,0 bar | IOM p.160 | bande des graphiques du rapport |
| Soupape de sécurité chauffage | 3 bar | TC p.76 (S), p.78 (S Combi) | pression près de la soupape |
| Débit minimal et maximal | 18,3 à 46,7 L/min | TC p.128 | débit hors plage, rapport, motifs d'arrêt |
| Protection bas débit (4 à 6 CV) | 13,3 L/min | SM p.39, p.724 | circulation en chauffage établi |
| Puissance nominale | 14 kW | TC p.36 | identité du rapport |
| Alarmes 83 et 84 | 0,5 bar 60 s ; 3,7 bar | IOM p.155, SM p.733 | textes des alarmes ; aucune règle n'en déduit un code |
| Autres alarmes | voir le dictionnaire | IOM p.154-158 et IOM rev.2 p.315, SM | libellé, conséquence, contrôles, gravité documentaire |
| Entretien annuel | 1 fois par an | IOM p.160 | fiche d'intervention |

## Rapport

Résumé (2 pages, 3 avec de longues notes) ou détaillé (sections au choix ; sur le jeu d'exemple complet de 90 jours, 12 pages en français et en anglais, 13 en néerlandais et en allemand, sans plafond). Aperçu, PDF, CSV des événements, CSV des données (lectures jusqu'à 8 jours, synthèses 15 min jusqu'à 92 jours, horaires au-delà ; totaux journaliers sur la première ligne de chaque jour). Les CSV du rapport suivent la langue : point-virgule et virgule décimale en français, néerlandais et allemand ; virgule et point en anglais et pour les langues non prises en charge (même règle pour les nombres de la courbe de chauffe affichée). Le journal, lui, garde `;` et le point dans toutes les langues. Les noms de fichiers sont `CSNET_<préfixe>_<modèle>_<début>_<fin>` avec l'extension, et les CSV se terminent par le nom de leur contenu ; préfixe et suffixes suivent la langue (`Maintenance`, `events`, `data` en anglais ; `Maintenance`, `evenements`, `donnees` en français ; `Onderhoud`, `gebeurtenissen`, `gegevens` en néerlandais ; `Wartung`, `ereignisse`, `daten` en allemand).

Tant que le modèle n'est pas confirmé, le rapport écrit « Probablement … » (ou la gamme, « puissance à choisir ») : aucun chiffre constructeur n'est alors appliqué. La confirmation demande d'avoir lu la plaque. Le pied de page porte la version de l'application, du moteur d'analyse et des profils. Le nom de l'appareil, les identifiants et les comptes n'y figurent pas ; les notes saisies y figurent telles quelles. Le rapport est construit en mémoire et gardé 10 minutes (deux au plus), sans fichier écrit.

Graphiques des annexes : au-delà de 10 jours, une valeur par jour (médiane) ; la bande minimum-maximum n'est tracée que sur une courbe seule, et les températures et pressions frigorifiques ont un graphique chacune. Pour que les arrêts ne noient pas les courbes, ne sont lus que : les relevés compresseur en marche pour le circuit frigorifique, l'intensité et la fréquence ; en plus hors eau chaude et dégivrage pour les températures d'eau ; le chauffage établi pour le delta T et la puissance calculée (à toute durée) ; hors eau chaude pour le débit et la vitesse de pompe. Chaque graphique concerné le dit. Le CSV des données garde toutes les lectures, sans ce tri.

Énergie : un jour dont les compteurs n'ont pas été lus dans sa dernière heure, aujourd'hui compris, est écarté des totaux et du COP, et le rapport en donne le nombre.

Comparaisons (rapport détaillé) : deux périodes, avant et après une intervention, deux vitesses de pompe observées, deux changements de réglage déclarés. La comparaison de deux « profils d'exploitation » n'existe pas : CSNet Manager n'en transmet pas. Deux heures exploitables au moins par côté.

## Architecture

| Dossier | Rôle |
|---|---|
| `lib/health.ts`, `lib/trends.ts` | règles de surveillance (fonctions pures) |
| `lib/monitoring/` | événements, interventions, qualité des données |
| `lib/journal.ts`, `lib/history/` | journal, synthèses 15 min, conservation |
| `lib/analytics/` | phases, compresseur, hydraulique, thermique, énergie, eau chaude, dégivrage, comparaison |
| `lib/manufacturer/` | profils, références, codes d'alarme |
| `lib/maintenance/` | stockage, synthèses de nuit, routes de la page de réglages |
| `lib/report/` | collecte, modèle du rapport, graphiques, PDF, HTML, CSV (sans dépendance ajoutée) |
| `settings/` | page de réglages (scripts classiques, texte écrit par `textContent`, aperçu dans une iframe sans scripts) |

## Plan de tests

Automatiques : `npm run check` (style, types, tests avec données synthétiques, validation Homey au niveau « publish »). Rendu à l'œil : `node --import tsx scripts/render-examples.ts <dossier>` pour les PDF, `node --import tsx scripts/preview-settings.ts` pour la page de réglages.

Exemples produits par le moteur à partir de données synthétiques : [synthétique](examples/CSNET_Maintenance_exemple_synthetique.pdf), [détaillé](examples/CSNET_Maintenance_exemple_detaille.pdf).

## À valider sur la pompe à chaleur

Rien de ceci n'a été fait avec du matériel.

1. Référence sur la plaque (génération NW1E ou non), puis confirmation du modèle.
2. Pression et débit CSNet comparés au manomètre et à la télécommande ; pas de mesure du débit.
3. Marche et arrêt du compresseur, dégivrage, eau chaude : comparer le journal à ce qu'on observe.
4. Codes d'alarme et libellés affichés par la télécommande.
5. Vitesse de pompe et courbes de chauffe transmises ; taille proposée d'après le code de puissance.
6. Sens des sondes : départ, retour, sortie d'échangeur.
7. Compteurs d'énergie CSNet face à un compteur électrique.
8. Taille réelle du journal après une semaine.
9. Mémoire et durée d'un rapport de 90 jours et d'un an sur la box Homey ; aperçu, téléchargement et partage dans l'application mobile.
10. Après deux semaines : seuils par défaut face aux valeurs habituelles de l'installation.

## Performances et occupation disque mesurées

Tout est mesuré sur un Mac (Apple M1 Pro, Node.js 26), avec des données synthétiques. **Rien n'est mesuré sur Homey**, dont le processeur est bien plus lent.

Rapport détaillé (collecte, PDF et HTML), lu dans de vrais fichiers de journal et d'historique, synthèses journalières déjà faites, tas limité à 48 Mo. La machine était très chargée par d'autres tâches ; deux séries :

| Période | Durée | Temps processeur | Mémoire du processus au plus | PDF | Pages |
|---|---|---|---|---|---|
| 30 jours | 4,1 à 4,9 s | 4,2 à 4,4 s | 167 à 177 Mo | 211 ko | 11 |
| 90 jours | 12 s | 11 s | 172 à 174 Mo | 225 ko | 11 |
| 1 an (90 jours de journal) | 17 à 26 s | 16 à 19 s | 172 à 176 Mo | 183 ko | 12 |

La mémoire inclut Node.js et `tsx`. Les nombres de pages et les tailles de ce tableau ont été relevés avant le resserrement de la mise en page. Une série antérieure, notée sur le même modèle de Mac, donnait des durées trois à quatre fois plus courtes (1,1 ; 3,5 ; 3,9 s) : la charge de la machine n'était pas contrôlée.

Occupation disque par pompe et par jour, lecture toutes les minutes :

| Données | Jeu de `test/history.test.ts` (colonnes remplies) | Estimation affichée par l'application |
|---|---|---|
| Journal | 596 ko | 600 ko |
| Synthèses 15 min | 80 ko | 85 ko |
| Synthèse journalière | 14 ko | 20 ko |

Avec les durées par défaut : 54 Mo de journal (90 jours) et 42 Mo d'historique (400 jours) dans l'estimation. À 400 jours de journal, environ 230 Mo pour une pompe, près de la limite de 256 Mo. Le jeu synthétique des mesures ci-dessus, moins rempli, occupait 32 Mo pour 90 jours de journal et 28 Mo pour un an d'historique.

## Migration depuis 0.2.1 ou 0.3.0

La 0.3.0 n'a pas été publiée sur la boutique : ses utilisateurs passent de la 0.2.1 à la 0.4.0. Aucun réglage, aucune capacité et aucune carte Flow de la 0.2.1 n'est retiré. Les points sur le journal ne concernent que la 0.3.0 : la 0.2.1 n'en avait pas, et il reste désactivé tant qu'on ne l'active pas.

L'installation de la nouvelle version suffit. Ce qui se passe :

- Le journal garde ses 28 premières colonnes. Le jour de la mise à jour, la suite du jour va dans `AAAA-MM-JJ.v2.csv` ; l'export réunit les deux.
- Si le journal est activé, les anciens jours sont résumés une fois dans l'historique long (au démarrage, en tâche de fond).
- La conservation fixe de 90 jours devient un réglage (90 par défaut).
- La tendance de débit repart de zéro : les jours déjà résumés ne gardaient qu'un débit ramené à pleine vitesse, et une alerte de tendance de débit en cours n'est pas reprise.
- Les tendances de pression et de COP repartent aussi de zéro : les jours déjà résumés n'ont ni la température de l'eau, ni l'énergie du chauffage seul. Une alerte de tendance de pression en cours reste affichée jusqu'à ce que 5 nouveaux jours la confirment ou la terminent ; une alerte de COP se termine à la mise à jour.
- Les problèmes en cours sont repris : « Problème » au niveau 2, « À surveiller » au niveau 3. Ceux dont le contrôle n'est plus qu'une observation se terminent selon le critère de celle-ci (pression haute : retour sous le maximum réglé).
- Les seuils réglés et les cartes Flow existantes sont conservés ; les nouveaux réglages prennent leur défaut.

À annoncer à l'utilisateur, car le comportement change : la pression au-dessus de 2,5 bar, une chute de 0,2 bar, un refoulement chaud, un dégivrage long ou fréquent et une unité muette depuis moins de 2 h ne déclenchent plus ni état, ni Flow, ni timeline. Les points « À surveiller » ne vont dans la timeline qu'avec le nouveau réglage. Les alarmes de l'unité y sont désormais écrites.

## Déploiement

1. `npm run check` (inclut `homey app validate --level publish`).
2. Exporter les jours de journal à garder.
3. Installation d'essai (`homey app install`), seulement sur décision du propriétaire.
4. Parcourir la liste « À valider ».
5. Publication ([publishing.md](publishing.md)).

## Retour arrière vers 0.3.0

Réinstaller la version précédente (`homey app install` depuis son code). **Faire les exports avant.**

1. **Exporter le journal.** Au démarrage, 0.3.0 supprime les fichiers `AAAA-MM-JJ.csv` de plus de 90 jours, même si une durée plus longue avait été choisie, et même journal désactivé.
2. **Exporter les jours en deux fichiers** (au moins le jour de la mise à jour vers 0.4.0). 0.3.0 ne voit pas les fichiers `.v2.csv` et suivants : elle ne les liste pas, ne les exporte pas et ne les purge pas. Son bouton « Supprimer tous les relevés » efface, lui, tout le dossier du journal.
3. **Jour du retour** : 0.3.0 ajoute ses lignes de 28 colonnes à la fin du fichier du jour. Si ce fichier a l'en-tête long (jour commencé par 0.4.0), ces lignes restent dans le fichier mais 0.4.0 les ignorera après une nouvelle mise à jour.
4. 0.3.0 ignore les nouveaux réglages de l'application (conservation, modèles, événements, interventions) et le dossier d'historique : ils restent sur Homey. Pour les effacer, utiliser **Supprimer toutes les données de maintenance** avant de revenir en arrière ; cela efface aussi le journal.
5. La mémoire des appareils est relue en partie : les problèmes en cours reprennent avec la gravité de 0.3.0, et peuvent donc changer de degré. Les nouveaux réglages d'appareil sont ignorés.
6. Vérifier ensuite les réglages de surveillance et les Flows.

Après une nouvelle mise à jour vers 0.4.0, l'import initial du journal n'est pas refait ; les jours terminés depuis la dernière synthèse sont résumés comme d'habitude.

## Limites et demandes non satisfaites

Rapport et présentation :

- Le rapport détaillé complet fait 12 à 13 pages sur le jeu d'exemple ; la demande visait 6 à 10. Aller plus bas demanderait de retirer des informations ou de rendre les graphiques illisibles ; choisir moins de sections le raccourcit.
- Le PDF n'est pas balisé (titres, listes et tableaux sans structure pour un lecteur d'écran) : l'aperçu HTML, lui, est structuré.
- L'exemple de rapport PDF annoncé avec la demande n'était pas disponible : la mise en page suit sa description écrite, sans comparaison.
- Le delta T est présenté par température extérieure et consigne d'eau, pas par vitesse de pompe ni par fréquence du compresseur.
- La qualité des données n'est pas détaillée par mesure (points attendus, reçus, périmés, interruptions) : chaque graphique donne sa couverture, son nombre de points et sa résolution, l'aperçu une appréciation par mesure, et le rapport le nombre total de relevés périmés.
- Sur les graphiques de la période, seules les six dernières interventions sont repérées (le graphique dit combien manquent) ; les changements de réglage observés et le début et la fin des alarmes ne le sont que sur les extraits d'événements.
- Eau chaude : l'effet sur le chauffage (temps de chauffage perdu, baisse de la température d'eau et reprise) n'est pas mesuré.
- Le choix « 24 h » de la page de réglages couvre deux jours civils, la veille et aujourd'hui : le rapport se compte en jours entiers.
- Les valeurs des 15 minutes autour d'un arrêt servent à le classer ; elles ne sont ni conservées à part ni exportées.

Détection :

- Débit nul : observation immédiate et confirmation à la lecture suivante avec un modèle confirmé seulement (sinon après 5 min) ; la « demande de circulation » n'est pas connue, c'est la marche de la pompe qui compte.
- La tendance de débit ne compare que des jours au même palier de vitesse : après un changement de vitesse, elle se tait tant que le nouveau palier n'a pas d'antériorité, et un problème ouvert sur l'ancien palier est clos après 7 jours sans lui, sans que le débit ait été vu rétabli.
- La tendance de COP n'apparie que la température extérieure et le besoin de chauffage (pas la consigne d'eau, le mode, la pompe, la fréquence ni l'appoint).
- Le COP du rapport compte tous les usages, eau chaude comprise, et le rapport le dit : le journal et l'historique ne gardent pas l'énergie du chauffage à part. Celui de l'alerte de tendance ne compte que le chauffage : les deux peuvent différer.
- La tendance de pression ne dit rien tant que 5 jours à température de retour proche ne sont pas réunis : quelques jours sans surveillance après un changement net de température d'eau. L'alerte de chute de pression continue pendant ce temps.
- Dans le rapport, les cycles courts répétés sont comptés par heures d'horloge, la surveillance sur des heures glissantes : un épisode à cheval peut différer.
- Une lecture par minute au mieux : les protections de quelques dizaines de secondes et les cycles très courts échappent ; à 5 ou 10 min, les cycles sont mal vus.

Données :

- Pas d'import de l'historique Homey Insights.
- Aucun réglage pour le glycol : les puissances calculées supposent de l'eau, et la correction dépend du fluide et de sa concentration, que l'application ne connaît pas. Aucun pour la puissance des appoints : CSNet ne donne que marche ou arrêt et la puissance des étages n'est pas connue, donc aucune énergie d'appoint. Pas de compteur électrique dédié : lire un autre appareil Homey demanderait une autorisation supplémentaire, à décider.
- Pas d'énergie par phase ; appoint de secours et fonctionnement bivalent non distingués ; pas d'humidité ; confort et éco non distingués.
- Colonnes du journal manquantes : voir plus haut.

Matériel, sources, sécurité :

- Profils : Yutaki S Combi R410A 4 à 6 CV et S R410A 4 à 10 CV seulement ; pas de R32, S80, M ni H ; pas de seuil de protection bas débit en 8 et 10 CV.
- Le manuel de service n'a été lu qu'à travers un résumé automatique ; aucune copie officielle Hitachi.
- Le journal et l'historique sont servis par Homey sans authentification à qui connaît l'adresse : seul le nom aléatoire du dossier les protège. La demande jugeait cela insuffisant pour une nouvelle interface ; les nouvelles routes passent par l'API authentifiée.
- Aucune validation sur une pompe réelle, aucune mesure sur Homey.
