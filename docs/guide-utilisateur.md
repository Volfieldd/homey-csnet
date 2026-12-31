# Guide utilisateur

*[English](user-guide.md) · [Deutsch](benutzerhandbuch.md) · [Nederlands](gebruikershandleiding.md)*

CSNet Home relie Homey à une pompe à chaleur air-eau Hitachi par le cloud CSNet Manager. Ce guide présente l'ajout des objets, les trois types d'objets, leurs réglages et cartes Flow, les chiffres d'énergie, et que faire en cas de souci.

- [Avant de commencer](#avant-de-commencer)
- [Ajouter les objets](#ajouter-les-objets)
- [Zone de chauffage](#zone-de-chauffage)
- [Eau chaude sanitaire](#eau-chaude-sanitaire)
- [Pompe à chaleur](#pompe-à-chaleur)
- [Surveillance](#surveillance)
- [Énergie et COP](#énergie-et-cop)
- [Fraîcheur des valeurs](#fraîcheur-des-valeurs)
- [Unités](#unités)
- [En cas de problème](#en-cas-de-problème)
- [Confidentialité](#confidentialité)
- [Protéger votre compte CSNet](#protéger-votre-compte-csnet)
- [Crédits](#crédits)

## Avant de commencer

Il vous faut :

- un Homey Pro ou un Homey Self-Hosted Server, en version 12.11.0 ou plus ;
- une pompe à chaleur Hitachi équipée du module **ATW-IOT-01**, qui fonctionne dans l'application CSNET Home ;
- l'identifiant et le mot de passe de votre compte **CSNet Manager** (csnetmanager.com). Lisez d'abord [Protéger votre compte CSNet](#protéger-votre-compte-csnet) : un compte secondaire réservé à Homey est recommandé.

Tout passe par le cloud d'Hitachi : si l'application CSNET Home n'arrive pas à joindre votre pompe à chaleur, Homey non plus.

## Ajouter les objets

1. Dans l'app Homey : *Appareils → + → CSNet Home*.
2. Choisissez le type d'objet : **Zone de chauffage**, **Eau chaude sanitaire** ou **Pompe à chaleur**.
3. La première fois, connectez-vous avec votre compte CSNet Manager. Les objets suivants sautent cette étape.
4. Sélectionnez les objets à ajouter. La liste reprend votre installation : une zone par circuit de chauffage (C1, C2), un ballon d'eau chaude, une pompe à chaleur par unité intérieure.

Tous les objets partagent une seule connexion à CSNet Manager. Pour changer de compte, utilisez **Réparer** sur l'un d'eux (*objet → réglages → Réparer*) et reconnectez-vous.

## Zone de chauffage

Un circuit de chauffage (C1 ou C2), piloté sur la température de la pièce (avec un thermostat d'ambiance) ou sur la température de l'eau. Homey l'affiche comme un thermostat.

| Valeur | Ce que c'est |
| --- | --- |
| Consigne | La température demandée. Pilotage sur la pièce : pas de 0,5 °C dans les limites de l'unité (11 à 35 °C par défaut). Pilotage sur l'eau : pas de 1 °C. |
| Température | La température mesurée par le circuit (pièce ou eau). |
| Mode du thermostat | **Chauffage** ou **Arrêt**. Les unités qui rafraîchissent ou ont un mode auto proposent aussi **Rafraîchissement** et **Auto**. |
| Confort / éco | La consigne confort ou éco du circuit, comme sur la télécommande de l'unité. Seulement sur les circuits qui l'ont. |
| Fonctionnement | Ce que fait le circuit : chauffe, consigne atteinte, arrêt, etc. |
| Programme horaire actif | Allumé tant qu'un programme horaire (réglé dans CSNet Manager ou sur le contrôleur de l'unité) pilote le circuit : il peut changer la consigne à son prochain créneau, après un changement fait depuis Homey. |

**Cartes Flow**

| Carte | Type |
| --- | --- |
| Le mode confort / éco a changé (n'importe lequel, confort ou éco) | Quand |
| Le mode confort / éco est (ou n'est pas) … | Et |
| Régler le mode confort / éco | Alors |
| Le fonctionnement a changé (variable : fonctionnement) | Quand |
| Le circuit est (ou n'est pas) en chauffe ou en rafraîchissement | Et |
| Un programme horaire pilote (ou ne pilote pas) le circuit | Et |
| Un boost est (ou n'est pas) en cours | Et |
| Lancer un boost : monter la consigne de … °C | Alors |
| Arrêter le boost | Alors |

**Boost.** *Lancer un boost* monte la consigne pour un temps, par exemple pour stocker un surplus solaire en chaleur dans une dalle béton ; *Arrêter le boost* retire exactement ce qu'il a ajouté. Un nouveau boost remplace celui en cours (deux lancements de +0,5 °C donnent +0,5 °C, pas +1), une consigne modifiée entre-temps est conservée, et la consigne ne dérive pas si les deux cartes ne tournent pas par paires. La hausse est arrondie au pas du circuit (degré entier sur un circuit piloté sur l'eau) et bornée à ses limites.

**Widget de tableau de bord : Chauffage.** Ajoutez-le à un tableau de bord Homey et choisissez une zone de chauffage. Il affiche la température, ce que fait le circuit (une flamme pendant la chauffe), un curseur de consigne coloré par plages, des boutons − et +, le bouton marche/arrêt et, sur les circuits qui l'ont, confort / éco :

| Couleur | Pièce (par défaut) | Circuit piloté sur l'eau (par défaut) |
| --- | --- | --- |
| Bleu | jusqu'à 19 °C : éco | jusqu'à 35 °C : basse, meilleur rendement de la PAC |
| Vert | 19–21 °C : confort | 35–45 °C : moyenne |
| Orange | 21–23 °C : chaud, chaque degré coûte environ 7 % de plus | 45–55 °C : haute, le rendement baisse |
| Rouge | au-delà de 23 °C : très chaud | au-delà de 55 °C : très haute |

Les limites se changent dans les réglages du widget ; laissées vides, elles prennent les valeurs par défaut du type de circuit. Le bouton marche/arrêt bascule entre chauffage et arrêt.

Homey ajoute ses cartes habituelles de thermostat : consigne, température, mode.

## Eau chaude sanitaire

Le ballon d'eau chaude. Homey l'affiche comme un chauffe-eau.

| Valeur | Ce que c'est |
| --- | --- |
| Consigne | La température demandée pour le ballon, de 30 °C à la consigne maximale (voir le réglage ci-dessous). |
| Température | La température dans le ballon. |
| Marche / arrêt | La production d'eau chaude. |
| Chauffe forcée (boost) | Chauffe le ballon tout de suite, quelle que soit la programmation. L'activer met aussi l'eau chaude en marche. |
| Cycle anti-légionelle | Actif pendant que l'unité fait son cycle anti-légionelle. |
| Fonctionnement | Ce que fait le ballon. |
| Programme horaire actif | Allumé tant qu'un programme horaire pilote l'eau chaude. |
| Haut / bas du ballon | °C, les deux sondes du ballon, sur les unités qui les ont. |

**Arrêt automatique du boost.** Dans les réglages de l'objet eau chaude : *Arrêter le boost quand l'eau est chaude* (le ballon a atteint sa consigne) et *Durée maximale du boost* (en minutes, 0 pour sans limite). Les deux sont désactivés par défaut et valent aussi pour un boost lancé depuis CSNet Manager. Ils sont vérifiés à chaque lecture de l'unité, donc à l'intervalle de lecture près. Pendant un cycle anti-légionelle, seule la durée maximale s'applique. Si l'eau est déjà à la consigne quand vous lancez le boost, il s'arrête à la lecture suivante.

**Réglage : Consigne maximale.** La plupart des unités n'indiquent pas à CSNet la température maximale de leur ballon. L'app propose alors jusqu'à **60 °C**. Réglez ce maximum selon ce que permettent votre ballon et votre pompe à chaleur, jusqu'à 80 °C. Une limite plus basse indiquée par l'unité s'applique toujours.

**Cartes Flow**

| Carte | Type |
| --- | --- |
| Le cycle anti-légionelle a démarré | Quand ; jeton : la consigne |
| Le cycle anti-légionelle est terminé | Quand ; jetons : durée, température atteinte par la partie la plus froide du ballon, consigne, consigne atteinte ou non |
| Le cycle anti-légionelle est (ou n'est pas) en cours | Et |
| Le fonctionnement a changé (variable : fonctionnement) | Quand |
| L'eau est (ou n'est pas) en chauffe | Et |
| Un programme horaire pilote (ou ne pilote pas) l'eau chaude | Et |

Homey ajoute ses propres cartes pour la consigne, la marche/arrêt et le boost.

**Widget de tableau de bord : Température de l'eau chaude.** Ajoutez-le à un tableau de bord Homey et choisissez votre objet eau chaude. Il affiche la température du ballon, un curseur de consigne coloré par plages, des boutons − et +, le boost et un bouton marche/arrêt :

| Couleur | Plage (par défaut) | Signification |
| --- | --- | --- |
| Bleu | jusqu'à 45 °C | Éco : eau tiède, le moins cher à chauffer |
| Vert | 45–55 °C | Confort : douche et vaisselle |
| Orange | 55–60 °C | Chaud : la pompe à chaleur force |
| Rouge | au-delà de 60 °C | Très chaud : risque de brûlure, souvent l'appoint électrique (seulement si la consigne maximale le permet) |

Les limites se changent dans les réglages du widget. La consigne part quand vous lâchez le curseur, ou un instant après le dernier appui sur − ou +.

Pendant le cycle anti-légionelle de l'unité, le widget l'indique, avec la consigne du cycle.

### Cycle anti-légionelle

Le cycle est celui de l'unité : on l'active, et on choisit son jour, son heure, sa température et sa durée, sur le contrôleur de la PAC (menu installateur, *System configuration → DHW*, dernière page). CSNet Manager ne permet pas de le lancer, Homey non plus ; l'app indique quand il tourne et, à la fin, ce qu'il a fait. Durée et température sont mesurées à chaque lecture de l'unité, environ une fois par minute.

La température proposée par le contrôleur est plafonnée par le maximum ECS. Sans la résistance électrique du ballon, la PAC seule plafonne vers 55 °C : de quoi empêcher les légionelles de se développer, pas de quoi désinfecter (il faut 60 °C pendant une heure, ou 65 °C quelques minutes). Pour aller plus haut, un installateur doit activer la résistance du ballon.

> Par exemple : *Quand le cycle anti-légionelle est terminé, et que la consigne n'a pas été atteinte, envoyer une notification avec la température atteinte.*

## Pompe à chaleur

L'unité intérieure et ce qu'elle mesure. Elle porte le nom de son modèle (Yutaki SC, Yutaki S80…) quand CSNet l'indique.

| Valeur | Unité | Ce que c'est |
| --- | --- | --- |
| Température extérieure | °C | Mesurée par la sonde extérieure de l'unité. |
| Température de départ d'eau | °C | L'eau qui part de la pompe à chaleur vers le chauffage. |
| Température de retour d'eau | °C | L'eau qui revient du chauffage. |
| Consigne d'eau | °C | La température d'eau visée par l'unité (loi d'eau comprise). |
| Débit d'eau | L/min | Le débit du circuit d'eau. Autres unités : voir [Unités](#unités). |
| Pression d'eau | bar | La pression du circuit d'eau. Autres unités : voir [Unités](#unités). |
| Vitesse du circulateur | % | La vitesse de la pompe de circulation. |
| Compresseur en marche | oui/non | Si le compresseur tourne. |
| Fréquence du compresseur | Hz | À quelle vitesse il tourne. |
| Dégivrage | oui/non | L'unité extérieure dégivre. |
| Alarme, code d'alarme | | Actif quand l'unité signale une alarme, avec son code tel que l'affiche la télécommande de l'unité (`18`, `3E`…). |
| Alarme (texte) | | Ce que signifie l'alarme, dans la langue de Homey, comme l'explique CSNet Manager. Les textes sont lus sur CSNet Manager quand une alarme survient. |
| Santé | OK / À surveiller / Problème | Le résultat de la [surveillance](#surveillance) de l'app. |
| Détail de la santé | | Le problème en cours expliqué, ou la liste des problèmes s'il y en a plusieurs. |
| Électricité consommée (total), chaleur produite (total) | kWh | Depuis la mise en service. Voir [Énergie et COP](#énergie-et-cop). |
| Électricité / chaleur aujourd'hui, ce mois-ci | kWh | |
| COP du mois, COP sur 12 mois | | La chaleur produite par kWh d'électricité. |
| Démarrages du compresseur par heure | | Sur les 24 dernières heures, hors eau chaude et dégivrages. Affiché après une heure de temps compté. |
| Durée de marche du compresseur | | Médiane des marches vues du démarrage à l'arrêt sur les 24 dernières heures, en minutes. |
| Température extérieure (moyenne) | °C | La moyenne des dernières heures, calculée par l'unité. |
| Eau en sortie de pompe à chaleur | °C | L'eau en sortie de l'échangeur de la pompe à chaleur, avant un appoint ou une chaudière. Plus basse que la température de départ : un appoint ajoute de la chaleur. |
| Puissance thermique (estimée) | kW | La chaleur que la pompe à chaleur met dans l'eau en ce moment : débit × écart de température dans son échangeur. 0 quand la pompe est à l'arrêt. |
| Puissance électrique (estimée) | kW | Estimée d'après le compresseur, la pompe et le ventilateur, hors appoints ; un ordre de grandeur, non compté dans Homey Energy. |
| Loi d'eau | | Par circuit : comment l'unité calcule la température d'eau, la température fixe et le décalage éco. En lecture seule. |
| Appoint électrique | oui/non | L'appoint électrique du chauffage (ou une chaudière) tourne. Sa chaleur coûte 3 à 4 fois celle de la pompe à chaleur. |
| Résistance du ballon | oui/non | La résistance électrique du ballon d'eau chaude chauffe (unités avec ballon). |
| Courant du compresseur | A | Tel que l'unité le donne, en ampères entiers. |
| Refoulement du compresseur | °C | Le gaz frigorigène en sortie de compresseur. En général 50 à 90 °C en marche. |
| Évaporateur (batterie extérieure) | °C | Le fluide dans la batterie extérieure : quelques degrés sous l'air extérieur en marche. |
| Fluide, ligne gaz et ligne liquide | °C | Le fluide frigorigène à l'échangeur intérieur. |
| Haute pression, basse pression du fluide | bar | Sur les unités qui ont les capteurs (la basse pression manque sur beaucoup). |
| Vanne mélangeuse | % | Ouverture de la vanne d'un second circuit mélangé. |

Une valeur que l'unité n'a pas (sonde non installée) reste vide.

Les valeurs du circuit frigorifique, les appoints, la puissance thermique et les sondes du ballon apparaissent sur l'objet la première fois que l'unité les donne.

**Cartes Flow**

| Carte | Type |
| --- | --- |
| Une alarme s'est déclenchée (variables : code, description, origine, points à vérifier) | Quand |
| Une mesure a changé (variable : valeur) | Quand |
| Une mesure est (ou n'est pas) au-dessus d'une valeur | Et |
| Une mesure passe sous / au-dessus d'une valeur (variable : valeur) | Quand |
| Le compresseur a démarré / s'est arrêté | Quand |
| Le dégivrage a commencé / est terminé | Quand |
| Le compresseur est (ou n'est pas) en marche | Et |
| Le dégivrage est (ou n'est pas) en cours | Et |
| L'appoint électrique a démarré / s'est arrêté | Quand |
| L'appoint électrique est (ou n'est pas) en marche | Et |

Les deux cartes de mesure proposent la température extérieure, les températures d'eau (départ, retour, consigne), le débit et la pression d'eau, la vitesse de la pompe, la fréquence du compresseur, l'électricité et la chaleur du jour, le COP du mois et sur 12 mois. La valeur est dans l'unité de la mesure (°C, L/min, bar, %, Hz, kWh). Par exemple : *Quand* la température extérieure a changé, *et* qu'elle n'est pas au-dessus de 2, *alors* envoyer une notification.

Elles proposent aussi la température extérieure moyenne, l'eau en sortie de pompe à chaleur, le refoulement du compresseur, l'évaporateur et les lignes de fluide, le courant du compresseur, les pressions du fluide et la puissance thermique estimée.

Les cartes *passe sous* et *passe au-dessus de* se déclenchent une seule fois, au moment où la mesure franchit la valeur. Par exemple : *Quand* la pression d'eau passe sous 1,1, *alors* m'envoyer une notification.

Homey ajoute aussi ses propres cartes pour l'alarme et le compteur d'électricité.

## Surveillance

L'app surveille la pompe à chaleur à chaque relevé et vous prévient d'un fonctionnement anormal, souvent avant que l'unité ne se mette elle-même en alarme. Elle résume aussi chaque journée et compare les jours entre eux, pour prévenir d'une panne qui arrive : une petite fuite, un filtre qui s'encrasse, un rendement qui baisse. Elle ne remplace pas l'entretien annuel et ne prédit pas toutes les casses mécaniques : elle repère des mesures et des tendances qui sortent de l'ordinaire.

| Surveillance | Quand l'app la signale | Gravité | Ce que ça peut vouloir dire |
| --- | --- | --- | --- |
| Unité muette | CSNet Manager n'a plus de nouvelles de l'unité depuis 2 h (dès 30 min, seulement noté) | Problème | Coupure de courant, Wi-Fi, module ATW-IOT-01. Les autres surveillances sont suspendues : les valeurs ne sont plus à jour. |
| Pression d'eau basse | Sous la pression minimale sur deux relevés à une minute d'écart | Problème | Pression à refaire, fuite |
| Chute de pression | Baisse de 0,5 bar en une heure. Une baisse plus faible (0,2 bar ou plus sous la pression habituelle des 3 dernières heures) est seulement notée ; deux fois en 7 jours : *À surveiller* | Problème, ou À surveiller | Fuite, soupape de sécurité qui goutte, purge |
| Pression d'eau haute | 3 bar ou plus, là où la soupape de sécurité s'ouvre. Au-dessus de la pression maximale (2,5 bar) pendant 10 min, c'est seulement noté | Problème | Vase d'expansion dégonflé, circuit trop rempli |
| Mauvaise circulation | La pompe tourne mais le débit reste sous le minimum pendant 5 min. Avec un modèle confirmé : aussi sous le seuil de protection Hitachi (13,3 L/min en 4 à 6 CV) après 5 min de chauffage, et débit nul dès le deuxième relevé | Problème | Filtre encrassé, air dans le circuit, vanne fermée |
| Débit hors de la plage du modèle (modèle confirmé) | Sous ou au-dessus de la plage pendant 5 min de chauffage établi : seulement noté ; trois fois sous la plage en 7 jours : *À surveiller* | À surveiller | Circuit d'eau à vérifier |
| Pas de chaleur produite | Compresseur en marche 45 min avec moins de 1 °C entre départ et retour | Problème | La pompe à chaleur tourne sans chauffer |
| Eau sous sa consigne | Départ d'eau à plus de 5 °C sous la consigne pendant 2 h de fonctionnement | À surveiller | Production insuffisante, réglage à revoir |
| Cycles courts | Plus de démarrages du compresseur en une heure que la limite (6), hors eau chaude et dégivrages. Aussi les marches courtes répétées : deux heures de suite avec 4 démarrages par heure ou plus et une durée médiane de marche de 10 min au plus, c'est seulement noté ; 3 jours sur 14 : *À surveiller* | À surveiller | Usure du compresseur, réglages à revoir |
| Ballon sous sa consigne | Le ballon 8 °C ou plus sous sa consigne pendant 6 heures, eau chaude activée et sans programme horaire | À surveiller | Production d'eau chaude bloquée, vanne 3 voies ou résistance |
| Refoulement du compresseur trop chaud | Refoulement au-dessus de sa limite (100 °C) pendant 10 min : seulement noté ; trois fois en 7 jours : *À surveiller* | À surveiller | Manque de fluide, batterie extérieure encrassée, eau trop chaude |
| Signes de manque de fluide (expérimental, désactivé par défaut) | Pendant une heure de marche stable : refoulement plus de 50 °C au-dessus de l'eau **et** batterie extérieure plus de 14 °C sous l'air | À surveiller | Fuite de fluide : appelez un frigoriste |
| Dégivrage trop long | Un dégivrage de plus de 15 min est seulement noté ; trois fois en 7 jours : *À surveiller* | À surveiller | Unité extérieure prise dans la glace ou la neige, condensats qui ne s'évacuent pas |
| Dégivrages trop fréquents | Plus de 4 dégivrages en 2 h, seulement noté ; trois fois en 7 jours : *À surveiller* | À surveiller | Batterie extérieure encrassée ou givrée, ventilateur, sonde de dégivrage |
| Appoint électrique par temps doux | Appoint en marche pendant une heure alors que la température extérieure dépasse une limite (5 °C) | À surveiller | Pompe à chaleur qui peine, appoint réglé pour démarrer trop tôt |
| Pression d'eau en baisse lente | La pression la plus basse de chaque jour baisse régulièrement (0,07 bar par semaine ou plus), entre des jours où l'eau de retour est aussi chaude (à 3 °C près), et atteindrait la pression minimale en moins de 60 jours | À surveiller | Petite fuite, soupape qui goutte, vase d'expansion à regonfler |
| Débit d'eau en baisse | 20 % d'eau en moins à vitesse de pompe égale que la semaine d'avant | À surveiller | Filtre ou pot à boues qui s'encrasse, air, boues |
| Rendement en baisse | COP journalier du chauffage des derniers jours 20 % sous celui des jours précédents à température extérieure comparable (±3 °C) et besoin de chauffage voisin. L'eau chaude, le rafraîchissement, la piscine et les jours à moins de 10 kWh de chauffage ne sont pas comptés | À surveiller | Batterie extérieure encrassée, fluide, ventilateur ou vanne, nouveaux réglages |

Comment ça marche :

- **Pas de fausse alerte pour un instant.** Chaque anomalie doit durer le temps indiqué avant d'être signalée, et un problème n'est signalé qu'une fois, jusqu'à sa fin.
- **Seulement noté.** Ce qui est *seulement noté* figure avec les événements, sous [Maintenance et diagnostic](#maintenance-et-diagnostic). La **Santé** ne change pas, aucun avertissement ne s'affiche, aucune carte Flow ne se déclenche et rien n'est écrit dans la timeline.
- **La dilatation n'est pas une fuite.** L'eau chaude fait monter la pression : la chute de pression ne compare que des relevés à température d'eau proche (3 °C d'écart au plus), dans le même mode, avec la pompe dans le même état et à une vitesse proche. Elle a besoin d'une heure de tels relevés.
- **Le dégivrage et le rafraîchissement** ne comptent pas comme du chauffage.
- **L'eau chaude.** Pendant que le ballon chauffe, la sonde de départ du circuit de chauffage peut lire bien plus froid que le retour : *Pas de chaleur produite*, *Eau sous sa consigne* et les signes de manque de fluide attendent, et leurs délais repartent ensuite de zéro. Le ballon a son propre contrôle, *Ballon sous sa consigne* (pas avec un programme horaire).
- **Fin d'un problème.** Une pression basse doit rester un peu au-dessus du minimum (0,05 bar) pendant 5 min. Après une chute, la pression doit revenir près de sa valeur d'avant la chute, ou rester stable une heure entre les deux limites. Le chauffage doit produire de nouveau au moins 2 °C d'écart entre départ et retour. Ce qui est signalé parce qu'il s'est répété reste affiché jusqu'à 7 jours sans nouvel épisode. Un relevé absent ou périmé ne termine rien.
- **Après des travaux.** Notez-les dans Maintenance et diagnostic : ce qui se compare au passé (pression, débit ou COP, selon les travaux) repart de zéro.
- Les problèmes en cours sont gardés quand l'app redémarre : ils ne sont pas signalés une deuxième fois.
- **Les tendances sur plusieurs jours.** À minuit, l'app résume la journée : la pression d'eau la plus basse (vers l'eau la plus froide, pour que la dilatation ne masque pas une fuite), le débit à chaque palier de vitesse de la pompe, le COP du chauffage du jour, la température extérieure moyenne, le temps de marche, les dégivrages et les minutes d'appoint. 45 jours sont gardés sur la Homey. La tendance de pression demande 5 jours où l'eau de retour est à peu près aussi chaude (une eau plus froide a une pression plus basse sans aucune fuite), celle du débit 6 jours, celle du COP 2 jours récents et 4 jours plus anciens à température extérieure et besoin de chauffage comparables, tous à au moins 10 kWh de chauffage : ces contrôles démarrent après les premiers jours. La tendance de pression indique dans combien de jours la pression atteindra la pression minimale au rythme actuel.
- **Les valeurs du circuit frigorifique sont approximatives.** Le contrôle du manque de fluide se fonde sur de simples écarts de température qui dépendent aussi de la météo et de la température d'eau : il est désactivé par défaut ; activez-le pour l'essayer, et dites-nous ce que vous observez.

**Être prévenu**

- La capacité **Santé** passe à *À surveiller* ou *Problème*, et **Détail de la santé** explique quoi vérifier. Ce qui est seulement noté ne la change pas.
- L'alarme **Problème détecté** (l'alarme *Problème* de Homey) s'allume pour un *Problème* (pas pour *À surveiller*) et quand l'unité signale sa propre alarme. Réglez l'indicateur d'état de l'appareil sur cette alarme : la tuile de la pompe à chaleur affiche alors « Problème ». La couleur de la tuile est choisie par Homey. Cette alarme apporte aussi les cartes Flow de Homey *Un problème est détecté*, *Le problème est résolu* et *Il y a un problème*.
- Tant qu'un problème ou un point *À surveiller* est en cours, l'appareil affiche un **avertissement** Homey avec le détail ; il disparaît quand tout est rentré dans l'ordre.
- **Widget de tableau de bord : Santé de la pompe à chaleur.** Ajoutez-le à un tableau de bord et choisissez votre pompe à chaleur. Il affiche une pastille verte (*Tout va bien*), orange (*À surveiller*) ou rouge (*Problème*), chaque problème en cours avec son heure de début et quoi vérifier, l'alarme de l'unité si elle en signale une, et la pression et le débit d'eau.

  ![Widget Santé de la pompe à chaleur](images/widget-heatpump-health.png)
- Chaque *Problème*, et sa fin, est écrit dans la **timeline** Homey, comme les alarmes de l'unité. Les points *À surveiller* n'y sont écrits que si **Notifier aussi les points pour le prochain entretien** est activé. **Notifier dans la timeline** désactive le tout.
- La carte *Problème détecté* ne se relance pas sans cesse pour une valeur qui oscille autour de sa limite, et *Problème terminé* attend que le problème ne soit pas revenu pendant 15 minutes.
- Cartes Flow, pour envoyer une notification push, un message ou allumer une lampe :

| Carte | Type |
| --- | --- |
| Problème détecté : *n'importe lequel* ou un problème précis (variables : problème, détails, gravité) | Quand |
| Problème terminé : *n'importe lequel* ou un problème précis (mêmes variables) | Quand |
| Un problème est (ou n'est pas) en cours | Et |

**Problème détecté** se déclenche pour les *Problèmes* et pour les points *À surveiller* (voir la variable *gravité*), et de nouveau quand un point devient un *Problème*.

Par exemple : *Quand* un problème est détecté (*n'importe lequel*), *alors* envoyer une notification push avec les variables *Problème* et *Détails*.

**Flows d'alerte recommandés**

Tous les problèmes ne méritent pas la même alerte. Une fuite ou une pompe à chaleur qui ne chauffe plus en plein hiver doit vous réveiller ; des cycles courts peuvent attendre le lendemain. Quelques Flows pour commencer, à adapter :

| Flow | Quand | Et | Alors |
| --- | --- | --- | --- |
| **1. Urgent : fuite ou chauffage en panne** | Problème détecté : *chute de pression*, *pression basse*, *pression haute*, *mauvaise circulation*, *pas de chaleur produite* (un Flow par problème, ou un Flow avec plusieurs cartes *Quand*) | | Notification push à tous les utilisateurs : *Problème* et *Détails* ; allumer une lampe en rouge |
| **2. Risque de gel** | Problème détecté : *unité muette* (après 2 h sans nouvelles) | La température extérieure n'est pas au-dessus de 3 | Notification push urgente : « La PAC ne répond plus et il gèle : vérifiez le disjoncteur et le module Wi-Fi » |
| **3. Alarme de l'unité** | Une alarme s'est déclenchée | | Notification push avec *Code d'alarme*, *Description* et *Points à vérifier* |
| **4. Pression à refaire bientôt** | La pression d'eau passe sous 1,2 | | Notification simple : « Pensez à refaire la pression du circuit » (avant le seuil de 1 bar) |
| **5. À surveiller** | Problème détecté : *eau sous sa consigne*, *cycles courts*, *ballon sous sa consigne* | | Notification simple, ou un message dans la timeline seulement |
| **6. Retour à la normale** | Problème terminé : *n'importe lequel* | | Notification simple : *Problème* « terminé » ; éteindre la lampe rouge |
| **7. Rappel quotidien** | Tous les jours à 9:00 | Un problème est en cours | Notification simple avec *Détail de la santé* de la pompe à chaleur |

Conseils :

- **Pour qu'une alerte urgente vous réveille**, autorisez les notifications de l'app Homey en mode Concentration / Ne pas déranger sur votre téléphone, ou passez par une app de notification qui gère les priorités (Pushover, Telegram…), en réservant la priorité la plus haute aux Flows 1 et 2.
- **Prévenez quelqu'un d'autre** quand vous êtes absent : ajoutez la personne qui garde la maison comme utilisateur Homey, ou envoyez un SMS ou un e-mail avec une app adaptée.
- **Une lampe ou un bandeau LED** qui change de couleur est un bon signal pour toute la maison : rouge pour un problème, orange pour *À surveiller*.
- **Pas d'action automatique sur la pompe à chaleur** dans ces Flows : couper le chauffage en cas de fuite ne la répare pas, et une PAC arrêtée en hiver peut geler. Laissez la décision à une personne.

**Réglages** (appareil Pompe à chaleur → Réglages → Surveillance)

| Réglage | Par défaut | |
| --- | --- | --- |
| Notifier dans la timeline | oui | Problèmes et alarmes de l'unité |
| Notifier aussi les points pour le prochain entretien | non | Les points *À surveiller* aussi dans la timeline |
| Surveiller la pression d'eau | oui | Pression basse, haute et chute |
| Pression minimale | 1 bar | La valeur de votre installateur est la meilleure : elle est souvent notée sur le manomètre ou dans le carnet d'entretien. |
| Pression maximale | 2,5 bar | Au-dessus, c'est seulement noté. Un *Problème* est signalé à 3 bar, là où la soupape de sécurité s'ouvre. |
| Chute de pression | 0,2 bar | Sous la pression habituelle des 3 dernières heures : seulement noté. |
| Surveiller la circulation d'eau | oui | |
| Débit minimal | 5 L/min | Votre unité donne le débit par pas d'environ 1,7 L/min. Un modèle confirmé ajoute le seuil de protection Hitachi. |
| Surveiller la production de chaleur | oui | Pas de chaleur produite, eau sous sa consigne |
| Surveiller les cycles courts | oui | |
| Démarrages maximum par heure | 6 | |
| Cycles courts : démarrages par heure | 4 | Dans chacune de deux heures de suite |
| Cycles courts : durée médiane de marche (minutes) | 10 | |
| Cycles courts : jours avant un avertissement | 3 | Sur 14 jours |
| Surveiller la connexion de l'unité | oui | |
| Surveiller le compresseur et les dégivrages | oui | Refoulement trop chaud, dégivrage trop long ou trop fréquent |
| Température de refoulement maximale | 100 °C | |
| Surveiller un manque de fluide (expérimental) | non | |
| Surveiller l'appoint électrique | oui | |
| Appoint inutile au-dessus de | 5 °C | Votre installateur a peut-être réglé un point plus bas (souvent -5 à 0 °C). |
| Surveiller les tendances sur plusieurs jours | oui | Pression, débit et COP en baisse |

Les seuils par défaut sont des valeurs courantes pour une pompe à chaleur air-eau, pas des valeurs Hitachi ; seul un modèle confirmé ajoute les chiffres Hitachi. Après une ou deux semaines, regardez les valeurs habituelles de votre installation (pression d'eau, débit) dans l'historique de Homey et ajustez-les si besoin. Un relevé par minute ne voit pas un démarrage du compresseur qui dure moins d'une minute.

**Lire moins souvent.** Dans les réglages de l'app (app Homey → Plus → Apps → CSNet Home → Réglages), CSNet Manager peut être lu toutes les 1, 2, 5 ou 10 minutes. Toutes les minutes donne la surveillance la plus précise ; à 5 ou 10 minutes, des cycles courts et des dégivrages brefs peuvent passer inaperçus, et les problèmes sont signalés un relevé plus tard. Les tendances n'en souffrent pas.

**Si CSNet Manager refuse l'app.** Les réglages de l'app permettent de changer le navigateur annoncé (user agent). Sinon, laissez vide.

**Un relevé par minute.** Dans les mêmes réglages, *Garder un relevé par minute* enregistre les relevés de la pompe à chaleur sur votre Homey, un fichier CSV par jour, pour vérifier le décompte des cycles ou comparer deux réglages. Désactivé par défaut. Choisissez un jour, puis **Exporter ce jour** : copiez le texte, ou téléchargez le fichier (le téléchargement peut ne pas fonctionner dans l'app mobile). Les heures sont en UTC, les valeurs séparées par des points-virgules avec un point décimal, et une valeur inconnue reste vide. Les noms de fichiers sont impossibles à deviner, mais Homey ne demande pas de connexion pour les fichiers d'une app : exportez depuis les réglages, et ne partagez pas l'adresse d'un fichier. **Supprimer tous les relevés** efface tous les jours, ainsi que l'historique long qui en est résumé.

## Maintenance et diagnostic

Dans les réglages de l'application. Cette partie ne fait que lire : aucun réglage de la pompe à chaleur n'est modifié. Les rapports s'appuient sur les relevés par minute : activez d'abord **Garder un relevé par minute** ; ce qui n'a pas été enregistré ne peut pas être montré.

- **Modèle de la pompe à chaleur.** Choisissez-le et ne cochez **J'ai vérifié la plaque signalétique** que si vous l'avez lue : seul un modèle confirmé applique les limites Hitachi. Les profils couvrent les Yutaki S et S Combi au R410A.
- **Rapport de maintenance.** Choisissez une période et un rapport **Synthétique** (2 pages, 3 avec de longues notes) ou **Détaillé** (environ 12 pages avec toutes les sections), ajoutez vos notes, regardez l'aperçu, puis récupérez le PDF, le CSV des événements ou le CSV des données. Le rapport détaillé peut comparer deux périodes, les jours autour d'une intervention, deux vitesses de pompe observées ou deux changements de réglage déclarés. Les fichiers CSV d'un rapport suivent la langue de votre Homey (virgules et points décimaux en anglais ; points-virgules et virgules décimales en français, néerlandais et allemand), tout comme leurs noms. Tant que le modèle n'est pas confirmé, le rapport dit seulement lequel il est probablement. Si le téléchargement ne fonctionne pas dans l'app mobile, ouvrez les réglages sur my.homey.app.
- **Événements et interventions.** Les événements sont classés par niveau : 1, une alarme qui arrête l'unité ou signale un défaut électrique ou frigorifique sérieux ; 2, un problème ou une autre alarme ; 3, un point pour le prochain entretien ; 4, seulement noté. Acquittez-les et commentez-les. Notez ce qui a été fait (remise en pression, nettoyage du filtre, nouvelle vitesse de pompe…), associez-le à des événements et modifiez-le ensuite.
- **Données conservées sur Homey.** Durée de conservation des relevés par minute (90 jours par défaut) et de l'historique long (400 jours), conservation des interventions (toutes, sauf durée choisie), place occupée, et **Supprimer toutes les données de maintenance** : relevés, historique, événements et interventions de toutes les pompes à chaleur.

Le rapport ne contient ni compte ni nom d'appareil ; vos notes sont imprimées telles quelles. Le détail, chaque seuil et les limites connues sont dans [maintenance.md](maintenance.md).

## Énergie et COP

Les chiffres viennent des relevés d'énergie que CSNet Manager tient pour votre unité, les mêmes que sur la page de consommation de l'application web CSNet : électricité consommée et chaleur produite, pour le chauffage, le rafraîchissement, l'eau chaude et la piscine, comptées en **kWh entiers**.

- **Électricité consommée (total)** est un compteur qui ne fait que monter. Homey Énergie l'utilise comme consommation de la pompe à chaleur.
- **Aujourd'hui** et **ce mois-ci** suivent le fuseau horaire de votre Homey. Comme CSNet compte en kWh entiers, ces valeurs avancent par paliers.
- **COP** : chaleur produite divisée par l'électricité consommée. Il reste vide en dessous de 1 kWh d'électricité.
- Les relevés sont lus toutes les 15 minutes, et CSNet les met à jour environ toutes les heures.

La façon dont CSNet mesure l'électricité dépend de votre installation (compteur électrique raccordé à l'unité, ou estimation d'Hitachi). Comparez avec votre propre compteur si vous avez besoin de chiffres exacts.

## Fraîcheur des valeurs

- Mesures : toutes les minutes par défaut ; toutes les 2, 5 ou 10 minutes si vous le choisissez dans les réglages de l'app.
- Après une modification : nouvelle lecture après 5 et 30 secondes. La valeur réglée reste affichée en attendant, jusqu'à 3 minutes, car CSNet met un moment à appliquer les ordres.
- Énergie : toutes les 15 minutes.
- Les ordres partent un par un, espacés de 1,5 seconde, comme dans l'application web CSNet.

## Unités

L'app travaille en °C, bar et L/min. Pour voir d'autres unités, ouvrez les réglages de l'app dans Homey (**Apps → CSNet Home**, puis ses réglages) et choisissez chaque grandeur :

| Grandeur | Choix |
|---|---|
| Température | Comme le Homey, Celsius (°C), Fahrenheit (°F) |
| Pression d'eau | Comme le Homey, bar, psi, kilopascal (kPa) |
| Débit d'eau | Comme le Homey, litres par minute (L/min), gallons US par minute (gal/min), mètres cubes par heure (m³/h) |

**Comme le Homey**, le choix par défaut, suit le système d'unités du Homey : métrique donne °C, bar et L/min, impérial donne °F, psi et gal/min.

Le choix s'applique :

- aux températures, à la pression et au débit des widgets ;
- à la **Pression d'eau** et au **Débit d'eau** de la pompe à chaleur, sur l'objet et dans Insights (les valeurs passées restent dans l'ancienne unité) ;
- aux textes de la surveillance, à l'avertissement de l'objet et aux notifications ;
- aux cartes Flow des mesures de la pompe à chaleur (la valeur que vous donnez et celle qu'elles comparent), et aux températures des cartes anti-légionelle.

Il ne change pas :

- les températures des tuiles des objets et les cartes de thermostat de Homey : Homey les affiche dans sa propre unité ;
- les réglages des objets et des widgets (seuils de surveillance, maximum d'eau chaude, limites de couleur des widgets), qui restent en °C, bar et L/min ;
- le pas des boutons des widgets : 0,5 °C ou 1 °C, soit 0,9 °F ou 1,8 °F.

## En cas de problème

| Vous voyez | Que faire |
| --- | --- |
| *CSNet Manager a refusé les identifiants. Réparez l'appareil pour les saisir à nouveau.* | Votre mot de passe a changé, ou CSNet l'a refusé plusieurs fois. L'app ne le réessaie alors que toutes les 6 heures, pour ne pas faire bloquer le compte. Utilisez **Réparer** sur un objet et reconnectez-vous. |
| *CSNet Manager ne répond pas. L'app continue d'essayer.* | CSNet Manager (ou votre connexion internet) est injoignable depuis environ 3 minutes. Les objets reviennent d'eux-mêmes. Vérifiez que l'application CSNET Home fonctionne. |
| *Cette zone ne fait plus partie de l'installation CSNet Manager.* | Le circuit ou le ballon a été supprimé ou recréé dans CSNet. Supprimez l'objet et ajoutez-le à nouveau. |
| *CSNet Manager n'a pas accepté la commande. Réessayez plus tard.* | Réessayez un peu plus tard. Si cela continue, vérifiez que la même modification fonctionne dans l'application CSNET Home. |
| Une valeur est figée ou fausse | Comparez avec l'application CSNET Home, puis [ouvrez un ticket](https://github.com/Volfieldd/homey-csnet/issues) en précisant votre modèle de pompe à chaleur. |

Après plusieurs échecs de connexion, l'app attend de plus en plus longtemps avant de réessayer (de 1 à 30 minutes), pour que CSNet ne bloque pas votre compte. Si CSNet refuse le mot de passe trois fois de suite, elle ne réessaie plus que toutes les 6 heures, jusqu'à ce que vous répariez un objet. Cette pause tient même si l'app ou le Homey redémarre.

## Confidentialité

Votre identifiant et votre mot de passe CSNet Manager sont enregistrés dans les réglages de l'app sur votre Homey et envoyés uniquement à CSNet Manager (www.csnetmanager.com). L'app n'envoie rien ailleurs. Quand vous supprimez le dernier objet de l'app, ou fermez l'ajout d'appareil sans en ajouter, elle les oublie.

## Protéger votre compte CSNet

Celui qui se connecte à votre compte CSNet Manager peut changer le chauffage et l'eau chaude de la maison. Voici comment l'app traite vos identifiants, et ce que vous pouvez faire de votre côté.

**Ce que fait l'app**

- Le mot de passe est vérifié auprès de CSNet avant d'être enregistré : un mot de passe refusé n'est pas gardé.
- Il est enregistré **en clair** dans les réglages de l'app sur le Homey. Homey n'offre pas aux apps de coffre chiffré, et CSNet n'a pas d'accès par jeton : l'app doit garder le mot de passe pour se reconnecter quand la session expire.
- Il n'est envoyé qu'au site de CSNet Manager, en HTTPS. L'app ne suit pas une redirection vers un autre site, ne l'écrit jamais dans ses journaux et ne l'affiche nulle part.
- La session (cookies) ne vit qu'en mémoire : un redémarrage de l'app la fait oublier.
- Supprimer le dernier objet de l'app, ou fermer l'ajout d'appareil sans en ajouter, efface l'identifiant et le mot de passe.

**Ce que vous pouvez faire**

- **Un compte secondaire réservé à Homey (recommandé).** CSNet Manager permet d'inviter un autre utilisateur sur votre installation :
  1. prenez une adresse e-mail que vous n'utilisez que pour cela ;
  2. depuis votre compte CSNet Manager, invitez cette adresse sur votre installation ;
  3. acceptez l'invitation reçue à cette adresse et choisissez un mot de passe que vous n'utilisez nulle part ailleurs ;
  4. connectez-vous une fois avec ce compte dans l'application CSNET Home et vérifiez qu'il peut changer une consigne : l'app Homey a besoin des mêmes droits ;
  5. utilisez ce compte, et non le vôtre, pour ajouter les objets dans Homey (ou **Réparer** un objet existant pour changer de compte).

  Vous pourrez couper l'accès de Homey à tout moment en retirant cet utilisateur de l'installation, sans toucher à votre compte principal ni à l'application CSNET Home sur votre téléphone.
- **Sinon, un mot de passe propre à CSNet.** Ne réutilisez pas celui de votre messagerie ou d'un autre service : s'il fuyait du Homey, seul CSNet serait exposé.
- **Protégez le Homey lui-même.** Sur un Homey Self-Hosted Server, les réglages des apps sont stockés sur la machine qui héberge le serveur : limitez qui y a accès, et chiffrez ou protégez ses sauvegardes. Les scripts HomeyScript et les apps ayant un accès complet à Homey peuvent en principe lire les réglages des autres apps : n'installez que ce que vous connaissez.
- **En cas de doute**, changez le mot de passe sur csnetmanager.com, puis utilisez **Réparer** sur un objet de l'app pour saisir le nouveau.

## Crédits

Cette app est un portage de [CSNet Home for Home Assistant](https://github.com/mmornati/home-assistant-csnet-home), de Marco Mornati (@mmornati) et de ses contributeurs. Voir [CREDITS.md](../CREDITS.md).
