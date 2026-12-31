# Benutzerhandbuch

*[English](user-guide.md) · [Français](guide-utilisateur.md) · [Nederlands](gebruikershandleiding.md)*

CSNet Home verbindet Homey über die Cloud von CSNet Manager mit einer Hitachi Luft-Wasser-Wärmepumpe. Dieses Handbuch erklärt das Hinzufügen der Geräte, die drei Gerätearten, ihre Einstellungen und Flow-Karten, die Energiewerte und was bei Problemen zu tun ist.

- [Vor dem Start](#vor-dem-start)
- [Geräte hinzufügen](#geräte-hinzufügen)
- [Heizzone](#heizzone)
- [Warmwasser](#warmwasser)
- [Wärmepumpe](#wärmepumpe)
- [Überwachung](#überwachung)
- [Energie und COP](#energie-und-cop)
- [Wie aktuell die Werte sind](#wie-aktuell-die-werte-sind)
- [Einheiten](#einheiten)
- [Fehlerbehebung](#fehlerbehebung)
- [Datenschutz](#datenschutz)
- [Ihr CSNet-Konto schützen](#ihr-csnet-konto-schützen)
- [Danksagung](#danksagung)

## Vor dem Start

Sie benötigen:

- Homey Pro oder Homey Self-Hosted Server, Version 12.11.0 oder neuer;
- eine Hitachi-Wärmepumpe mit dem Modul **ATW-IOT-01**, die in der Handy-App CSNET Home funktioniert;
- den Benutzernamen und das Passwort Ihres **CSNet Manager**-Kontos (csnetmanager.com). Lesen Sie zuerst [Ihr CSNet-Konto schützen](#ihr-csnet-konto-schützen): Ein zweites Konto nur für Homey wird empfohlen.

Alles läuft über die Cloud von Hitachi: Wenn die App CSNET Home Ihre Wärmepumpe nicht erreicht, erreicht Homey sie auch nicht.

## Geräte hinzufügen

1. In der Homey-App: *Geräte → + → CSNet Home*.
2. Wählen Sie die Geräteart: **Heizzone**, **Warmwasser** oder **Wärmepumpe**.
3. Beim ersten Mal melden Sie sich mit Ihrem CSNet Manager-Konto an. Bei den nächsten Geräten entfällt dieser Schritt.
4. Wählen Sie die Geräte aus, die Sie hinzufügen möchten. Die Liste zeigt, was Ihre Anlage hat: eine Heizzone pro Heizkreis (C1, C2), einen Warmwasserspeicher, eine Wärmepumpe pro Inneneinheit.

Alle Geräte teilen sich eine Verbindung zu CSNet Manager. Um das Konto zu wechseln, verwenden Sie **Reparieren** bei einem beliebigen Gerät (*Gerät → Einstellungen → Reparieren*) und melden sich erneut an.

## Heizzone

Ein Heizkreis (C1 oder C2), geregelt über die Raumtemperatur (mit Raumthermostat) oder über die Wassertemperatur. Homey zeigt ihn als Thermostat.

| Wert | Bedeutung |
| --- | --- |
| Ziel-Temperatur | Der Sollwert. Regelung über den Raum: Schritte von 0,5 °C innerhalb der Grenzen des Geräts (standardmäßig 11–35 °C). Regelung über das Wasser: Schritte von 1 °C. |
| Temperatur | Die Temperatur, die der Heizkreis misst (Raum oder Wasser). |
| Thermostat-Modus | **Heizen** oder **Aus**. Geräte, die kühlen oder im Automatikbetrieb laufen können, bieten auch **Kühlen** und **Auto**. |
| Komfort / Eco | Der Komfort- oder Eco-Sollwert des Heizkreises, wie am Regler des Geräts. Nur bei Heizkreisen, die ihn haben. |
| Betrieb | Was der Heizkreis gerade tut: heizt, Sollwert erreicht, aus und so weiter. |
| Wochenprogramm aktiv | An, solange ein Wochenprogramm (in CSNet Manager oder an der Bedienung des Geräts eingestellt) den Heizkreis steuert: es kann den Sollwert beim nächsten Schaltpunkt ändern, nach einer Änderung aus Homey. |

**Flow-Karten**

| Karte | Art |
| --- | --- |
| Komfort / Eco hat sich geändert (*Komfort oder Eco*, *Komfort*, *Eco*) | Wenn |
| Komfort / Eco ist (nicht) … | Und |
| Komfort / Eco einstellen | Dann |
| Betrieb hat sich geändert (Token: Betrieb) | Wenn |
| Der Heizkreis heizt oder kühlt (nicht) | Und |
| Ein Wochenprogramm steuert den Heizkreis (nicht) | Und |
| Ein Boost läuft (nicht) | Und |
| Boost starten: Sollwert um … °C anheben | Dann |
| Boost beenden | Dann |

**Boost.** *Boost starten* hebt den Sollwert für eine Weile an, zum Beispiel um Solarüberschuss als Wärme im Betonestrich zu speichern; *Boost beenden* nimmt genau das zurück, was er hinzugefügt hat. Ein neuer Boost ersetzt den laufenden (zweimal +0,5 °C ergibt +0,5 °C, nicht +1), ein zwischenzeitlich geänderter Sollwert bleibt erhalten, und der Sollwert driftet nicht, wenn die beiden Karten nicht paarweise laufen. Die Anhebung wird auf die Schrittweite des Heizkreises gerundet (ganze Grad bei wassergeführten Heizkreisen) und in seinen Grenzen gehalten.

**Dashboard-Widget: Heizung.** Fügen Sie es einem Homey-Dashboard hinzu und wählen Sie eine Heizzone. Es zeigt die Temperatur, was der Heizkreis tut (eine Flamme, solange er heizt), einen Sollwert-Schieberegler mit farbigen Bereichen, die Tasten − und +, die Ein/Aus-Taste und, bei Heizkreisen, die es haben, Komfort / Eco:

| Farbe | Raum (Standard) | Über das Wasser geregelter Heizkreis (Standard) |
| --- | --- | --- |
| Blau | bis 19 °C: Eco | bis 35 °C: niedrig, die Wärmepumpe arbeitet am effizientesten |
| Grün | 19–21 °C: Komfort | 35–45 °C: mittel |
| Orange | 21–23 °C: warm, jedes Grad kostet etwa 7 % mehr | 45–55 °C: hoch, der Wirkungsgrad sinkt |
| Rot | über 23 °C: sehr warm | über 55 °C: sehr hoch |

Die Grenzen ändern Sie in den Einstellungen des Widgets. Leere Felder verwenden die Standardwerte der jeweiligen Heizkreisart. Die Ein/Aus-Taste schaltet zwischen Heizen und Aus um.

Homey fügt seine üblichen Thermostat-Karten hinzu: Ziel-Temperatur, Temperatur, Thermostat-Modus.

## Warmwasser

Der Warmwasserspeicher. Homey zeigt ihn als Warmwasserbereiter.

| Wert | Bedeutung |
| --- | --- |
| Ziel-Temperatur | Der Sollwert des Speichers, von 30 °C bis zur höchsten Solltemperatur (siehe Einstellung unten). |
| Temperatur | Die Temperatur im Speicher. |
| Ein / Aus | Die Warmwasserbereitung. |
| Schnellaufheizung (Boost) | Heizt den Speicher sofort auf, unabhängig vom Zeitplan. Beim Einschalten wird auch das Warmwasser eingeschaltet. |
| Legionellenschutz | Ein, solange das Gerät seinen Legionellenschutz-Zyklus fährt. |
| Betrieb | Was der Speicher gerade tut. |
| Wochenprogramm aktiv | An, solange ein Wochenprogramm das Warmwasser steuert. |
| Speicher oben / unten | °C, die zwei Fühler des Speichers, bei Geräten, die sie haben. |

**Boost automatisch ausschalten.** In den Einstellungen des Warmwassergeräts: *Boost ausschalten, sobald das Wasser warm ist* (der Speicher hat seinen Sollwert erreicht) und *Längster Boost* (in Minuten, 0 für keine Begrenzung). Beide sind standardmäßig aus und gelten auch für einen aus CSNet Manager gestarteten Boost. Sie werden bei jedem Auslesen des Geräts geprüft, sind also auf das Ausleseintervall genau. Während eines Legionellenschutz-Zyklus gilt nur die längste Dauer. Ist das Wasser beim Start schon auf Sollwert, endet der Boost beim nächsten Auslesen.

**Einstellung: Höchste Solltemperatur.** Die meisten Geräte teilen CSNet nicht mit, wie heiß ihr Speicher werden darf. Die App bietet dann bis **60 °C** an. Stellen Sie hier ein, was Ihr Speicher und Ihre Wärmepumpe erlauben, bis 80 °C. Eine niedrigere Grenze, die das Gerät meldet, gilt immer.

**Flow-Karten**

| Karte | Art |
| --- | --- |
| Der Legionellenschutz hat begonnen | Wenn; Token: Sollwert |
| Der Legionellenschutz ist beendet | Wenn; Tokens: Dauer, erreichte Temperatur des kältesten Teils des Speichers, Sollwert, ob der Sollwert erreicht wurde |
| Legionellenschutz läuft (nicht) | Und |
| Betrieb hat sich geändert (Token: Betrieb) | Wenn |
| Das Wasser wird (nicht) erwärmt | Und |
| Ein Wochenprogramm steuert das Warmwasser (nicht) | Und |

Homey fügt eigene Karten für die Ziel-Temperatur, Ein/Aus und den Boost hinzu.

**Dashboard-Widget: Warmwassertemperatur.** Fügen Sie es einem Homey-Dashboard hinzu und wählen Sie Ihr Warmwassergerät. Es zeigt die Temperatur im Speicher, einen Sollwert-Schieberegler mit farbigen Bereichen, die Tasten − und +, den Boost und eine Ein/Aus-Taste:

| Farbe | Bereich (Standard) | Bedeutung |
| --- | --- | --- |
| Blau | bis 45 °C | Eco: lauwarm, am günstigsten zu erwärmen |
| Grün | 45–55 °C | Komfort: Duschen und Spülen |
| Orange | 55–60 °C | Heiß: Die Wärmepumpe muss mehr leisten |
| Rot | über 60 °C | Sehr heiß: Verbrühungsgefahr, oft der Heizstab (nur wenn die höchste Solltemperatur es zulässt) |

Die Grenzen ändern Sie in den Einstellungen des Widgets. Der Sollwert wird gesendet, wenn Sie den Schieberegler loslassen, oder kurz nach dem letzten Tippen auf − oder +.

Während das Gerät seinen Legionellenschutz fährt, zeigt das Widget dies an, mit dem Sollwert des Zyklus.

### Legionellenschutz

Der Zyklus gehört zum Gerät selbst: Sie schalten ihn am Regler des Geräts ein und wählen dort Tag, Uhrzeit, Temperatur und Dauer (Installateurmenü, *System configuration → DHW*, letzte Seite). CSNet Manager kann ihn nicht starten, also kann Homey es auch nicht. Die App meldet, wann er läuft, und am Ende, was er erreicht hat. Dauer und Temperatur werden bei jedem Auslesen des Geräts gemessen, etwa einmal pro Minute.

Die Temperatur, die der Regler zulässt, ist durch das Warmwasser-Maximum begrenzt. Ohne den Elektroheizstab im Speicher schafft die Wärmepumpe allein etwa 55 °C. Das verhindert, dass sich Legionellen vermehren, desinfiziert aber nicht: Eine Desinfektion braucht 60 °C für eine Stunde oder 65 °C für einige Minuten. Für höhere Temperaturen muss ein Installateur den Heizstab des Speichers freigeben.

> Zum Beispiel: *Wenn der Legionellenschutz beendet ist und der Sollwert nicht erreicht wurde, eine Benachrichtigung mit der erreichten Temperatur senden.*

## Wärmepumpe

Die Inneneinheit und ihre Messwerte. Das Gerät trägt den Namen seines Modells (Yutaki SC, Yutaki S80…), wenn CSNet ihn meldet.

| Wert | Einheit | Bedeutung |
| --- | --- | --- |
| Außentemperatur | °C | Gemessen vom Außenfühler des Geräts. |
| Vorlauftemperatur | °C | Wasser, das die Wärmepumpe in Richtung Heizung verlässt. |
| Rücklauftemperatur | °C | Wasser, das von der Heizung zurückkommt. |
| Wasser-Solltemperatur | °C | Die Wassertemperatur, die das Gerät anstrebt (einschließlich witterungsgeführter Regelung). |
| Durchfluss | L/min | Durchfluss im Wasserkreis. Andere Einheiten: siehe [Einheiten](#einheiten). |
| Wasserdruck | bar | Druck im Wasserkreis. Andere Einheiten: siehe [Einheiten](#einheiten). |
| Pumpendrehzahl | % | Drehzahl der Umwälzpumpe. |
| Verdichter läuft | ja/nein | Ob der Verdichter läuft. |
| Verdichterfrequenz | Hz | Wie schnell er läuft. |
| Abtauen | ja/nein | Die Außeneinheit taut ab. |
| Alarm, Alarmcode | | Ein, wenn das Gerät einen Alarm meldet, mit dem Code wie am Regler des Geräts (`18`, `3E`…). |
| Alarm (Text) | | Was der Alarm bedeutet, in der Sprache von Homey, so wie CSNet Manager es angibt. Die Texte werden von CSNet Manager gelesen, wenn ein Alarm auftritt. |
| Zustand | OK / Beobachten / Problem | Das Ergebnis der [Überwachung](#überwachung) durch die App. |
| Zustandsdetails | | Das aktuelle Problem erklärt, oder die Liste der Probleme, wenn es mehrere gibt. |
| Verbrauchter Strom (gesamt), Erzeugte Wärme (gesamt) | kWh | Seit der Installation. Siehe [Energie und COP](#energie-und-cop). |
| Strom heute, Wärme heute, Strom diesen Monat, Wärme diesen Monat | kWh | |
| COP diesen Monat, COP über 12 Monate | | Erzeugte Wärme pro kWh Strom. |
| Verdichterstarts pro Stunde | | Über die letzten 24 Stunden, ohne Warmwasser und Abtauen. Wird nach einer Stunde gezählter Zeit angezeigt. |
| Verdichter-Laufzeit | | Median der vom Start bis zum Stopp gesehenen Läufe der letzten 24 Stunden, in Minuten. |
| Außentemperatur (Mittel) | °C | Der Mittelwert der letzten Stunden, vom Gerät berechnet. |
| Wasser am Wärmepumpenaustritt | °C | Wasser am Austritt des Wärmetauschers der Wärmepumpe, vor einem Zuheizer oder Kessel. Niedriger als die Vorlauftemperatur: ein Zuheizer gibt Wärme dazu. |
| Heizleistung (geschätzt) | kW | Die Wärme, die die Wärmepumpe gerade ins Wasser gibt: Durchfluss × Temperaturanstieg über ihren Wärmetauscher. 0, wenn die Pumpe steht. |
| Elektrische Leistung (geschätzt) | kW | Aus Verdichter, Pumpe und Ventilator geschätzt, ohne Zuheizer; ein Richtwert, nicht in Homey Energy gezählt. |
| Heizkurve | | Je Kreis: wie das Gerät die Wassertemperatur bestimmt, die feste Temperatur und die Eco-Absenkung. Nur lesen. |
| Elektrischer Zuheizer | ja/nein | Der elektrische Zuheizer der Heizung (oder ein Kessel) läuft. Seine Wärme kostet 3- bis 4-mal so viel wie die der Wärmepumpe. |
| Heizstab Speicher | ja/nein | Der elektrische Heizstab des Warmwasserspeichers läuft (Geräte mit Speicher). |
| Verdichterstrom | A | Wie das Gerät ihn meldet, in ganzen Ampere. |
| Heißgas Verdichter | °C | Kältemittelgas am Verdichteraustritt. Meist 50 bis 90 °C im Betrieb. |
| Verdampfer (Außengerät) | °C | Kältemittel im Außenregister: im Betrieb einige Grad unter der Außenluft. |
| Kältemittel Gasleitung, Flüssigkeitsleitung | °C | Kältemittel am inneren Wärmetauscher. |
| Hochdruck, Niederdruck Kältemittel | bar | Bei Geräten mit den Sensoren (der Niederdruck fehlt bei vielen). |
| Mischventil | % | Öffnung des Ventils eines zweiten, gemischten Heizkreises. |

Ein Wert, den das Gerät nicht hat (zum Beispiel ein nicht eingebauter Fühler), bleibt leer.

Die Werte des Kältekreises, die Zuheizer, die Heizleistung und die Speicherfühler erscheinen am Gerät, sobald das Gerät sie zum ersten Mal meldet.

**Flow-Karten**

| Karte | Art |
| --- | --- |
| Ein Alarm wurde ausgelöst (Tokens: Alarmcode, Beschreibung, Herkunft, Zu prüfen) | Wenn |
| Ein Messwert hat sich geändert (Token: Wert) | Wenn |
| Ein Messwert ist (nicht) über einem Wert | Und |
| Ein Messwert ist gefallen unter / Ein Messwert ist gestiegen über einen Wert (Token: Wert) | Wenn |
| Der Verdichter ist gestartet / Der Verdichter hat gestoppt | Wenn |
| Abtauen hat begonnen / Abtauen ist beendet | Wenn |
| Der Verdichter läuft (nicht) | Und |
| Abtauen läuft (nicht) | Und |
| Der Zuheizer hat eingeschaltet / ausgeschaltet | Wenn |
| Der Zuheizer ist (nicht) eingeschaltet | Und |

Die beiden Messwert-Karten bieten die Außentemperatur, die Wassertemperaturen (Vorlauf, Rücklauf, Sollwert), den Durchfluss und den Wasserdruck, die Pumpendrehzahl, die Verdichterfrequenz, den Strom und die Wärme des Tages sowie den COP des Monats und über 12 Monate. Der Wert gilt in der Einheit des Messwerts (°C, L/min, bar, %, Hz, kWh). Zum Beispiel: *Wenn* die Außentemperatur sich geändert hat, *und* sie nicht über 2 ist, *dann* eine Benachrichtigung senden.

Sie bieten auch die mittlere Außentemperatur, das Wasser am Wärmepumpenaustritt, das Heißgas des Verdichters, den Verdampfer und die Kältemittelleitungen, den Verdichterstrom, die Kältemitteldrücke und die geschätzte Heizleistung.

Die Karten *gefallen unter* und *gestiegen über* werden einmal ausgelöst, wenn der Messwert den Wert überschreitet. Zum Beispiel: *Wenn* der Wasserdruck unter 1,1 gefallen ist, *dann* mir eine Benachrichtigung senden.

Homey fügt außerdem eigene Karten für den Alarm und den Stromzähler hinzu.

## Überwachung

Die App prüft die Wärmepumpe bei jedem Auslesen und meldet Ihnen, wenn sie nicht so arbeitet, wie sie sollte, oft bevor das Gerät selbst einen Alarm auslöst. Sie fasst außerdem jeden Tag zusammen und vergleicht die Tage, um vor einer kommenden Störung zu warnen: ein kleines Leck, ein Filter, der sich zusetzt, eine sinkende Effizienz. Sie ersetzt nicht die jährliche Wartung und kann nicht jeden mechanischen Defekt vorhersagen: Sie erkennt Messwerte und Trends, die vom Üblichen abweichen.

| Prüfung | Wann die App sie meldet | Schweregrad | Mögliche Ursache |
| --- | --- | --- | --- |
| Gerät meldet sich nicht | CSNet Manager hat seit 2 h nichts vom Gerät gehört (ab 30 min nur vermerkt) | Problem | Stromausfall, WLAN, Modul ATW-IOT-01. Die anderen Prüfungen pausieren: Die Werte sind nicht mehr aktuell. |
| Niedriger Wasserdruck | Bei zwei Messwerten im Abstand von einer Minute unter dem niedrigsten Druck | Problem | Druck muss nachgefüllt werden, Leck |
| Abfall des Wasserdrucks | Ein Abfall um 0,5 bar innerhalb einer Stunde. Ein kleinerer (0,2 bar oder mehr unter dem üblichen Druck der letzten 3 h) wird nur vermerkt; zweimal in 7 Tagen: *Beobachten* | Problem oder Beobachten | Leck, tropfendes Sicherheitsventil, Entlüften |
| Hoher Wasserdruck | 3 bar oder mehr, dort öffnet das Sicherheitsventil. 10 min über dem höchsten Druck (2,5 bar) wird nur vermerkt | Problem | Ausdehnungsgefäß ohne Vordruck, Kreis überfüllt |
| Schlechter Wasserumlauf | Die Pumpe läuft, aber der Durchfluss bleibt 5 min lang unter dem Minimum. Mit bestätigtem Modell: auch unter dem Schutzwert von Hitachi (13,3 L/min bei 4 bis 6 PS), sobald 5 min geheizt wird, und gar kein Durchfluss ab dem zweiten Messwert | Problem | Verstopfter Filter, Luft im Kreis, geschlossenes Ventil |
| Durchfluss außerhalb des Modellbereichs (bestätigtes Modell) | 5 min stabiles Heizen unter oder über dem Bereich: nur vermerkt; dreimal in 7 Tagen darunter: *Beobachten* | Beobachten | Wasserkreis prüfen |
| Keine Wärme erzeugt | Verdichter läuft 45 min mit weniger als 1 °C zwischen Vor- und Rücklauf | Problem | Die Wärmepumpe läuft, ohne zu heizen |
| Wasser erreicht Sollwert nicht | Vorlauf nach 2 h Betrieb mehr als 5 °C unter dem Sollwert | Beobachten | Zu wenig Leistung, Einstellungen prüfen |
| Kurze Takte | Mehr Verdichterstarts in einer Stunde als die Grenze (6), ohne Warmwasser und Abtauen. Auch wiederholte kurze Läufe: zwei Stunden in Folge mit mindestens 4 Starts pro Stunde und einer mittleren Laufzeit (Median) von höchstens 10 min werden nur vermerkt; an 3 von 14 Tagen: *Beobachten* | Beobachten | Verschleiß des Verdichters, Einstellungen prüfen |
| Speicher unter Sollwert | Der Speicher 6 Stunden lang 8 °C oder mehr unter dem Sollwert, Warmwasser an und ohne Wochenprogramm | Beobachten | Gesperrte Warmwasserbereitung, Dreiwegeventil oder Heizstab |
| Heißgas des Verdichters zu heiß | 10 min Heißgas über seiner Grenze (100 °C): nur vermerkt; dreimal in 7 Tagen: *Beobachten* | Beobachten | Kältemittelmangel, verschmutztes Außenregister, zu hohe Wassertemperatur |
| Anzeichen von Kältemittelmangel (experimentell, standardmäßig aus) | Bei einer Stunde stabilem Lauf: Heißgas über 50 °C über dem Wasser **und** Außenregister über 14 °C unter der Luft | Beobachten | Kältemittelleck: einen Kältetechniker rufen |
| Abtauung zu lang | Eine Abtauung über 15 min wird nur vermerkt; dreimal in 7 Tagen: *Beobachten* | Beobachten | Außengerät vereist oder eingeschneit, Kondensat fließt nicht ab |
| Zu häufiges Abtauen | Mehr als 4 Abtauungen in 2 h werden nur vermerkt; dreimal in 7 Tagen: *Beobachten* | Beobachten | Verschmutztes oder vereistes Außenregister, Lüfter, Abtaufühler |
| Zuheizer bei mildem Wetter | Zuheizer eine Stunde an, während die Außentemperatur über einer Grenze liegt (5 °C) | Beobachten | Wärmepumpe schafft es nicht, Zuheizer zu früh eingestellt |
| Wasserdruck sinkt langsam | Der niedrigste Druck jedes Tages sinkt stetig (0,07 bar pro Woche oder mehr), zwischen Tagen mit ähnlich warmem Rücklauf (auf 3 °C genau), und würde in weniger als 60 Tagen den niedrigsten Druck erreichen | Beobachten | Kleines Leck, tropfendes Sicherheitsventil, Ausdehnungsgefäß nachfüllen |
| Durchfluss sinkt | 20 % weniger Wasser bei gleicher Pumpendrehzahl als in der Vorwoche | Beobachten | Filter oder Schlammabscheider setzt sich zu, Luft, Schlamm |
| Effizienz sinkt | Täglicher Heiz-COP der letzten Tage 20 % unter dem früherer Tage bei vergleichbarer Außentemperatur (±3 °C) und ähnlichem Heizbedarf. Warmwasser, Kühlen, Pool und Tage mit weniger als 10 kWh Heizwärme zählen nicht mit | Beobachten | Verschmutztes Außenregister, Kältemittel, Lüfter oder Ventil, neue Einstellungen |

So funktioniert es:

- **Kein Alarm bei einem kurzen Ausreißer.** Jede Abweichung muss die angegebene Zeit anhalten, bevor sie gemeldet wird. Ein Problem wird einmal gemeldet, bis es vorbei ist.
- **Nur vermerkt.** Was *nur vermerkt* wird, steht bei den Ereignissen unter [Wartung und Diagnose](#wartung-und-diagnose). Der **Zustand** ändert sich nicht, es erscheint keine Warnung, keine Flow-Karte läuft und nichts wird in die Zeitleiste geschrieben.
- **Ausdehnung ist kein Leck.** Warmes Wasser erhöht den Druck: Der Druckabfall vergleicht nur Messwerte bei ähnlicher Wassertemperatur (höchstens 3 °C Unterschied), in derselben Betriebsart, mit der Pumpe im selben Zustand und bei ähnlicher Drehzahl. Er braucht eine Stunde solcher Messwerte.
- **Abtauen und Kühlen** zählen nicht als Heizen.
- **Warmwasser.** Während der Speicher geheizt wird, kann der Vorlauffühler des Heizkreises viel kälter als der Rücklauf anzeigen: *Keine Wärme erzeugt*, *Wasser erreicht Sollwert nicht* und die Anzeichen von Kältemittelmangel warten, und ihre Wartezeiten beginnen danach von vorn. Der Speicher hat seine eigene Prüfung, *Speicher unter Sollwert* (nicht mit Wochenprogramm).
- **Wann ein Problem endet.** Ein niedriger Druck muss 5 min lang etwas über dem Minimum liegen (0,05 bar). Nach einem Abfall muss der Druck wieder in die Nähe seines Werts vor dem Abfall kommen oder eine Stunde stabil zwischen den beiden Grenzen bleiben. Beim Heizen müssen wieder mindestens 2 °C zwischen Vor- und Rücklauf liegen. Was gemeldet wird, weil es sich wiederholt hat, bleibt bestehen, bis 7 Tage ohne neues Auftreten vergangen sind. Ein fehlender oder veralteter Messwert beendet nichts.
- **Nach Arbeiten an der Anlage.** Erfassen Sie sie unter Wartung und Diagnose: Was mit der Vergangenheit verglichen wird (Druck, Durchfluss oder COP, je nach Arbeit), beginnt neu.
- Aktuelle Probleme bleiben beim Neustart der App erhalten: Sie werden nicht ein zweites Mal gemeldet.
- **Trends über mehrere Tage.** Um Mitternacht fasst die App den Tag zusammen: den niedrigsten Wasserdruck (beim kältesten Wasser, damit die Ausdehnung kein Leck verdeckt), den Durchfluss bei jeder Drehzahlstufe der Pumpe, den Heiz-COP des Tages, die mittlere Außentemperatur, die Laufzeit, die Abtauungen und die Minuten des Zuheizers. 45 Tage werden auf dem Homey gespeichert. Der Drucktrend braucht 5 Tage mit etwa gleich warmem Rücklauf (kälteres Wasser hat auch ohne Leck einen niedrigeren Druck), der Durchflusstrend 6 Tage, der COP-Trend 2 neue Tage und 4 frühere Tage bei vergleichbarer Außentemperatur und ähnlichem Heizbedarf, alle mit mindestens 10 kWh Heizwärme: diese Prüfungen beginnen nach den ersten Tagen. Der Drucktrend sagt, in wie vielen Tagen der Druck beim jetzigen Tempo den niedrigsten Druck erreicht.
- **Die Werte des Kältekreises sind grob.** Die Prüfung auf Kältemittelmangel nutzt einfache Temperaturabstände, die auch vom Wetter und der Wassertemperatur abhängen: sie ist standardmäßig aus; schalten Sie sie zum Ausprobieren ein und sagen Sie uns, was Sie beobachten.

**Benachrichtigt werden**

- Die Funktion **Zustand** wechselt auf *Beobachten* oder *Problem*, und **Zustandsdetails** sagt, was zu prüfen ist. Was nur vermerkt wird, ändert sie nicht.
- Der Alarm **Problem erkannt** (der *Problem*-Alarm von Homey) wird bei einem *Problem* (nicht bei *Beobachten*) eingeschaltet und wenn das Gerät selbst einen Alarm meldet. Stellen Sie die Statusanzeige des Geräts auf diesen Alarm ein: Die Kachel der Wärmepumpe zeigt dann „Problem“. Die Farbe der Kachel wählt Homey. Dieser Alarm bringt auch die Flow-Karten von Homey *Ein Problem wird erkannt*, *Das Problem ist gelöst* und *Es gibt ein Problem* mit.
- Solange ein Problem oder ein Punkt *Beobachten* aktiv ist, zeigt das Gerät eine Homey-**Warnung** mit den Details. Sie verschwindet, sobald alles wieder normal ist.
- **Dashboard-Widget: Zustand der Wärmepumpe.** Fügen Sie es einem Dashboard hinzu und wählen Sie Ihre Wärmepumpe. Es zeigt ein grünes (*Alles in Ordnung*), oranges (*Beobachten*) oder rotes (*Problem*) Abzeichen, jedes aktuelle Problem mit Beginn und dem, was zu prüfen ist, den eigenen Alarm des Geräts, wenn es einen meldet, sowie Wasserdruck und Durchfluss.

  ![Widget Zustand der Wärmepumpe](images/widget-heatpump-health.png)
- Jedes *Problem* und sein Ende werden in die Homey-**Zeitleiste** geschrieben, ebenso die Alarme des Geräts. Punkte *Beobachten* stehen dort nur, wenn **Auch Punkte für die nächste Wartung melden** eingeschaltet ist. **In der Zeitleiste melden** schaltet alles ab.
- Die Karte *Problem erkannt* läuft nicht immer wieder für einen Wert, der um seine Grenze schwankt, und *Problem vorbei* wartet, bis das Problem 15 Minuten lang nicht zurückgekommen ist.
- Flow-Karten, um eine Push-Benachrichtigung oder eine Nachricht zu senden oder ein Licht einzuschalten:

| Karte | Art |
| --- | --- |
| Problem erkannt: *beliebiges Problem* oder ein bestimmtes (Tokens: Problem, Details, Schweregrad) | Wenn |
| Problem vorbei: *beliebiges Problem* oder ein bestimmtes (gleiche Tokens) | Wenn |
| Ein Problem ist (nicht) aktiv | Und |

**Problem erkannt** läuft bei *Problemen* und bei Punkten *Beobachten* (siehe Token *Schweregrad*) und erneut, wenn aus einem Punkt ein *Problem* wird.

Zum Beispiel: *Wenn* ein Problem erkannt wurde (*beliebiges Problem*), *dann* eine Push-Benachrichtigung mit den Tokens *Problem* und *Details* senden.

**Empfohlene Alarm-Flows**

Nicht jedes Problem verdient denselben Alarm. Ein Leck oder eine Wärmepumpe, die mitten im Winter nicht mehr heizt, sollte Sie wecken. Kurze Takte können bis zum nächsten Tag warten. Einige Flows für den Anfang, die Sie anpassen können:

| Flow | Wenn | Und | Dann |
| --- | --- | --- | --- |
| **1. Dringend: Leck oder Heizung ausgefallen** | Problem erkannt: *Abfall des Wasserdrucks*, *niedriger Wasserdruck*, *hoher Wasserdruck*, *schlechter Wasserumlauf*, *keine Wärme erzeugt* (ein Flow pro Problem oder ein Flow mit mehreren *Wenn*-Karten) | | Push-Benachrichtigung an alle Benutzer: *Problem* und *Details*; ein Licht rot schalten |
| **2. Frostgefahr** | Problem erkannt: *Gerät meldet sich nicht* (nach 2 h Funkstille) | Die Außentemperatur ist nicht über 3 | Dringende Push-Benachrichtigung: „Die Wärmepumpe antwortet nicht mehr und es friert: Prüfen Sie die Sicherung und das WLAN-Modul“ |
| **3. Alarm des Geräts** | Ein Alarm wurde ausgelöst | | Push-Benachrichtigung mit *Alarmcode*, *Beschreibung* und *Zu prüfen* |
| **4. Bald Druck nachfüllen** | Der Wasserdruck ist unter 1,2 gefallen | | Einfache Benachrichtigung: „Heizkreis bald nachfüllen“ (vor der Schwelle von 1 bar) |
| **5. Beobachten** | Problem erkannt: *Wasser erreicht Sollwert nicht*, *kurze Takte*, *Speicher unter Sollwert* | | Einfache Benachrichtigung oder nur ein Eintrag in der Zeitleiste |
| **6. Wieder normal** | Problem vorbei: *beliebiges Problem* | | Einfache Benachrichtigung: *Problem* „vorbei“; das rote Licht ausschalten |
| **7. Tägliche Erinnerung** | Jeden Tag um 9:00 Uhr | Ein Problem ist aktiv | Einfache Benachrichtigung mit den *Zustandsdetails* der Wärmepumpe |

Tipps:

- **Damit ein dringender Alarm Sie weckt**, lassen Sie die Benachrichtigungen der Homey-App auf Ihrem Handy trotz Fokus / Nicht stören zu, oder verwenden Sie eine Benachrichtigungs-App mit Prioritäten (Pushover, Telegram…) und reservieren Sie die höchste Priorität für die Flows 1 und 2.
- **Informieren Sie jemand anderen**, wenn Sie nicht da sind: Fügen Sie die Person, die sich um das Haus kümmert, als Homey-Benutzer hinzu, oder senden Sie mit einer passenden App eine SMS oder eine E-Mail.
- **Ein Licht oder LED-Streifen**, der die Farbe wechselt, ist ein gutes Signal für den ganzen Haushalt: rot bei einem Problem, orange bei *Beobachten*.
- **Keine automatische Aktion an der Wärmepumpe** in diesen Flows: Die Heizung bei einem Leck auszuschalten, behebt es nicht, und eine im Winter abgeschaltete Wärmepumpe kann einfrieren. Überlassen Sie die Entscheidung einem Menschen.

**Einstellungen** (Gerät Wärmepumpe → Einstellungen → Überwachung)

| Einstellung | Standard | |
| --- | --- | --- |
| In der Zeitleiste melden | ja | Probleme und Alarme des Geräts |
| Auch Punkte für die nächste Wartung melden | nein | Auch Punkte *Beobachten* in der Zeitleiste |
| Wasserdruck überwachen | ja | Niedrig, hoch und Abfall |
| Niedrigster Druck | 1 bar | Der Wert Ihres Installateurs ist am besten: Er steht oft auf dem Manometer oder im Wartungsheft. |
| Höchster Druck | 2,5 bar | Darüber wird nur vermerkt. Ein *Problem* wird bei 3 bar gemeldet, dort öffnet das Sicherheitsventil. |
| Druckabfall | 0,2 bar | Unter dem üblichen Druck der letzten 3 Stunden: nur vermerkt. |
| Wasserumlauf überwachen | ja | |
| Niedrigster Durchfluss | 5 L/min | Ihr Gerät meldet den Durchfluss in Schritten von etwa 1,7 L/min. Ein bestätigtes Modell ergänzt den Schutzwert von Hitachi. |
| Wärmeerzeugung überwachen | ja | Keine Wärme erzeugt, Wasser erreicht Sollwert nicht |
| Kurze Takte überwachen | ja | |
| Höchstens Starts pro Stunde | 6 | |
| Kurze Takte: Starts pro Stunde | 4 | In jeder von zwei Stunden in Folge |
| Kurze Takte: mittlere Laufzeit (Median, Minuten) | 10 | |
| Kurze Takte: Tage bis zu einer Warnung | 3 | Von 14 Tagen |
| Verbindung des Geräts überwachen | ja | |
| Verdichter und Abtauen überwachen | ja | Heißgas zu heiß, Abtauung zu lang oder zu häufig |
| Höchste Heißgastemperatur | 100 °C | |
| Kältemittelmangel überwachen (experimentell) | nein | |
| Zuheizer überwachen | ja | |
| Zuheizer unnötig über | 5 °C | Ihr Installateur hat vielleicht einen tieferen Punkt eingestellt (oft -5 bis 0 °C). |
| Trends über mehrere Tage überwachen | ja | Sinkender Druck, Durchfluss und COP |

Die Standardschwellen sind übliche Werte für eine Luft-Wasser-Wärmepumpe, keine Hitachi-Werte; nur ein bestätigtes Modell ergänzt die Zahlen von Hitachi. Sehen Sie sich nach ein oder zwei Wochen die üblichen Werte Ihrer Anlage (Wasserdruck, Durchfluss) im Verlauf von Homey an und passen Sie die Schwellen bei Bedarf an. Bei einem Messwert pro Minute bleibt ein Verdichterstart, der kürzer als eine Minute dauert, unbemerkt.

**Seltener lesen.** In den Einstellungen der App (Homey-App → Mehr → Apps → CSNet Home → Einstellungen) kann CSNet Manager alle 1, 2, 5 oder 10 Minuten gelesen werden. Jede Minute ergibt die genaueste Überwachung; bei 5 oder 10 Minuten können kurze Takte und kurze Abtauungen unbemerkt bleiben, und Probleme werden einen Messwert später gemeldet. Die Trends leiden nicht darunter.

**Wenn CSNet Manager die App abweist.** In den App-Einstellungen lässt sich der gemeldete Browser (User-Agent) ändern. Sonst leer lassen.

**Ein Messwert pro Minute.** In denselben Einstellungen speichert *Jede Minute einen Messwert speichern* die Messwerte der Wärmepumpe auf Ihrem Homey, eine CSV-Datei pro Tag, um die Taktzählung zu prüfen oder zwei Einstellungen zu vergleichen. Standardmäßig aus. Tag wählen, dann **Diesen Tag exportieren**: Text kopieren oder Datei herunterladen (in der Mobil-App funktioniert das Herunterladen eventuell nicht). Zeiten in UTC, Werte durch Semikolons getrennt mit Dezimalpunkt, Unbekanntes bleibt leer. Die Dateinamen sind nicht zu erraten, aber Homey verlangt für Dateien einer App keine Anmeldung: exportieren Sie über die Einstellungen und geben Sie keine Dateiadresse weiter. **Alle Aufzeichnungen löschen** entfernt alle Tage und auch den daraus zusammengefassten Langzeitverlauf.

## Wartung und Diagnose

In den Einstellungen der App. Dieser Teil liest nur: Keine Einstellung der Wärmepumpe wird geändert. Die Berichte beruhen auf den Minutenwerten: Schalten Sie zuerst **Jede Minute einen Messwert speichern** ein; was nicht aufgezeichnet wurde, kann nicht gezeigt werden.

- **Modell der Wärmepumpe.** Wählen Sie es und setzen Sie den Haken bei **Ich habe das Typenschild geprüft** nur, wenn Sie das getan haben: Nur ein bestätigtes Modell verwendet die Grenzwerte von Hitachi. Die Profile decken Yutaki S und S Combi mit R410A ab.
- **Wartungsbericht.** Zeitraum und **Kurzfassung** (2 Seiten, 3 bei langen Notizen) oder **Ausführlich** (mit allen Abschnitten etwa 11 Seiten) wählen, Notizen ergänzen, Vorschau ansehen, dann das PDF, die CSV der Ereignisse oder die CSV der Daten laden. Der ausführliche Bericht kann zwei Zeiträume, die Tage um einen Eingriff, zwei beobachtete Pumpendrehzahlen oder zwei erfasste Einstellungsänderungen vergleichen. Die CSV-Dateien eines Berichts folgen der Sprache Ihres Homey (Kommas und Dezimalpunkt auf Englisch; Semikolons und Dezimalkomma auf Französisch, Niederländisch und Deutsch), ebenso ihre Namen. Solange das Modell nicht bestätigt ist, sagt der Bericht nur, welches es wahrscheinlich ist. Falls das Herunterladen in der Mobil-App nicht geht, öffnen Sie die Einstellungen auf my.homey.app.
- **Ereignisse und Eingriffe.** Ereignisse sind nach Stufen geordnet: 1 ein Alarm, der das Gerät stoppt oder eine ernste elektrische oder kältetechnische Störung meldet; 2 ein Problem oder ein anderer Alarm; 3 ein Punkt für die nächste Wartung; 4 nur vermerkt. Quittieren und kommentieren Sie sie. Halten Sie fest, was getan wurde (Nachfüllen, Filter reinigen, neue Pumpendrehzahl…), verknüpfen Sie es mit Ereignissen und ändern Sie es später.
- **Auf Homey gespeicherte Daten.** Wie lange die Minutenwerte (Standard 90 Tage) und der Langzeitverlauf (400 Tage) aufbewahrt werden, wie lange Eingriffe aufbewahrt werden (alle, sofern keine Dauer gewählt ist), der belegte Platz und **Alle Wartungsdaten löschen**: Messwerte, Verlauf, Ereignisse und Eingriffe aller Wärmepumpen.

Der Bericht enthält weder Konto noch Gerätenamen; Ihre Notizen werden wie geschrieben gedruckt. Alles, mit jeder Schwelle und den bekannten Grenzen, steht in [maintenance.md](maintenance.md) (Französisch).

## Energie und COP

Die Zahlen stammen aus den Energiedaten, die CSNet Manager für Ihr Gerät speichert, dieselben wie auf der Verbrauchsseite der CSNet-Web-App: bezogener Strom und erzeugte Wärme für Heizen, Kühlen, Warmwasser und Pool, gezählt in **ganzen kWh**.

- **Verbrauchter Strom (gesamt)** ist ein Zähler, der nur steigt. Homey Energy verwendet ihn als Verbrauch der Wärmepumpe.
- Die Werte **heute** und **diesen Monat** richten sich nach der Zeitzone Ihres Homey. Da CSNet ganze kWh zählt, steigen sie in Stufen.
- Der **COP** ist die erzeugte Wärme geteilt durch den verbrauchten Strom. Unter 1 kWh Strom bleibt er leer.
- Die Daten werden alle 15 Minuten gelesen, und CSNet aktualisiert sie etwa einmal pro Stunde.

Wie CSNet den Strom misst, hängt von Ihrer Anlage ab (ein am Gerät angeschlossener Stromzähler oder eine Schätzung von Hitachi). Vergleichen Sie mit Ihrem eigenen Zähler, wenn Sie genaue Zahlen brauchen.

## Wie aktuell die Werte sind

- Messwerte: standardmäßig jede Minute; alle 2, 5 oder 10 Minuten, wenn Sie es in den Einstellungen der App wählen.
- Nach einer Änderung: erneutes Lesen nach 5 und 30 Sekunden. Der eingestellte Wert bleibt in der Zwischenzeit bis zu 3 Minuten auf dem Bildschirm, weil CSNet einen Moment braucht, um Befehle umzusetzen.
- Energie: alle 15 Minuten.
- Befehle werden einzeln gesendet, im Abstand von 1,5 Sekunden, wie es die CSNet-Web-App tut.

## Einheiten

Die App arbeitet in °C, bar und L/min. Für andere Einheiten öffnen Sie die Einstellungen der App in Homey (**Apps → CSNet Home**, dann ihre Einstellungen) und wählen jede Größe:

| Größe | Auswahl |
|---|---|
| Temperatur | Wie der Homey, Celsius (°C), Fahrenheit (°F) |
| Wasserdruck | Wie der Homey, bar, psi, Kilopascal (kPa) |
| Durchfluss | Wie der Homey, Liter pro Minute (L/min), US-Gallonen pro Minute (gal/min), Kubikmeter pro Stunde (m³/h) |

**Wie der Homey**, die Voreinstellung, folgt dem Einheitensystem des Homey: metrisch ergibt °C, bar und L/min, imperial ergibt °F, psi und gal/min.

Die Auswahl gilt für:

- Temperaturen, Druck und Durchfluss der Widgets;
- **Wasserdruck** und **Durchfluss** der Wärmepumpe, am Gerät und in Insights (frühere Werte bleiben in der früheren Einheit);
- die Texte der Überwachung, die Gerätewarnung und die Meldungen;
- die Flow-Karten der Messwerte der Wärmepumpe (der Wert, den Sie angeben, und der verglichene), und die Temperaturen der Legionellenschutz-Karten.

Sie ändert nicht:

- die Temperaturen auf den Kacheln der Geräte und die Thermostat-Karten von Homey: Homey zeigt sie in seiner eigenen Einheit;
- die Einstellungen der Geräte und Widgets (Überwachungsschwellen, Warmwasser-Maximum, Farbgrenzen der Widgets), die in °C, bar und L/min bleiben;
- den Schritt der Widget-Tasten: 0,5 °C oder 1 °C, also 0,9 °F oder 1,8 °F.

## Fehlerbehebung

| Sie sehen | Was zu tun ist |
| --- | --- |
| *CSNet Manager hat die Zugangsdaten abgelehnt. Reparieren Sie das Gerät, um sie erneut einzugeben.* | Ihr Passwort hat sich geändert, oder CSNet hat es mehrmals abgelehnt. Die App versucht es dann nur noch alle 6 Stunden, damit das Konto nicht gesperrt wird. Verwenden Sie **Reparieren** bei einem Gerät und melden Sie sich erneut an. |
| *CSNet Manager antwortet nicht. Die App versucht es weiter.* | CSNet Manager (oder Ihre Internetverbindung) ist seit etwa 3 Minuten nicht erreichbar. Die Geräte kommen von selbst zurück. Prüfen Sie, ob die App CSNET Home funktioniert. |
| *Diese Zone gehört nicht mehr zur CSNet Manager-Anlage.* | Der Heizkreis oder der Speicher wurde in CSNet entfernt oder neu angelegt. Entfernen Sie das Gerät und fügen Sie es erneut hinzu. |
| *CSNet Manager hat den Befehl nicht angenommen. Versuchen Sie es später erneut.* | Versuchen Sie es etwas später noch einmal. Wenn es immer wieder passiert, prüfen Sie, ob dieselbe Änderung in der App CSNET Home funktioniert. |
| Ein Wert hängt oder ist falsch | Vergleichen Sie mit der App CSNET Home und [eröffnen Sie dann ein Issue](https://github.com/Volfieldd/homey-csnet/issues) mit dem Modell Ihrer Wärmepumpe. |

Nach mehreren fehlgeschlagenen Anmeldungen wartet die App immer länger, bevor sie es erneut versucht (von 1 Minute bis zu 30 Minuten), damit CSNet Ihr Konto nicht sperrt. Lehnt CSNet das Passwort dreimal hintereinander ab, versucht sie es nur noch alle 6 Stunden, bis Sie ein Gerät reparieren. Diese Pause gilt auch nach einem Neustart der App oder des Homey.

## Datenschutz

Ihr CSNet Manager-Benutzername und Ihr Passwort werden in den Einstellungen der App auf Ihrem Homey gespeichert und nur an CSNet Manager (www.csnetmanager.com) gesendet. Die App sendet nichts an andere Stellen. Wenn Sie das letzte Gerät der App löschen oder das Hinzufügen schließen, ohne ein Gerät hinzuzufügen, vergisst sie die Zugangsdaten.

## Ihr CSNet-Konto schützen

Wer sich in Ihr CSNet Manager-Konto einloggt, kann Heizung und Warmwasser im Haus ändern. So geht die App mit Ihren Zugangsdaten um, und das können Sie selbst tun.

**Was die App tut**

- Das Passwort wird bei CSNet geprüft, bevor es gespeichert wird: Ein abgelehntes Passwort wird nicht behalten.
- Es wird **im Klartext** in den Einstellungen der App auf dem Homey gespeichert. Homey bietet Apps keinen verschlüsselten Speicher, und CSNet hat keinen Zugang per Token: Die App muss das Passwort behalten, um sich nach Ablauf der Sitzung erneut anzumelden.
- Es wird nur über HTTPS an die Website von CSNet Manager gesendet. Die App folgt keiner Weiterleitung auf eine andere Website, schreibt es nie in ihre Protokolle und zeigt es nie an.
- Die Sitzung (Cookies) liegt nur im Arbeitsspeicher: Ein Neustart der App vergisst sie.
- Das Löschen des letzten Geräts der App, oder das Schließen des Hinzufügens ohne neues Gerät, löscht Benutzername und Passwort.

**Was Sie tun können**

- **Ein zweites Konto nur für Homey (empfohlen).** In CSNet Manager können Sie einen weiteren Benutzer in Ihre Anlage einladen:
  1. Nehmen Sie eine E-Mail-Adresse, die Sie für nichts anderes verwenden;
  2. laden Sie diese Adresse von Ihrem CSNet Manager-Konto aus in Ihre Anlage ein;
  3. nehmen Sie die Einladung an, die an diese Adresse geht, und wählen Sie ein Passwort, das Sie nirgendwo sonst verwenden;
  4. melden Sie sich mit diesem Konto einmal in der App CSNET Home an und prüfen Sie, ob es einen Sollwert ändern kann: Die Homey-App braucht dieselben Rechte;
  5. verwenden Sie dieses Konto, nicht Ihr eigenes, um die Geräte in Homey hinzuzufügen (oder **Reparieren** Sie ein vorhandenes Gerät, um das Konto zu wechseln).

  Sie können Homey den Zugang jederzeit entziehen, indem Sie diesen Benutzer aus der Anlage entfernen, ohne Ihr Hauptkonto oder die App CSNET Home auf Ihrem Handy anzutasten.
- **Sonst ein Passwort nur für CSNet.** Verwenden Sie nicht das Passwort Ihrer E-Mail oder eines anderen Dienstes: Gelangt es vom Homey nach außen, wäre nur CSNet betroffen.
- **Schützen Sie den Homey selbst.** Auf einem Homey Self-Hosted Server liegen die Einstellungen der Apps auf dem Rechner, auf dem der Server läuft: Beschränken Sie, wer darauf zugreifen kann, und verschlüsseln oder schützen Sie seine Sicherungen. HomeyScript-Skripte und Apps mit vollem Zugriff auf Homey können grundsätzlich die Einstellungen anderer Apps lesen: Installieren Sie nur, was Sie kennen.
- **Im Zweifel** ändern Sie das Passwort auf csnetmanager.com und verwenden dann **Reparieren** bei einem Gerät der App, um das neue einzugeben.

## Danksagung

Diese App ist eine Portierung von [CSNet Home for Home Assistant](https://github.com/mmornati/home-assistant-csnet-home) von Marco Mornati (@mmornati) und seinen Mitwirkenden. Siehe [CREDITS.md](../CREDITS.md).
