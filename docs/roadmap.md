# homey-csnet : plan d'action

Objectif : une app Homey (SDK v3, plateforme `local`), publiable sur le Homey App Store, qui pilote une PAC Hitachi Yutaki via le cloud CSNet Manager (module ATW-IOT-01). Elle doit gérer le chauffage multizone (C1/C2), l'eau chaude sanitaire (ECS) et exposer un maximum de métriques.

**Installation cible** : Homey Self-Hosted Server 13.6.0, **un seul circuit (C1) + ECS** à ce jour. Le code gère C2 dès le départ, mais les tests réels porteront sur C1 + ECS.

Référence : [mmornati/home-assistant-csnet-home](https://github.com/mmornati/home-assistant-csnet-home), sous licence **Apache 2.0**. On peut porter la logique en TypeScript à condition de conserver la licence, d'ajouter un fichier `NOTICE` qui crédite le projet d'origine et de signaler les fichiers modifiés.

---

## 0. Ce que l'état des lieux a montré

| Élément | Constat |
|---|---|
| Repo `Volfieldd/homey-csnet` | Format d'objets git **SHA-256** (le clone local doit être initialisé avec `--object-format=sha256`) |
| Node.js local | Réparé : Node 26 via Homebrew. Le CLI Homey exige Node ≥ 24 |
| Runtime des apps | **Node 22** sur toutes les plateformes Homey depuis la v12.9.0, d'où `compatibility: >=12.11.0` (12.11.0 est aussi le minimum de la capability `power_boost`) et un `tsconfig` basé sur `@tsconfig/node22` |
| Homey CLI | 4.6.4 installé (`npm i -g homey`) |
| Docker (OrbStack) | Installé mais arrêté. Nécessaire pour `homey app run` vers Homey Self-Hosted Server ; pas nécessaire pour `validate` |
| Plateforme | `"platforms": ["local"]` : couvre Homey Pro et Homey Self-Hosted Server. Cibler Homey Cloud imposerait l'abonnement payant *Homey Verified Developer* |
| API CSNet | Pas d'API publique : c'est du scraping de la web app `https://www.csnetmanager.com` (login par formulaire + CSRF, puis JSON). Hitachi peut la casser à tout moment |

### API CSNet (déduite du code HA)

| Usage | Endpoint |
|---|---|
| Login | `POST /login` (formulaire, cookie de session, `XSRF-TOKEN` / `_csrf`) |
| Zones (état, consignes, modes) | `GET /data/elements` |
| Données détaillées de l'unité (≈ 80 valeurs techniques) | `GET /data/installationdevices` |
| Énergie | `GET /data/power/indoors` |
| Installations | `GET /data/installations` |
| Alarmes | `GET /data/installationalarms`, `POST /data/deletemyspecificalarm` |
| **Toutes les écritures** | `POST /data/indoor/heat_setting` (form-urlencoded + `_csrf`) |

Zones : `1/5` = circuit C1 (régulation air/eau), `2/6` = circuit C2, `3` = ECS.
Champs d'écriture connus : `settingTempDHW`, `runStopDHW`, `boostDHW`, consignes C1/C2, on/off, mode chaud/froid, `ecocomfort`, mode silencieux, vitesse ventilo, température d'eau fixe.

### Écart identifié : anti-légionelle

Dans HA, l'anti-légionelle est **en lecture seule** : un statut (`antiLegionellaStatusDHW`) et une consigne (`antiLegionellaSettingDHW`). Aucune commande de déclenchement n'est implémentée. Il faut donc une phase de R&D : capturer les requêtes réseau de la web app CSNet Manager quand on lance le cycle (si l'interface le permet), puis reproduire l'appel. **Si la web app n'expose pas ce déclenchement, on ne pourra pas le faire.** Solution de repli : un « boost » ECS à 60-65 °C piloté par un Flow.

---

### Relevé de l'installation réelle (Phase 1, 15/12/2026)

| Donnée | Valeur relevée | Conséquence |
|---|---|---|
| `heatingStatus.unitModel` | `1` | D'après la table de HA, c'est une **Yutaki SC** (S Combi, ballon intégré), pas une S80 (`2`). À confirmer sur la plaque de l'unité |
| Zone C1 | `elementType 1` (régulation sur la température de la pièce), nommée « Thermostat Mobile » | Consigne en dixièmes de degré (`settingTempRoomZ1`), plage 11–35 °C, confort/éco disponible (`ecocomfort = 1`) |
| Zone ECS | `elementType 3`, consigne 54 °C, ballon à 50 °C | `dhwMax = 0`, donc la limite retombe sur 80 °C par défaut. Il faudra un réglage « consigne max ECS » |
| Boost ECS | `hasBoost = false` mais `doingBoost = true` | L'unité annonce ne pas avoir de boost alors qu'elle en exécute un : **le boost doit être proposé quoi que dise `hasBoost`** (même constat que l'option `always_offer_dhw_boost` de HA) |
| Anti-légionelle | `antiLegionellaStatusDHW = 0`, consigne 55 °C | Lecture OK, bilan de fin de cycle ; CSNet ne permet pas de le déclencher (vérifié par l'utilisateur), c'est le cycle de l'unité, réglé sur son contrôleur |
| Hydraulique | `waterFlow = 10`, `waterPressure = 63` | Selon HA : débit = valeur / 10 (1,0 m³/h), pression = valeur / 50 (1,26 bar) |
| Réponses | 112 champs `heatingStatus`, historique d'énergie disponible (`/data/power/indoors`) | Base de la Phase 3 |

Les réponses anonymisées sont dans `fixtures/raw/` (ignoré par git).

## 1. Architecture cible de l'app Homey

```
homey-csnet/
├── .homeycompose/            # app.json généré à partir de ces fragments (Homey Compose)
│   ├── app.json
│   ├── capabilities/         # capabilities personnalisées
│   └── flow/                 # cartes Flow (déclencheurs, conditions, actions)
├── lib/
│   ├── CsnetClient.ts        # login, CSRF, ré-authentification, backoff, file d'écritures sérialisée
│   ├── CsnetPoller.ts        # polling central partagé entre tous les devices (1 seul appel /elements par cycle)
│   ├── mappers/              # JSON CSNet → valeurs de capabilities
│   └── alarmCodes.ts         # table des codes d'alarme (portée depuis HA)
├── drivers/
│   ├── heating-zone/         # 1 device par circuit (C1, C2) : thermostat
│   ├── dhw/                  # 1 device ECS
│   └── heatpump-unit/        # 1 device « unité » : métriques, énergie, alarmes
├── locales/ (en, fr)
├── assets/ + images/         # icônes et images exigées par le Store
├── test/                     # tests unitaires sur fixtures JSON anonymisées
├── NOTICE, LICENSE (Apache-2.0), README.txt (texte du Store), CHANGELOG
└── .github/workflows/        # lint, tests, `homey app validate --level publish`
```

Choix techniques :
- **TypeScript** (gabarit officiel du CLI) avec `homey-api`/`homey` en SDK v3.
- **Un seul client CSNet par compte**, porté par `App` : un seul login et un seul polling, que les devices consultent. On évite ainsi de multiplier les sessions, que CSNet supporte mal.
- **Appairage** avec le gabarit `login_credentials`. Les identifiants vont dans les réglages de l'app, puis `list_devices` détecte les zones présentes (C1/C2/ECS selon ce que renvoie `/data/elements`).
- **Polling** toutes les 60 s par défaut (réglable), avec backoff exponentiel en cas d'échec. Après chaque écriture : relecture accélérée et mise à jour optimiste de l'interface.
- **Écritures sérialisées** et espacées, comme dans HA (`WRITE_SPACING_SECONDS`).
- `setUnavailable()` / `setAvailable()` selon l'état de la connexion cloud.

---

## 2. Correspondance fonctions → devices Homey

### Device « Zone de chauffage » (une instance par circuit C1, C2)
Classe `thermostat`.

| Fonction | Capability |
|---|---|
| Consigne | `target_temperature` (limites dynamiques : 8–35 °C pour l'air, 20–80 °C pour l'eau) |
| Température mesurée | `measure_temperature` |
| Marche / arrêt | `onoff` |
| Mode chaud / froid / auto | `thermostat_mode` (options filtrées selon `hasCooling`/`hasAuto`) |
| **Confort / Éco** | custom `csnet_preset` (enum) |
| Demande en cours (chauffe / repos) | custom `csnet_demand` (bool) |
| Mode silencieux | custom `csnet_silent` (bool, si supporté) |
| Température d'eau de départ / consigne d'eau | `measure_temperature.water_out`, `measure_temperature.water_set` |
| Loi d'eau / OTC | lecture (**fait**) ; la température d'eau fixe s'écrit par la consigne des circuits pilotés sur l'eau, le reste de la loi d'eau se règle sur l'unité |

### Device « Eau chaude sanitaire »
Classe `heater` (ou `thermostat`, à trancher à l'usage dans l'app Homey).

| Fonction | Capability |
|---|---|
| Consigne ECS (30–`dhwMax`, souvent 55–80 °C) | `target_temperature` |
| Température du ballon | `measure_temperature` |
| Marche / arrêt ECS | `onoff` (`runStopDHW`) |
| **Mode forcé / boost** | custom `csnet_dhw_boost` (bouton bascule, `boostDHW`) + action Flow |
| Mode éco / performance | custom `csnet_dhw_mode` (enum) |
| Anti-légionelle en cours | custom `csnet_antilegionella` (bool, lecture) |
| Consigne anti-légionelle | `measure_temperature.antilegionella` |
| **Déclencher l'anti-légionelle** | action Flow : *à valider en R&D (voir §0)* |
| Recirculation, résistance ECS | `alarm_generic`-like bool (lecture) |

### Device « Pompe à chaleur » (unité)
Classe `heatpump` (ou `other`). C'est le device des métriques.

| Famille | Capabilities |
|---|---|
| Températures | extérieure, départ/retour d'eau, refoulement, aspiration, évaporateur, liquide, gaz (`measure_temperature.*`) |
| Hydraulique | **débit** `measure_water` (L/min), pression d'eau `measure_pressure`, vitesse du circulateur, position de la vanne 3 voies |
| Compresseur | fréquence (Hz), intensité (A), capacité (%), état marche/dégivrage (`alarm_*` / bool) |
| Énergie | `measure_power` (instantané), `meter_power` (consommation), énergie thermique produite, **COP instantané** et **COP journalier** chauffage/ECS |
| Système | statut de fonctionnement, appoint électrique / chaudière, connexion cloud, version logicielle |
| Alarmes | `alarm_generic` + code et libellé (table portée depuis `alarm_codes.py`), déclencheur Flow « nouvelle alarme » |

Intégration **Homey Energy** : déclarer `energy.cumulative` et `meter_power` sur ce device pour qu'il apparaisse dans le tableau Énergie.

### Cartes Flow (première version)
- **Déclencheurs** : alarme apparue/disparue, boost ECS terminé, anti-légionelle démarré/terminé, dégivrage démarré, connexion cloud perdue.
- **Conditions** : zone en confort/éco, ECS en boost, PAC en dégivrage, compresseur en marche.
- **Actions** : régler le preset confort/éco, régler la consigne de zone ou d'ECS, activer ou désactiver le boost ECS, mode silencieux, acquitter une alarme, (anti-légionelle si l'appel est trouvé).

---

## 3. Phases

### Phase 0 : environnement et compte développeur *(toi + moi, ~1 h)*
1. ~~Réparer Node~~ : fait (Node 26).
2. **Compte développeur Homey** *(c'est toi qui le fais)* :
   1. Te connecter sur **https://tools.developer.homey.app** avec ton compte Athom/Homey habituel. Le compte développeur est rattaché au compte Homey ; il n'y a pas d'inscription séparée.
   2. Vérifier que ton Homey Self-Hosted Server apparaît dans les outils (même compte).
   3. Pour la publication : renseigner le profil développeur (nom public, e-mail de support) dans la section *Apps* du portail. La soumission se fait via `homey app publish`, puis le passage en *Test* puis *Live* se fait depuis ce portail, avec une relecture par Athom.
3. ~~Installer le CLI~~ : fait. **Reste `homey login`** (ouvre le navigateur, c'est toi qui te connectes), puis `homey select` pour choisir ton Homey Self-Hosted Server.
4. ~~Initialiser le projet~~ : fait, en reprenant le gabarit TypeScript de `homey app create` (Homey Compose, ESLint athom, `@types/homey`), avec `LICENSE` Apache-2.0, `NOTICE` et un workflow GitHub `validate`. `homey app validate --level debug` passe.
5. Démarrer OrbStack (Docker) avant le premier `homey app run`.

### Phase 1 : client CSNet + R&D API *(moi, avec ton compte CSNet en local)* — **client fait**
> Fait : `lib/csnet/` (connexion, ré-authentification, backoff, file d'ordres espacés, lectures, formulaires de commande), 37 tests sur un faux serveur CSNet et sur des réponses réelles anonymisées, script `npm run probe`. Reste : la R&D sur l'anti-légionelle.

1. Port de `api.py` vers `lib/CsnetClient.ts` : login, CSRF, détection de session expirée, ré-authentification, backoff, écritures sérialisées.
2. Petit script CLI de diagnostic (`npm run probe`) qui se connecte et **enregistre des fixtures JSON anonymisées** de *ta* Yutaki. Cela permet de voir exactement quels champs ton modèle renvoie.
3. **R&D anti-légionelle** : tu ouvres CSNet Manager dans le navigateur intégré et tu lances le cycle (ou tu me montres où il se trouve dans l'interface). Je capture la requête et on décide si on l'intègre.
4. Tests unitaires du client et des mappers sur ces fixtures.

> Les identifiants CSNet restent chez toi : fichier `.env` ignoré par git en local, puis réglages chiffrés de l'app sur la Homey. Ils ne sont jamais commités.

### Phase 2 : MVP Homey *(chauffage + ECS)* — **fait, essayé sur la vraie PAC le 15/12/2026**
- Drivers `heating-zone` et `dhw`, appairage, polling central.
- Consignes, on/off, confort/éco, boost ECS, modes ECS.
- `homey app run` sur ton Homey Self-Hosted Server, tests réels sur ta PAC.
- **Jalon** : piloter le chauffage et l'ECS depuis l'app Homey et depuis des Flows.

### Phase 3 : métriques et énergie — **fait** (reste : libellés des codes d'alarme, capabilities ajoutées selon les données présentes)
- Driver `heatpump` : tous les capteurs disponibles sur ta Yutaki. Chaque capability n'est ajoutée que si la donnée existe (`addCapability`/`removeCapability` dynamiques, comme HA qui ne crée que les entités présentes).
- Débit, pressions, compresseur, COP, consommation, intégration Homey Energy.
- Alarmes, avec libellés FR/EN.

### Phase 4 : Flows avancés et finition — **en grande partie faite**
- ~~Cartes pour les sous-capabilities de la PAC (température extérieure, COP…)~~ : « une mesure a changé » et « une mesure est au-dessus de ».
- ~~Cartes « fonctionnement »~~ pour les circuits et l'ECS.
- ~~Libellés des codes d'alarme~~ : textes de CSNet Manager (repris de `alarm_codes.py`).
- ~~Widgets de tableau de bord ECS et chauffage à plages de couleur~~.
- Reste : lancer l'anti-légionelle (si la R&D aboutit) ; réglages (~~intervalle de polling~~ : 1, 2, 5 ou 10 min dans les réglages de l'app , ~~user-agent~~ (23/12/2026) ; « toujours proposer le boost » : sans objet, il est toujours proposé).
- ~~Variables CSNet manquantes~~ (19/12/2026) : refoulement, évaporateur, lignes gaz et liquide, courant compresseur, haute et basse pression (128 = pas de capteur), moyenne extérieure, sortie échangeur, vanne mélangeuse, appoints (bits 6, 7, 8 de `systemStatus2Flags`), sondes haut / bas du ballon, programme horaire (`timerRunning`), puissance thermique estimée. Non exposés faute d'échelle connue : `evi`, `ouEvo1`, `unitCapacity`, `powerConsumptionPulses` ; réglages de loi d'eau (`otcTypeHeatC1`, `fixTempHeatC1`, `ecoOffsetTempHeatC1`) exposés en lecture.
- ~~Insights (historiques)~~. Écarté : masquer par défaut les données très techniques.

### Phase 6 : surveillance et alertes
- ~~Phase 1~~ : pression basse, haute et chute rapide (à température d'eau comparable), circulation, pas de chaleur produite, eau sous sa consigne, cycles courts, unité muette ; capacités Santé, cartes Flow, notification timeline, réglages des seuils.
- ~~Phase 2~~ (19/12/2026, à partir du fil de Remco sur le forum Homey) : résumé de chaque journée gardé 45 jours dans le Homey (`lib/trends.ts`), baisse lente de pression avec projection du nombre de jours avant la pression minimale, débit à pleine vitesse de pompe en baisse par rapport à la semaine d'avant, COP en baisse à température extérieure comparable ; dégivrages trop longs ou trop fréquents, refoulement trop chaud, appoint électrique par temps doux, signes de manque de fluide (expérimental, désactivé par défaut).
- ~~Ballon sous sa consigne, puissance électrique estimée, loi d'eau en lecture~~ (23/12/2026). Reste : valider les seuils frigorifiques (écart refoulement / eau, écart air / évaporateur) et l'estimation électrique sur plusieurs unités.

### Phase 5 : qualité et publication Store — **assets, README et doc faits**, publication à lancer (voir `docs/publishing.md`)
- `homey app validate --level publish` sans erreur.
- **Assets Store** : icône SVG de l'app, images de l'app et des drivers aux tailles imposées (small/large/xlarge), `brandColor`, `README.txt` FR/EN, URL de support (issues GitHub), `homepage`.
- **Nom et marque** : l'app est non officielle. Je propose un nom du type *« CSNet Home (unofficial) »*, une description qui le précise et **aucun logo Hitachi**. Les marques Hitachi/Yutaki ne doivent apparaître que pour décrire la compatibilité. Athom refuse les apps qui laissent croire à une affiliation : point à relire attentivement avec les guidelines.
- CI GitHub Actions : lint, tests, validation.
- Versionnage `homey app version`, `CHANGELOG`, `homey app publish`, puis soumission en Test → Live depuis le portail.

### Synchronisation git
- `main` protégée. Une branche par phase (`feat/phase-1-client`, …) et une PR vers `main`.
- Je committe et je pousse sur ton repo **à chaque fin d'étape**, après ton accord sur le premier push.

---

## 4. Risques et points ouverts

| Risque | Mitigation |
|---|---|
| API non officielle qui change | Client isolé dans `lib/`, fixtures de test, suivi des releases du projet HA (même API) |
| Rate-limit / blocage CSNet | Polling central unique, backoff, écritures espacées |
| Anti-légionelle non pilotable | R&D en Phase 1 ; repli sur un boost ECS via Flow |
| Champs différents selon le modèle Yutaki | Capabilities ajoutées dynamiquement selon les données reçues |
| Refus au Store (marque, qualité) | Mention « non officiel », pas de logo de la marque, validation `publish`, relecture des guidelines |
| Homey Cloud | Hors périmètre au départ (cible : plateforme `local`, Homey Pro et Self-Hosted Server). À réévaluer, car le polling cloud y est contraint |

## 5. Ce dont j'ai besoin de toi
1. ~~Modèle de Homey~~ : Homey Self-Hosted Server, dernière version.
2. ~~Modèle de Yutaki~~ : le relevé indique une Yutaki SC (`unitModel = 1`), avec C1 + ECS. À confirmer sur la plaque.
3. La vérification du compte développeur (§ Phase 0.2) et `homey login`.
4. ~~Identifiants CSNet~~ : `.env` en place, relevé effectué.
