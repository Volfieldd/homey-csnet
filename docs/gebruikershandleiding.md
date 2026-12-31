# Gebruikershandleiding

*[English](user-guide.md) · [Français](guide-utilisateur.md) · [Deutsch](benutzerhandbuch.md)*

CSNet Home verbindt Homey met een Hitachi lucht-waterwarmtepomp via de cloud van CSNet Manager. Deze handleiding gaat over het koppelen, de drie soorten apparaten, hun instellingen en Flow-kaarten, de energiecijfers, en wat je doet als er iets misgaat.

- [Voordat je begint](#voordat-je-begint)
- [Apparaten toevoegen](#apparaten-toevoegen)
- [Verwarmingszone](#verwarmingszone)
- [Warm water](#warm-water)
- [Warmtepomp](#warmtepomp)
- [Bewaking](#bewaking)
- [Energie en COP](#energie-en-cop)
- [Hoe actueel de waarden zijn](#hoe-actueel-de-waarden-zijn)
- [Eenheden](#eenheden)
- [Problemen oplossen](#problemen-oplossen)
- [Privacy](#privacy)
- [Je CSNet-account beschermen](#je-csnet-account-beschermen)
- [Dankwoord](#dankwoord)

## Voordat je begint

Je hebt nodig:

- Homey Pro of Homey Self-Hosted Server, versie 12.11.0 of later;
- een Hitachi-warmtepomp met de module **ATW-IOT-01**, die werkt in de telefoonapp CSNET Home;
- de gebruikersnaam en het wachtwoord van je **CSNet Manager**-account (csnetmanager.com). Lees eerst [Je CSNet-account beschermen](#je-csnet-account-beschermen): een apart account alleen voor Homey is aan te raden.

Alles loopt via de cloud van Hitachi: als de app CSNET Home je warmtepomp niet kan bereiken, kan Homey dat ook niet.

## Apparaten toevoegen

1. In de Homey-app: *Apparaten → + → CSNet Home*.
2. Kies het soort apparaat: **Verwarmingszone**, **Warm water** of **Warmtepomp**.
3. De eerste keer log je in met je CSNet Manager-account. Bij de volgende apparaten sla je deze stap over.
4. Kies de apparaten die je wilt toevoegen. De lijst toont wat je installatie heeft: één verwarmingszone per circuit (C1, C2), één warmwaterboiler, één warmtepomp per binnenunit.

Alle apparaten delen één verbinding met CSNet Manager. Wil je een ander account gebruiken? Kies dan **Repareren** op een van de apparaten (*apparaat → instellingen → Repareren*) en log opnieuw in.

## Verwarmingszone

Een verwarmingscircuit (C1 of C2), geregeld op de kamertemperatuur (met een kamerthermostaat) of op de watertemperatuur. Homey toont het als een thermostaat.

| Waarde | Wat het is |
| --- | --- |
| Ingestelde temperatuur | Het doel. Regeling op de kamer: stappen van 0,5 °C binnen de grenzen van het toestel (standaard 11–35 °C). Regeling op het water: stappen van 1 °C. |
| Temperatuur | De temperatuur die het circuit meet (kamer of water). |
| Thermostaatmodus | **Verwarmen** of **Uit**. Toestellen die kunnen koelen of automatisch werken, krijgen ook **Koelen** en **Auto**. |
| Comfort / eco | Het comfort- of eco-doel van het circuit, zoals op de bediening van het toestel. Alleen op circuits die het hebben. |
| Werking | Wat het circuit doet: verwarmen, doel bereikt, uit, enzovoort. |
| Weekprogramma actief | Aan zolang een weekprogramma (ingesteld in CSNet Manager of op de bediening van het toestel) het circuit stuurt: het kan het doel bij de volgende schakeltijd wijzigen, na een wijziging vanuit Homey. |

**Flow-kaarten**

| Kaart | Soort |
| --- | --- |
| Comfort / eco veranderd (*comfort of eco*, *comfort*, *eco*) | Wanneer |
| Comfort / eco is (niet) … | En |
| Comfort / eco instellen | Dan |
| Werking veranderd (token: Werking) | Wanneer |
| Het circuit is (niet) aan het verwarmen of koelen | En |
| Een weekprogramma stuurt het circuit (niet) | En |
| Er loopt (geen) boost | En |
| Boost starten: doeltemperatuur … °C verhogen | Dan |
| Boost beëindigen | Dan |

**Boost.** *Boost starten* verhoogt de doeltemperatuur een tijdje, bijvoorbeeld om zonne-overschot als warmte in een betonvloer op te slaan; *Boost beëindigen* haalt er precies af wat hij toevoegde. Een nieuwe boost vervangt de lopende (twee keer +0,5 °C geeft +0,5 °C, niet +1), een tussentijds gewijzigde doeltemperatuur blijft behouden, en het doel verloopt niet als de twee kaarten niet in paren draaien. De verhoging wordt afgerond op de stap van het circuit (hele graden bij een watergestuurd circuit) en binnen de grenzen gehouden.

**Dashboard-widget: Verwarming.** Zet hem op een Homey-dashboard en kies een verwarmingszone. Hij toont de temperatuur, wat het circuit doet (een vlam als het verwarmt), een schuifregelaar voor het doel die van kleur verandert per bereik, knoppen − en +, de aan/uit-knop en, op circuits die het hebben, comfort / eco:

| Kleur | Kamer (standaard) | Circuit geregeld op het water (standaard) |
| --- | --- | --- |
| Blauw | tot 19 °C: eco | tot 35 °C: laag, de warmtepomp is het efficiëntst |
| Groen | 19–21 °C: comfort | 35–45 °C: middel |
| Oranje | 21–23 °C: warm, elke graad kost ongeveer 7 % meer | 45–55 °C: hoog, het rendement daalt |
| Rood | boven 23 °C: zeer warm | boven 55 °C: zeer hoog |

Je past de grenzen aan in de instellingen van de widget; lege instellingen gebruiken de standaardwaarden voor het soort circuit. De aan/uit-knop schakelt tussen verwarmen en uit.

Homey voegt zijn gewone thermostaatkaarten toe: ingestelde temperatuur, temperatuur, thermostaatmodus.

## Warm water

De warmwaterboiler voor sanitair water. Homey toont hem als een boiler.

| Waarde | Wat het is |
| --- | --- |
| Ingestelde temperatuur | Het doel van de boiler, van 30 °C tot de hoogste doeltemperatuur (zie de instelling hieronder). |
| Temperatuur | De temperatuur in de boiler. |
| Aan / uit | De productie van warm water. |
| Geforceerd opwarmen (boost) | Warmt de boiler nu op, los van het schema. Zet je dit aan, dan gaat warm water ook aan. |
| Anti-legionellacyclus | Aan zolang het toestel zijn anti-legionellacyclus draait. |
| Werking | Wat de boiler doet. |
| Weekprogramma actief | Aan zolang een weekprogramma het warm water stuurt. |
| Bovenin / onderin de boiler | °C, de twee voelers van de boiler, bij toestellen die ze hebben. |

**De boost automatisch uitschakelen.** In de instellingen van het warmwaterapparaat: *Boost uitschakelen zodra het water warm is* (de boiler heeft zijn doeltemperatuur bereikt) en *Langste boost* (in minuten, 0 voor geen limiet). Beide staan standaard uit en gelden ook voor een boost gestart vanuit CSNet Manager. Ze worden bij elke uitlezing van het toestel gecontroleerd, dus nauwkeurig tot op het uitleesinterval. Tijdens een anti-legionellacyclus geldt alleen de langste duur. Is het water bij de start al op temperatuur, dan stopt de boost bij de volgende uitlezing.

**Instelling: Hoogste doeltemperatuur.** De meeste toestellen vertellen CSNet niet hoe heet hun boiler mag worden. De app biedt dan tot **60 °C** aan. Stel hier in wat je boiler en warmtepomp toelaten, tot 80 °C. Een lagere grens die het toestel doorgeeft, geldt altijd.

**Flow-kaarten**

| Kaart | Soort |
| --- | --- |
| De anti-legionellacyclus is gestart | Wanneer; token: de instelling |
| De anti-legionellacyclus is beëindigd | Wanneer; tokens: duur, temperatuur bereikt door het koudste deel van de boiler, instelling, of die bereikt werd |
| Anti-legionellacyclus is (niet) bezig | En |
| Werking veranderd (token: Werking) | Wanneer |
| Het water wordt (niet) opgewarmd | En |
| Een weekprogramma stuurt het warm water (niet) | En |

Homey voegt zijn eigen kaarten toe voor de ingestelde temperatuur, aan/uit en boost.

**Dashboard-widget: Warmwatertemperatuur.** Zet hem op een Homey-dashboard en kies je warmwaterapparaat. Hij toont de temperatuur van de boiler, een schuifregelaar voor het doel die van kleur verandert per bereik, knoppen − en +, de boost en een aan/uit-knop:

| Kleur | Bereik (standaard) | Betekenis |
| --- | --- | --- |
| Blauw | tot 45 °C | Eco: lauw, het goedkoopst |
| Groen | 45–55 °C | Comfort: douchen en afwassen |
| Oranje | 55–60 °C | Heet: de warmtepomp moet harder werken |
| Rood | boven 60 °C | Zeer heet: kans op verbranding, vaak het elektrische element (alleen als de hoogste doeltemperatuur het toelaat) |

Je past de grenzen aan in de instellingen van de widget. Het doel wordt verstuurd als je de schuifregelaar loslaat, of even na de laatste tik op − of +.

Zolang het toestel zijn anti-legionellacyclus draait, meldt de widget dat, met de instelling van de cyclus.

### Anti-legionellacyclus

De cyclus is die van het toestel zelf: je zet hem aan en kiest dag, tijd, temperatuur en duur op de bediening van het toestel (installateursmenu, *System configuration → DHW*, laatste pagina). CSNet Manager kan hem niet starten, dus Homey ook niet; de app meldt wanneer hij draait en, aan het eind, wat hij gedaan heeft. Duur en temperatuur worden gemeten bij elke uitlezing van het toestel, ongeveer eens per minuut.

De temperatuur die je op de bediening kunt kiezen, is begrensd door het maximum voor warm water. Zonder het elektrische element in de boiler haalt de warmtepomp alleen ongeveer 55 °C. Dat houdt legionella tegen, maar desinfecteert niet: daarvoor is 60 °C gedurende een uur nodig, of 65 °C gedurende enkele minuten. Wil je hoger, dan moet een installateur het element in de boiler inschakelen.

> Bijvoorbeeld: *Wanneer de anti-legionellacyclus is beëindigd, en de instelling niet bereikt is, stuur een melding met de bereikte temperatuur.*

## Warmtepomp

De binnenunit en wat hij meet. Het apparaat krijgt de naam van het model (Yutaki SC, Yutaki S80…) als CSNet die doorgeeft.

| Waarde | Eenheid | Wat het is |
| --- | --- | --- |
| Buitentemperatuur | °C | Gemeten door de buitenvoeler van het toestel. |
| Aanvoertemperatuur water | °C | Water dat de warmtepomp verlaat, richting de verwarming. |
| Retourtemperatuur water | °C | Water dat terugkomt van de verwarming. |
| Doeltemperatuur water | °C | De watertemperatuur die het toestel nastreeft (weersafhankelijke regeling inbegrepen). |
| Waterdebiet | L/min | Debiet in het watercircuit. Andere eenheden: zie [Eenheden](#eenheden). |
| Waterdruk | bar | Druk in het watercircuit. Andere eenheden: zie [Eenheden](#eenheden). |
| Pompsnelheid | % | Snelheid van de circulatiepomp. |
| Compressor draait | ja/nee | Of de compressor draait. |
| Compressorfrequentie | Hz | Hoe snel hij draait. |
| Ontdooien | ja/nee | De buitenunit is aan het ontdooien. |
| Alarm, Alarmcode | | Aan als het toestel een alarm meldt, met de code zoals op de bediening van het toestel (`18`, `3E`…). |
| Alarm (tekst) | | Wat het alarm betekent, in de taal van Homey, zoals CSNet Manager het uitlegt. De teksten worden bij CSNet Manager opgehaald als er een alarm is. |
| Gezondheid | OK / In de gaten houden / Probleem | Het resultaat van de [bewaking](#bewaking) door de app. |
| Details gezondheid | | Uitleg over het lopende probleem, of de lijst van problemen als het er meerdere zijn. |
| Verbruikte elektriciteit (totaal), Geproduceerde warmte (totaal) | kWh | Sinds de installatie. Zie [Energie en COP](#energie-en-cop). |
| Elektriciteit / Warmte vandaag, deze maand | kWh | |
| COP deze maand, COP over 12 maanden | | Geproduceerde warmte per kWh elektriciteit. |
| Compressorstarts per uur | | Over de laatste 24 uur, zonder warm water en ontdooien. Zichtbaar na een uur getelde tijd. |
| Looptijd compressor | | Mediaan van de van start tot stop geziene runs in de laatste 24 uur, in minuten. |
| Buitentemperatuur (gemiddeld) | °C | Het gemiddelde van de laatste uren, berekend door het toestel. |
| Water uit de warmtepomp | °C | Water uit de warmtewisselaar van de warmtepomp, vóór een bijverwarming of ketel. Lager dan de aanvoertemperatuur: een bijverwarming voegt warmte toe. |
| Warmtevermogen (geschat) | kW | De warmte die de warmtepomp nu aan het water geeft: debiet × temperatuurstijging over de wisselaar. 0 als de pomp stilstaat. |
| Elektrisch vermogen (geschat) | kW | Geschat uit compressor, pomp en ventilator, zonder bijverwarming; een richtwaarde, niet geteld in Homey Energy. |
| Stooklijn | | Per circuit: hoe het toestel de watertemperatuur bepaalt, de vaste temperatuur en de eco-verlaging. Alleen lezen. |
| Elektrische bijverwarming | ja/nee | De elektrische bijverwarming (of een ketel) draait. Die warmte kost 3 tot 4 keer die van de warmtepomp. |
| Elektrisch element boiler | ja/nee | Het elektrische element van de warmwaterboiler draait (toestellen met boiler). |
| Compressorstroom | A | Zoals het toestel hem meldt, in hele ampères. |
| Persgas compressor | °C | Koudemiddelgas uit de compressor. Meestal 50 tot 90 °C tijdens het draaien. |
| Verdamper (buitenunit) | °C | Koudemiddel in de buitenunit: enkele graden onder de buitenlucht tijdens het draaien. |
| Koudemiddel gasleiding, vloeistofleiding | °C | Koudemiddel bij de binnenwisselaar. |
| Hoge druk, lage druk koudemiddel | bar | Bij toestellen met de sensoren (de lage druk ontbreekt bij veel toestellen). |
| Mengklep | % | Opening van de klep van een tweede, gemengd circuit. |

Een waarde die het toestel niet heeft (een voeler die niet geplaatst is), blijft leeg.

De waarden van het koudemiddelcircuit, de bijverwarmingen, het warmtevermogen en de boilervoelers verschijnen op het apparaat zodra het toestel ze voor het eerst meldt.

**Flow-kaarten**

| Kaart | Soort |
| --- | --- |
| Er is een alarm (tokens: Alarmcode, Beschrijving, Oorsprong, Te controleren) | Wanneer |
| Een meting is veranderd (token: Waarde) | Wanneer |
| Een meting is (niet) hoger dan | En |
| Een meting is gedaald onder / Een meting is gestegen boven (token: Waarde) | Wanneer |
| De compressor is gestart / De compressor is gestopt | Wanneer |
| Ontdooien is begonnen / Ontdooien is beëindigd | Wanneer |
| De compressor draait (niet) | En |
| Ontdooien is (niet) bezig | En |
| De bijverwarming is gestart / gestopt | Wanneer |
| De bijverwarming is (niet) aan | En |

De meetkaarten bieden de buitentemperatuur, de watertemperaturen (aanvoer, retour, doel), het waterdebiet en de waterdruk, de pompsnelheid, de compressorfrequentie, de elektriciteit en warmte van vandaag, en de COP van de maand en over 12 maanden. De waarde is in de eenheid van de meting (°C, L/min, bar, %, Hz, kWh). Bijvoorbeeld: *Wanneer* buitentemperatuur is veranderd, *en* buitentemperatuur is niet hoger dan 2, *dan* stuur een melding.

Ze bieden ook de gemiddelde buitentemperatuur, het water uit de warmtepomp, het persgas van de compressor, de verdamper en de koudemiddelleidingen, de compressorstroom, de koudemiddeldrukken en het geschatte warmtevermogen.

De kaarten *is gedaald onder* en *is gestegen boven* gaan één keer af, op het moment dat de meting de waarde passeert. Bijvoorbeeld: *Wanneer* waterdruk is gedaald onder 1,1, *dan* stuur me een melding.

Homey voegt ook zijn eigen kaarten toe voor het alarm en de elektriciteitsmeter.

## Bewaking

De app controleert de warmtepomp bij elke uitlezing en laat je weten als hij niet werkt zoals het hoort, vaak al voordat het toestel zelf een alarm geeft. Hij vat ook elke dag samen en vergelijkt de dagen, om te waarschuwen voor een storing die eraan komt: een klein lek, een filter dat dichtslibt, een rendement dat daalt. Dit vervangt het jaarlijkse onderhoud niet en kan niet elk mechanisch defect voorspellen: de app ziet metingen en trends die afwijken van normaal.

| Controle | Wanneer de app hem meldt | Ernst | Wat het kan betekenen |
| --- | --- | --- | --- |
| Toestel meldt zich niet | CSNet Manager heeft al 2 u niets van het toestel gehoord (vanaf 30 min alleen genoteerd) | Probleem | Stroomstoring, wifi, module ATW-IOT-01. De andere controles pauzeren: de waarden zijn niet meer actueel. |
| Lage waterdruk | Onder de laagste druk bij twee metingen met een minuut ertussen | Probleem | Druk bijvullen, lek |
| Daling van de waterdruk | Een daling van 0,5 bar binnen een uur. Een kleinere (0,2 bar of meer onder de gewone druk van de laatste 3 u) wordt alleen genoteerd; twee keer in 7 dagen: *In de gaten houden* | Probleem, of In de gaten houden | Lek, druppelend overdrukventiel, ontluchten |
| Hoge waterdruk | 3 bar of meer, waar het overdrukventiel opent. 10 min boven de hoogste druk (2,5 bar) wordt alleen genoteerd | Probleem | Expansievat zonder voordruk, te vol circuit |
| Slechte watercirculatie | De pomp draait maar het debiet blijft 5 min onder het minimum. Met een bevestigd model: ook onder de beveiligingswaarde van Hitachi (13,3 L/min bij 4 tot 6 pk) na 5 min verwarmen, en helemaal geen debiet vanaf de tweede meting | Probleem | Verstopt filter, lucht in het circuit, gesloten kraan |
| Debiet buiten het bereik van het model (bevestigd model) | 5 min stabiel verwarmen onder of boven het bereik: alleen genoteerd; drie keer in 7 dagen eronder: *In de gaten houden* | In de gaten houden | Watercircuit nakijken |
| Geen warmte geproduceerd | Compressor draait 45 min met minder dan 1 °C verschil tussen aanvoer- en retourwater | Probleem | De warmtepomp draait zonder te verwarmen |
| Water haalt doel niet | Aanvoerwater na 2 u draaien meer dan 5 °C onder het doel | In de gaten houden | Te weinig vermogen, instellingen nakijken |
| Korte cycli | Meer compressorstarts in een uur dan de grens (6), warm water en ontdooien niet meegeteld. Ook herhaalde korte looptijden: twee uur na elkaar met 4 starts per uur of meer en een mediane looptijd van hooguit 10 min worden alleen genoteerd; op 3 van 14 dagen: *In de gaten houden* | In de gaten houden | Slijtage van de compressor, instellingen nakijken |
| Boiler haalt zijn doel niet | De boiler 6 uur lang 8 °C of meer onder zijn doel, warm water aan en geen weekprogramma | In de gaten houden | Geblokkeerde warmwaterbereiding, driewegklep of element |
| Persgas compressor te heet | 10 min persgas boven de grens (100 °C): alleen genoteerd; drie keer in 7 dagen: *In de gaten houden* | In de gaten houden | Tekort aan koudemiddel, vuile buitenunit, te hoge watertemperatuur |
| Tekenen van koudemiddeltekort (experimenteel, standaard uit) | Gedurende een uur stabiel draaien: persgas meer dan 50 °C boven het water **en** buitenunit meer dan 14 °C onder de lucht | In de gaten houden | Koudemiddellek: bel een koeltechnicus |
| Ontdooibeurt te lang | Een ontdooibeurt van meer dan 15 min wordt alleen genoteerd; drie keer in 7 dagen: *In de gaten houden* | In de gaten houden | Buitenunit bevroren of ondergesneeuwd, condenswater kan niet weg |
| Te vaak ontdooien | Meer dan 4 ontdooibeurten in 2 uur worden alleen genoteerd; drie keer in 7 dagen: *In de gaten houden* | In de gaten houden | Vuile of bevroren buitenunit, ventilator, ontdooisensor |
| Bijverwarming bij zacht weer | Bijverwarming een uur aan terwijl de buitentemperatuur boven een grens ligt (5 °C) | In de gaten houden | Warmtepomp redt het niet, bijverwarming staat te vroeg ingesteld |
| Waterdruk daalt langzaam | De laagste druk van elke dag daalt gestaag (0,07 bar per week of meer), tussen dagen met even warm retourwater (binnen 3 °C), en zou binnen 60 dagen de laagste druk bereiken | In de gaten houden | Klein lek, druppelend overdrukventiel, expansievat dat opgepompt moet worden |
| Waterdebiet daalt | 20 % minder water bij dezelfde pompsnelheid dan de week ervoor | In de gaten houden | Filter of vuilafscheider slibt dicht, lucht, slib |
| Rendement daalt | Dag-COP van de verwarming van de laatste dagen 20 % lager dan op eerdere dagen bij vergelijkbare buitentemperatuur (±3 °C) en een vergelijkbare warmtevraag. Warm water, koelen, zwembad en dagen met minder dan 10 kWh verwarming tellen niet mee | In de gaten houden | Vuile buitenunit, koudemiddel, ventilator of klep, nieuwe instellingen |

Hoe het werkt:

- **Geen melding voor een kortstondige hapering.** Elke afwijking moet de aangegeven tijd duren voordat ze gemeld wordt, en een probleem wordt één keer gemeld, tot het voorbij is.
- **Alleen genoteerd.** Wat *alleen genoteerd* wordt, staat bij de gebeurtenissen onder [Onderhoud en diagnose](#onderhoud-en-diagnose). De **Gezondheid** verandert niet, er verschijnt geen waarschuwing, er start geen Flow-kaart en er komt niets in de tijdlijn.
- **Uitzetting is geen lek.** Warm water verhoogt de druk: de drukdaling vergelijkt alleen metingen bij een vergelijkbare watertemperatuur (hooguit 3 °C verschil), in dezelfde bedrijfsstand, met de pomp in dezelfde toestand en op een vergelijkbare snelheid. Er is een uur aan zulke metingen nodig.
- **Ontdooien en koelen** tellen niet als verwarmen.
- **Warm water.** Terwijl de boiler wordt opgewarmd, kan de aanvoervoeler van het verwarmingscircuit veel kouder aangeven dan de retour: *Geen warmte geproduceerd*, *Water haalt doel niet* en de tekenen van koudemiddeltekort wachten, en hun wachttijden beginnen daarna opnieuw. De boiler heeft zijn eigen controle, *Boiler haalt zijn doeltemperatuur niet* (niet met een weekprogramma).
- **Wanneer een probleem voorbij is.** Een lage druk moet 5 min iets boven het minimum blijven (0,05 bar). Na een daling moet de druk terug in de buurt van de waarde van vóór de daling komen, of een uur stabiel blijven tussen de twee grenzen. Bij verwarmen moet er weer minstens 2 °C verschil zijn tussen aanvoer- en retourwater. Wat gemeld wordt omdat het zich herhaalde, blijft staan tot er 7 dagen zonder nieuwe keer voorbij zijn. Een ontbrekende of verouderde meting beëindigt niets.
- **Na werken aan de installatie.** Noteer ze onder Onderhoud en diagnose: wat met het verleden wordt vergeleken (druk, debiet of COP, naargelang het werk), begint opnieuw.
- Lopende problemen blijven bewaard als de app herstart: ze worden geen tweede keer gemeld.
- **Trends over meerdere dagen.** Om middernacht vat de app de dag samen: de laagste waterdruk (bij het koudste water, zodat uitzetting geen lek verbergt), het debiet bij elke snelheidsstap van de pomp, de COP van de verwarming van de dag, de gemiddelde buitentemperatuur, de looptijd, de ontdooibeurten en de minuten bijverwarming. 45 dagen worden op de Homey bewaard. De druktrend heeft 5 dagen nodig met ongeveer even warm retourwater (kouder water heeft ook zonder lek een lagere druk), de debiettrend 6 dagen, de COP-trend 2 recente dagen en 4 eerdere dagen bij vergelijkbare buitentemperatuur en warmtevraag, allemaal met minstens 10 kWh verwarming: deze controles beginnen na de eerste dagen. De druktrend vertelt over hoeveel dagen de druk in het huidige tempo de laagste druk bereikt.
- **De waarden van het koudemiddelcircuit zijn grof.** De controle op koudemiddeltekort gebruikt eenvoudige temperatuurverschillen die ook van het weer en de watertemperatuur afhangen: hij staat standaard uit; zet hem aan om het te proberen, en laat ons weten wat je ziet.

**Op de hoogte blijven**

- De capability **Gezondheid** springt op *In de gaten houden* of *Probleem*, en **Details gezondheid** zegt wat je moet controleren. Wat alleen genoteerd is, verandert die niet.
- Het alarm **Probleem gedetecteerd** (het *Probleem*-alarm van Homey) gaat aan bij een *Probleem* (niet bij *In de gaten houden*) en als het toestel zelf een alarm geeft. Zet de statusindicator van het apparaat op dit alarm: de tegel van de warmtepomp toont dan "Probleem". Homey kiest de kleur van de tegel. Dit alarm brengt ook de Flow-kaarten van Homey mee: *Er is een probleem gedetecteerd*, *Het probleem is opgelost* en *Er is een probleem*.
- Zolang er een probleem of een punt *In de gaten houden* loopt, toont het apparaat een Homey-**waarschuwing** met de details; die verdwijnt zodra alles weer normaal is.
- **Dashboard-widget: Gezondheid van de warmtepomp.** Zet hem op een dashboard en kies je warmtepomp. Hij toont een groen (*Alles in orde*), oranje (*In de gaten houden*) of rood (*Probleem*) label, elk lopend probleem met het begintijdstip en wat je moet controleren, het eigen alarm van het toestel als het er een geeft, en de waterdruk en het debiet.

  ![Widget Gezondheid van de warmtepomp](images/widget-heatpump-health.png)
- Elk *Probleem*, en het einde ervan, komt in de Homey-**tijdlijn**, net als de alarmen van het toestel. Punten *In de gaten houden* komen er alleen in als **Ook punten voor de volgende onderhoudsbeurt melden** aanstaat. **Melden in de tijdlijn** zet alles uit.
- De kaart *Probleem gedetecteerd* loopt niet steeds opnieuw voor een waarde die rond zijn grens schommelt, en *Probleem voorbij* wacht tot het probleem 15 minuten niet is teruggekomen.
- Flow-kaarten, om een pushmelding of een bericht te sturen of een lamp aan te zetten:

| Kaart | Type |
| --- | --- |
| Probleem gedetecteerd: *elk probleem* of een bepaald probleem (tokens: Probleem, Details, Ernst) | Wanneer |
| Probleem voorbij: *elk probleem* of een bepaald probleem (dezelfde tokens) | Wanneer |
| Een probleem is (niet) gaande | En |

**Probleem gedetecteerd** start bij *Problemen* en bij punten *In de gaten houden* (zie de token *Ernst*), en opnieuw als een punt een *Probleem* wordt.

Bijvoorbeeld: *Wanneer* er een probleem is gedetecteerd (*elk probleem*), *dan* stuur een pushmelding met de tokens *Probleem* en *Details*.

**Aanbevolen Flows voor meldingen**

Niet elk probleem verdient dezelfde melding. Een lek, of een warmtepomp die midden in de winter stopt met verwarmen, mag je wakker maken; korte cycli kunnen tot de volgende dag wachten. Een paar Flows om mee te beginnen, pas ze aan naar wens:

| Flow | Wanneer | En | Dan |
| --- | --- | --- | --- |
| **1. Dringend: lek of verwarming uitgevallen** | Probleem gedetecteerd: *daling van de waterdruk*, *lage waterdruk*, *hoge waterdruk*, *slechte watercirculatie*, *geen warmte geproduceerd* (één Flow per probleem, of één Flow met meerdere *Wanneer*-kaarten) | | Pushmelding naar alle gebruikers: *Probleem* en *Details*; een lamp rood zetten |
| **2. Vorstgevaar** | Probleem gedetecteerd: *toestel meldt zich niet* (na 2 u stilte) | Buitentemperatuur is niet hoger dan 3 | Dringende pushmelding: "De warmtepomp reageert niet meer en het vriest: controleer de stroomonderbreker en de wifi-module" |
| **3. Alarm van het toestel** | Er is een alarm | | Pushmelding met *Alarmcode*, *Beschrijving* en *Te controleren* |
| **4. Binnenkort druk bijvullen** | Waterdruk is gedaald onder 1,2 | | Gewone melding: "Vul binnenkort de druk van het verwarmingscircuit bij" (vóór de grens van 1 bar) |
| **5. In de gaten houden** | Probleem gedetecteerd: *water haalt doel niet*, *korte cycli*, *boiler haalt zijn doel niet* | | Gewone melding, of alleen een bericht in de tijdlijn |
| **6. Weer normaal** | Probleem voorbij: *elk probleem* | | Gewone melding: *Probleem* "voorbij"; de rode lamp uitzetten |
| **7. Dagelijkse herinnering** | Elke dag om 9:00 | Een probleem is gaande | Gewone melding met *Details gezondheid* van de warmtepomp |

Tips:

- **Wil je dat een dringende melding je wakker maakt**, laat dan de meldingen van de Homey-app door via Focus / Niet storen op je telefoon, of gebruik een meldingsapp die prioriteiten kent (Pushover, Telegram…), en houd de hoogste prioriteit voor Flows 1 en 2.
- **Waarschuw iemand anders** als je weg bent: voeg de persoon die op het huis let toe als Homey-gebruiker, of stuur een sms of e-mail met een geschikte app.
- **Een lamp of ledstrip** die van kleur verandert, is een goed signaal voor het hele huishouden: rood voor een probleem, oranje voor *In de gaten houden*.
- **Geen automatische actie op de warmtepomp** in deze Flows: de verwarming uitzetten bij een lek lost het lek niet op, en een warmtepomp die in de winter stilstaat, kan bevriezen. Laat de beslissing aan een mens.

**Instellingen** (apparaat Warmtepomp → Instellingen → Bewaking)

| Instelling | Standaard | |
| --- | --- | --- |
| Melden in de tijdlijn | ja | Problemen en alarmen van het toestel |
| Ook punten voor de volgende onderhoudsbeurt melden | nee | Ook punten *In de gaten houden* in de tijdlijn |
| Waterdruk bewaken | ja | Laag, hoog en daling |
| Laagste druk | 1 bar | De waarde van je installateur is het beste: die staat vaak op de manometer of in het onderhoudsboekje. |
| Hoogste druk | 2,5 bar | Erboven wordt alleen genoteerd. Een *Probleem* wordt gemeld bij 3 bar, waar het overdrukventiel opent. |
| Drukdaling | 0,2 bar | Onder de gewone druk van de laatste 3 uur: alleen genoteerd. |
| Watercirculatie bewaken | ja | |
| Laagste debiet | 5 L/min | Je toestel geeft het debiet in stappen van ongeveer 1,7 L/min. Een bevestigd model voegt de beveiligingswaarde van Hitachi toe. |
| Warmteproductie bewaken | ja | Geen warmte geproduceerd, water haalt doel niet |
| Korte cycli bewaken | ja | |
| Maximaal aantal starts per uur | 6 | |
| Korte cycli: starts per uur | 4 | In elk van twee uren na elkaar |
| Korte cycli: mediane looptijd (minuten) | 10 | |
| Korte cycli: dagen voor een waarschuwing | 3 | Van de 14 dagen |
| Verbinding van het toestel bewaken | ja | |
| Compressor en ontdooien bewaken | ja | Persgas te heet, ontdooibeurt te lang of te vaak |
| Hoogste persgastemperatuur | 100 °C | |
| Koudemiddeltekort bewaken (experimenteel) | nee | |
| Bijverwarming bewaken | ja | |
| Bijverwarming niet nodig boven | 5 °C | Je installateur heeft misschien een lager punt ingesteld (vaak -5 tot 0 °C). |
| Trends over meerdere dagen bewaken | ja | Druk, debiet en COP die dalen |

De standaardgrenzen zijn gangbare waarden voor een lucht-waterwarmtepomp, geen waarden van Hitachi; alleen een bevestigd model voegt de cijfers van Hitachi toe. Kijk na een week of twee naar de gewone waarden van je installatie (waterdruk, debiet) in de geschiedenis van Homey en pas de grenzen aan als dat nodig is. Met één meting per minuut zie je een compressorstart van minder dan een minuut niet.

**Minder vaak uitlezen.** In de instellingen van de app (Homey-app → Meer → Apps → CSNet Home → Instellingen) kan CSNet Manager elke 1, 2, 5 of 10 minuten worden uitgelezen. Elke minuut geeft de nauwkeurigste bewaking; bij 5 of 10 minuten kunnen korte cycli en korte ontdooibeurten onopgemerkt blijven, en worden problemen een uitlezing later gemeld. De trends hebben er geen last van.

**Als CSNet Manager de app weigert.** In de instellingen van de app kun je de gemelde browser (user agent) wijzigen. Laat anders leeg.

**Elke minuut een meting.** In dezelfde instellingen bewaart *Elke minuut een meting bewaren* de metingen van de warmtepomp op je Homey, één CSV-bestand per dag, om het tellen van cycli te controleren of twee instellingen te vergelijken. Standaard uit. Kies een dag en dan **Deze dag exporteren**: kopieer de tekst of download het bestand (downloaden werkt mogelijk niet in de mobiele app). Tijden in UTC, waarden gescheiden door puntkomma's met een decimale punt, onbekend blijft leeg. De bestandsnamen zijn niet te raden, maar Homey vraagt geen aanmelding voor bestanden van een app: exporteer via de instellingen en deel geen bestandsadres. **Alle opnames wissen** verwijdert alle dagen, en ook de lange geschiedenis die daaruit is samengevat.

## Onderhoud en diagnose

In de instellingen van de app. Dit deel leest alleen: geen enkele instelling van de warmtepomp wordt gewijzigd. De rapporten steunen op de metingen per minuut: zet eerst **Elke minuut een meting bewaren** aan; wat niet is opgeslagen, kan niet worden getoond.

- **Model van de warmtepomp.** Kies het en vink **Ik heb het typeplaatje gecontroleerd** alleen aan als je dat gedaan hebt: alleen een bevestigd model gebruikt de grenzen van Hitachi. De profielen dekken de Yutaki S en S Combi op R410A.
- **Onderhoudsrapport.** Kies een periode en **Beknopt** (2 pagina's, 3 bij lange notities) of **Uitgebreid** (met alle onderdelen ongeveer 11 pagina's), voeg je notities toe, bekijk het voorbeeld en haal dan de pdf, de csv van de gebeurtenissen of de csv van de gegevens op. Het uitgebreide rapport kan twee perioden, de dagen rond een ingreep, twee waargenomen pompsnelheden of twee vastgelegde instellingswijzigingen vergelijken. De csv-bestanden van een rapport volgen de taal van je Homey (komma's en decimale punten in het Engels; puntkomma's en decimale komma's in het Frans, Nederlands en Duits), net als hun namen. Zolang het model niet bevestigd is, zegt het rapport alleen welk het waarschijnlijk is. Lukt downloaden niet in de mobiele app, open dan de instellingen op my.homey.app.
- **Gebeurtenissen en ingrepen.** Gebeurtenissen zijn ingedeeld in niveaus: 1 een alarm dat het toestel stillegt of een ernstige elektrische of koeltechnische storing meldt; 2 een probleem of een ander alarm; 3 een punt voor de volgende onderhoudsbeurt; 4 alleen genoteerd. Bevestig en becommentarieer ze. Noteer wat er is gedaan (bijvullen, filter reinigen, nieuwe pompsnelheid…), koppel het aan gebeurtenissen en wijzig het later.
- **Gegevens op Homey.** Hoelang de metingen per minuut (standaard 90 dagen) en de lange geschiedenis (400 dagen) worden bewaard, hoelang ingrepen worden bewaard (allemaal, tenzij je een duur kiest), de gebruikte ruimte en **Alle onderhoudsgegevens verwijderen**: metingen, geschiedenis, gebeurtenissen en ingrepen van alle warmtepompen.

Het rapport bevat geen account of apparaatnaam; je notities worden afgedrukt zoals je ze schrijft. Alles, met elke drempel en de bekende beperkingen, staat in [maintenance.md](maintenance.md) (Frans).

## Energie en COP

De cijfers komen uit de energiegegevens die CSNet Manager voor je toestel bijhoudt, dezelfde als op de verbruikspagina van de webapp van CSNet: opgenomen elektriciteit en geproduceerde warmte, voor verwarming, koeling, warm water en zwembad, geteld in **hele kWh**.

- **Verbruikte elektriciteit (totaal)** is een meter die alleen stijgt. Homey Energy gebruikt hem als verbruik van de warmtepomp.
- **Vandaag** en **deze maand** volgen de tijdzone van je Homey. Omdat CSNet in hele kWh telt, gaan ze met sprongen omhoog.
- **COP** is geproduceerde warmte gedeeld door verbruikte elektriciteit. Hij blijft leeg onder 1 kWh elektriciteit.
- De gegevens worden elke 15 minuten opgehaald, en CSNet werkt ze ongeveer eens per uur bij.

Hoe CSNet de elektriciteit meet, hangt af van je installatie (een elektriciteitsmeter die op het toestel is aangesloten, of een schatting van Hitachi zelf). Vergelijk met je eigen meter als je exacte cijfers nodig hebt.

## Hoe actueel de waarden zijn

- Metingen: standaard elke minuut; elke 2, 5 of 10 minuten als je dat in de instellingen van de app kiest.
- Nadat je iets verandert: opnieuw uitgelezen na 5 en 30 seconden. De waarde die je instelde, blijft intussen op het scherm staan, tot 3 minuten lang, omdat CSNet even nodig heeft om opdrachten uit te voeren.
- Energie: elke 15 minuten.
- Opdrachten worden één voor één verstuurd, met 1,5 seconde ertussen, zoals de webapp van CSNet dat doet.

## Eenheden

De app werkt in °C, bar en L/min. Voor andere eenheden open je de instellingen van de app in Homey (**Apps → CSNet Home**, dan de instellingen) en kies je elke grootheid:

| Grootheid | Keuzes |
|---|---|
| Temperatuur | Zoals de Homey, Celsius (°C), Fahrenheit (°F) |
| Waterdruk | Zoals de Homey, bar, psi, kilopascal (kPa) |
| Waterdebiet | Zoals de Homey, liter per minuut (L/min), Amerikaanse gallon per minuut (gal/min), kubieke meter per uur (m³/h) |

**Zoals de Homey**, de standaard, volgt het eenhedenstelsel van de Homey: metrisch geeft °C, bar en L/min, imperiaal geeft °F, psi en gal/min.

De keuze geldt voor:

- de temperaturen, druk en debiet van de widgets;
- de **Waterdruk** en het **Waterdebiet** van de warmtepomp, op het apparaat en in Insights (eerdere waarden blijven in de eerdere eenheid);
- de teksten van de bewaking, de waarschuwing op het apparaat en de meldingen;
- de Flow-kaarten van de metingen van de warmtepomp (de waarde die je opgeeft en die ze vergelijken), en de temperaturen van de anti-legionellakaarten.

Ze verandert niet:

- de temperaturen op de tegels van de apparaten en de thermostaatkaarten van Homey: Homey toont ze in zijn eigen eenheid;
- de instellingen van apparaten en widgets (bewakingsdrempels, maximum warm water, kleurgrenzen van de widgets), die in °C, bar en L/min blijven;
- de stap van de knoppen van de widgets: 0,5 °C of 1 °C, dus 0,9 °F of 1,8 °F.

## Problemen oplossen

| Je ziet | Wat je doet |
| --- | --- |
| *CSNet Manager weigerde de inloggegevens. Repareer het apparaat om ze opnieuw in te voeren.* | Je wachtwoord is veranderd, of CSNet heeft het meerdere keren geweigerd. De app probeert het dan nog maar elke 6 uur, zodat het account niet geblokkeerd raakt. Kies **Repareren** op een apparaat en log opnieuw in. |
| *CSNet Manager antwoordt niet. De app blijft het proberen.* | CSNet Manager (of je internet) is al ongeveer 3 minuten onbereikbaar. De apparaten komen vanzelf terug. Controleer of de app CSNET Home werkt. |
| *Deze zone hoort niet meer bij de CSNet Manager-installatie.* | Het circuit of de boiler is verwijderd of opnieuw aangemaakt in CSNet. Verwijder het apparaat en voeg het opnieuw toe. |
| *CSNet Manager heeft de opdracht niet aanvaard. Probeer het later opnieuw.* | Probeer het iets later opnieuw. Blijft het gebeuren, controleer dan of dezelfde wijziging werkt in de app CSNET Home. |
| Een waarde blijft hangen of klopt niet | Vergelijk met de app CSNET Home en [open een issue](https://github.com/Volfieldd/homey-csnet/issues) met het model van je warmtepomp. |

Na meerdere mislukte inlogpogingen wacht de app steeds langer voordat hij het opnieuw probeert (van 1 minuut tot 30 minuten), zodat CSNet je account niet blokkeert. Weigert CSNet het wachtwoord drie keer op rij, dan probeert de app het nog maar elke 6 uur, tot je een apparaat repareert. Deze pauze blijft gelden na een herstart van de app of de Homey.

## Privacy

Je gebruikersnaam en wachtwoord van CSNet Manager worden bewaard in de instellingen van de app op je Homey en alleen naar CSNet Manager (www.csnetmanager.com) gestuurd. De app stuurt niets naar ergens anders. Verwijder je het laatste apparaat van de app, of sluit je het toevoegen zonder een apparaat toe te voegen, dan vergeet hij ze.

## Je CSNet-account beschermen

Wie op je CSNet Manager-account inlogt, kan de verwarming en het warme water van het huis veranderen. Hier lees je hoe de app met je inloggegevens omgaat, en wat je zelf kunt doen.

**Wat de app doet**

- Het wachtwoord wordt bij CSNet gecontroleerd voordat het bewaard wordt: een geweigerd wachtwoord wordt niet bewaard.
- Het wordt **als platte tekst** bewaard in de instellingen van de app op de Homey. Homey biedt apps geen versleutelde kluis, en CSNet kent geen toegang met tokens: de app moet het wachtwoord bewaren om opnieuw in te loggen als de sessie verloopt.
- Het wordt alleen naar de site van CSNet Manager gestuurd, via HTTPS. De app volgt geen doorverwijzing naar een andere site, schrijft het nooit in zijn logs en toont het nooit.
- De sessie (cookies) staat alleen in het geheugen: herstart je de app, dan is ze weg.
- Verwijder je het laatste apparaat van de app, of sluit je het toevoegen zonder apparaat, dan worden gebruikersnaam en wachtwoord gewist.

**Wat je zelf kunt doen**

- **Een apart account alleen voor Homey (aangeraden).** Met CSNet Manager kun je een andere gebruiker uitnodigen voor je installatie:
  1. neem een e-mailadres dat je nergens anders voor gebruikt;
  2. nodig dat adres vanuit je CSNet Manager-account uit voor je installatie;
  3. accepteer de uitnodiging op dat adres en kies een wachtwoord dat je nergens anders gebruikt;
  4. log één keer in met dat account in de app CSNET Home en controleer of je er een doel mee kunt veranderen: de Homey-app heeft dezelfde rechten nodig;
  5. gebruik dat account, niet het jouwe, om de apparaten in Homey toe te voegen (of kies **Repareren** op een bestaand apparaat om van account te wisselen).

  Je kunt de toegang van Homey op elk moment afsluiten door die gebruiker uit de installatie te verwijderen, zonder aan je hoofdaccount of de app CSNET Home op je telefoon te komen.
- **Anders: een wachtwoord dat je alleen voor CSNet gebruikt.** Gebruik niet opnieuw dat van je e-mail of van een andere dienst: lekt het uit de Homey, dan ligt alleen CSNet bloot.
- **Bescherm de Homey zelf.** Op een Homey Self-Hosted Server staan de instellingen van de apps op de machine die de server draait: beperk wie erbij kan, en versleutel of bescherm de back-ups. HomeyScript-scripts en apps met volledige toegang tot Homey kunnen in principe de instellingen van andere apps lezen: installeer alleen wat je kent.
- **Twijfel je**, verander dan het wachtwoord op csnetmanager.com en kies daarna **Repareren** op een apparaat van de app om het nieuwe in te voeren.

## Dankwoord

Deze app is een port van [CSNet Home for Home Assistant](https://github.com/mmornati/home-assistant-csnet-home) door Marco Mornati (@mmornati) en zijn bijdragers. Zie [CREDITS.md](../CREDITS.md).
