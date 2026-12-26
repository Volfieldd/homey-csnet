# Maintenance prédictive : fonctionnement, seuils, exploitation

L'application ne fait que lire CSNet Manager : elle ne change aucun réglage de la pompe à chaleur, n'acquitte aucune protection et n'envoie rien ailleurs. Les chiffres constructeur et leur origine sont dans [manufacturer-references.md](manufacturer-references.md).

## Paramètres

Réglages de l'application (page « Maintenance et diagnostic ») :

| Réglage | Valeurs | Défaut |
|---|---|---|
| Conserver un relevé par minute (journal) | oui / non | non |
| Jours de relevés par minute | 7 à 400 | 90 |
| Jours d'historique long (synthèses 15 min et journalières) | 7 à 400 | 400 |
| Modèle de la pompe (« confirmé » après lecture de la plaque) | profils de `lib/manufacturer/profiles.ts` | générique |
| Date du dernier entretien | date | aucune |
| Intervalle de lecture de CSNet | 1, 2, 5 ou 10 min | 1 min |

Réglages de l'appareil « Pompe à chaleur » (surveillance) : chaque contrôle s'active ou non ; pression basse et haute, chute de pression, débit minimal, démarrages par heure, température de refoulement, température extérieure au-delà de laquelle l'appoint n'est pas attendu, seuils des cycles courts répétés.

## Journal, historique, conservation

- **Journal** : un fichier CSV par jour, une ligne par lecture et par pompe. Valeur inconnue = case vide, jamais 0. Heures en UTC, séparateur `;`.
- **Historique long** : synthèses par 15 minutes (min, moyenne, max) et une synthèse par jour terminé. Disponible quand le journal est activé.
- **Événements, interventions, modèle, changements de réglage observés** : réglages de l'application, journal activé ou non.
- **Occupation estimée par pompe** (lectures synthétiques, toutes colonnes remplies) : environ 600 ko par jour de journal, 85 ko par jour de synthèses 15 min, 20 ko par synthèse journalière. Avec les durées par défaut : 54 Mo de journal et 42 Mo d'historique.
- **Limites de taille** : 256 Mo de journal, 200 Mo d'historique. Quand une limite est atteinte, les jours les plus anciens partent avant la durée demandée (jamais le jour en cours).
- Les fichiers sont dans un dossier de `/userdata/` au nom impossible à deviner, car Homey les sert sans authentification. Ne pas partager l'adresse d'un fichier.

## Alertes et événements

Niveaux : 1 intervention rapide (alarmes de l'unité seulement), 2 anomalie à vérifier, 3 à voir à l'entretien, 4 observation (historique seulement, sans alerte).

États d'un événement : candidat, actif, acquitté, résolu, non concluant. Sans lecture fraîche pendant 6 h, un événement ouvert devient non concluant : l'absence de données ne résout jamais rien. Le même fait qui revient moins de 7 jours après la fin ajoute un épisode au même événement. Chaque événement garde : première et dernière observation, durée observée et durée calendaire, occurrences, valeur extrême, médiane, contexte, niveau, confiance, origine, cause possible, vérifications conseillées, date et critère de résolution, commentaire, interventions liées.

Les alarmes constructeur (code de l'unité) sont distinctes des règles de l'application : l'origine de chaque événement est indiquée. L'application ne déduit jamais un code d'alarme à partir des mesures.

## Seuils

Aucun seuil ci-dessous n'est une exigence Hitachi, sauf mention « constructeur ». Rien n'est jugé sur une valeur absente, reportée ou vieille de plus de 10 minutes ; aucune temporisation ne survit à un trou de lecture (plus de 1,5 intervalle) ; un redémarrage de l'application ne relance pas une alerte en cours.

| Règle (niveau) | Pourquoi | Valeur et confirmation | Résolution | Réglable | Limites et exclusions |
|---|---|---|---|---|---|
| Unité muette (4, puis 2) | les valeurs affichées ne sont plus celles de la pompe | 30 min sans nouvelles ; perte après 2 h | nouvelles de 30 min au plus | activation | peut venir du cloud ou du Wi-Fi |
| Pression basse (2) | manque d'eau | sous 1 bar, deux lectures à 1 min au moins | 1,05 bar pendant 5 min | 1 bar | lecture CSNet arrondie |
| Pression haute (4) | vase d'expansion, remplissage trop fort | au-dessus de 2,5 bar pendant 10 min | 2,45 bar pendant 10 min | 2,5 bar | la dilatation est normale |
| Pression près de la soupape (2) | risque de décharge | 3 bar (ou soupape du modèle confirmé, constructeur) ; signalé aussitôt, confirmé 1 min après | sous le seuil moins 0,05 bar pendant 10 min | non | |
| Chute de pression (4) | fuite, vase, purge | médiane de 10 min sous la référence des 3 h de 0,2 bar ; 60 min de lectures comparables (eau à 3 K, pompe à 15 points, même mode) | remontée à moins de 0,1 bar de la référence, ou 1 h stable à 0,1 bar près dans la plage | 0,2 bar | 5 min après un changement de mode, de pompe ou un dégivrage exclues ; 2 épisodes en 7 jours : niveau 3 |
| Chute rapide (2) | fuite probable | 0,5 bar en 60 min | comme ci-dessus | non | |
| Circulation (2) | filtre, air, pompe | sous 5 L/min pompe en marche, 5 min ; avec modèle confirmé : protection constructeur (chauffage établi 5 min) et débit nul | débit revenu au-dessus du seuil | 5 L/min | débit par pas d’environ 1,7 L/min |
| Débit hors plage (4) | circuit à vérifier | minimum et maximum du modèle confirmé (constructeur), 5 min de chauffage établi | retour dans la plage | non | jamais pendant l’eau chaude, le froid ou un dégivrage ; 3 épisodes sous le minimum en 7 jours : niveau 3 |
| Pas de chaleur (2) | compresseur sans effet | écart départ-retour sous 1 K pendant 45 min | écart de 2 K | activation | hors froid et dégivrage |
| Chauffe lente (3) | puissance insuffisante | 5 K sous la consigne pendant 120 min | à 2 K de la consigne | activation | grand froid, relance |
| Ballon froid (3) | eau chaude non produite | 8 K sous la consigne pendant 6 h | à 3 K de la consigne | activation | ballon éteint ou programmé exclu |
| Cycles courts (3) | usure du compresseur | plus de 6 démarrages par heure | 4 ou moins pendant 15 min, 45 min comptées | 6 | eau chaude et dégivrage non comptés ; invisible si la lecture est trop espacée |
| Cycles courts répétés (4, puis 3) | idem | 2 h de suite à 4 démarrages ou plus, marches médianes de 10 min au plus, au moins 6 marches ; niveau 3 après 3 jours sur 14 | 15 min sans la condition | oui | un démarrage de moins d'une minute n'est pas vu |
| Refoulement chaud (4) | compresseur sollicité | plus de 100 °C pendant 10 min | 95 °C | 100 °C | 3 épisodes en 7 jours : niveau 3 |
| Manque de fluide (3, expérimental) | indice indirect | refoulement 50 K au-dessus de l'eau et évaporateur 14 K sous l'air, 15 min de marche puis 60 min | sous 40 K ou 10 K | désactivé par défaut | dépend de la météo et de l'eau ; ne prouve rien |
| Dégivrage long (4) | évaporateur, sonde | plus de 15 min | aucun dégivrage long pendant 3 h de suivi | activation | 3 épisodes en 7 jours : niveau 3 |
| Dégivrages fréquents (4) | givre anormal | plus de 4 en 2 h | 2 ou moins en 2 h | activation | dépend de l'humidité ; 3 épisodes : niveau 3 |
| Appoint électrique (3) | consommation | appoint en marche à 5 °C extérieurs ou plus pendant 60 min | appoint arrêté, ou sous 3 °C | 5 °C | relance et anti-légionelle possibles |
| Tendance de pression (3) | fuite lente | pente de -0,01 bar/jour sur 14 jours (5 au moins), chute de 0,1 bar, minimum atteint sous 60 jours | pente au-dessus de -0,005 bar/jour | activation | repart après une intervention (appoint, vase) |
| Tendance de débit (3) | encrassement | débit ramené à pleine vitesse 20 % sous la semaine précédente (2 jours contre 7) | moins de 10 % | activation | repart après un changement de pompe ou un nettoyage |
| Tendance de COP (3) | rendement | 20 % sous des jours à température extérieure proche (±3 K, 4 au moins) | moins de 10 % | activation | confiance faible : consigne d'eau, usage d'eau chaude |

Dans le rapport : une priorité de pression demande au moins deux lectures hors limites ; le débit n'est jugé qu'en chauffage établi (pompe et compresseur depuis 5 min) ; le lien entre pression et température d'eau n'est avancé que sur les variations d'une même journée. Qualité des données d'une mesure : élevée à partir de 90 % de couverture, partielle à partir de 50 %, insuffisante en dessous, indisponible sans lecture.

## Rapport

Résumé (2 pages, 3 avec de longues notes) ou détaillé (12 pages au plus, sections au choix). Aperçu, PDF, CSV des événements, CSV des données (lectures jusqu'à 8 jours, synthèses 15 min jusqu'à 92 jours, horaires au-delà ; totaux journaliers sur la première ligne de chaque jour). Le pied de page porte la version de l'application, du moteur d'analyse et des profils. Le nom de l'appareil, les identifiants et les comptes n'y figurent pas ; les notes saisies y figurent telles quelles.

Comparaisons (rapport détaillé) : deux périodes, avant et après une intervention, deux vitesses de pompe observées, deux changements de réglage déclarés. La comparaison de deux « profils d'exploitation » n'existe pas : CSNet Manager n'en transmet pas.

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

Automatiques : `npm run check` (types, style, tests avec données synthétiques). Rendu à l'œil : `node --import tsx scripts/render-examples.ts <dossier>` pour les PDF, `node --import tsx scripts/preview-settings.ts` pour la page de réglages.

Sur une unité réelle, à valider (rien de ceci n'a été fait avec du matériel) :

1. Référence sur la plaque, puis confirmation du modèle.
2. Pression et débit CSNet comparés au manomètre et à l'unité ; pas de mesure du débit.
3. Marche et arrêt du compresseur, dégivrage, eau chaude : comparer le journal à ce qu'on observe.
4. Codes d'alarme et libellés affichés par la télécommande.
5. Vitesse de pompe et courbes de chauffe transmises.
6. Taille réelle du journal après une semaine.
7. Mémoire et durée d'un rapport de 90 jours et d'un an sur la box Homey ; aperçu, téléchargement et partage dans l'application mobile.
8. Après deux semaines : seuils par défaut face aux valeurs habituelles de l'installation.

## Performances mesurées

Sur un Mac (Apple M1 Pro, Node.js 26, données synthétiques, rapport détaillé, PDF et HTML). Ce ne sont pas des mesures sur Homey, dont le processeur est bien plus lent.

| Période | Durée | Temps processeur | Mémoire du processus au plus (tas limité à 48 Mo) | PDF |
|---|---|---|---|---|
| 30 jours | 1,1 s | 1,6 s | non mesurée | 213 ko |
| 90 jours | 3,5 s | 5,3 s | 140 Mo | 230 ko |
| 1 an (90 jours de journal) | 3,9 s | 5,6 s | 133 Mo | 166 ko |

Sans limite de tas, le processus monte à environ 300 Mo (ramasse-miettes paresseux). La mémoire inclut Node.js et `tsx`. Elle est à vérifier sur la box (point 7 ci-dessus).

## Migration

Rien à faire : l'installation de la nouvelle version suffit.

- Le journal garde ses 28 premières colonnes ; les nouvelles sont ajoutées à la suite. Le jour de la mise à jour, la suite du jour va dans `AAAA-MM-JJ.v2.csv` ; l'export réunit les deux.
- Les anciens jours du journal sont résumés une fois dans l'historique long.
- Les problèmes en cours enregistrés par l'ancienne version sont repris avec leur niveau.
- Seuils et cartes Flow existants sont conservés.

## Déploiement et retour arrière

Déploiement : `npm run check`, puis `homey app validate --level publish`, puis installation d'essai (`homey app install`) seulement sur décision du propriétaire, puis publication ([publishing.md](publishing.md)).

Retour arrière : réinstaller la version précédente.

- Elle ignore les nouveaux réglages de l'application et le dossier d'historique, qui restent sur Homey. Pour les effacer, utiliser **Supprimer toutes les données de maintenance** avant de revenir en arrière.
- Elle n'exporte ni ne purge les fichiers `.v2.csv`.
- Le jour du retour, ses lignes courtes peuvent s'ajouter à un fichier à en-tête long : sauvegarder le journal avant.
- Vérifier ensuite les réglages de surveillance de l'appareil et les Flows.
