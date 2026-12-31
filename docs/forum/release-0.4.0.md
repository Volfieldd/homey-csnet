**CSNet Home 0.4.0: a maintenance report for your heat pump** :wrench:

**Test version**: https://homey.app/en-us/app/io.github.volfieldd.csnet/test/

![The two pages of a maintenance report, made from synthetic test data|690x487](https://raw.githubusercontent.com/Volfieldd/homey-csnet/main/docs/forum/images/report.png)

**Maintenance and diagnosis**
- A **PDF report** for your technician, short or detailed, built on your Homey from the recorded readings, in English, French, Dutch or German. No AI service, nothing sent elsewhere.
- Anomalies graded and kept with their history, the interventions you note, and a before / after comparison.
- Manufacturer figures and alarm codes with their manual page, once you confirm your model (Yutaki S and S Combi, R410A).
- An optional **reading journal**, one reading a minute, with CSV exports.

**Also new since 0.2.1**
- The hot water **boost can turn itself off**, once the tank is hot or after a longest duration.
- **Compressor starts per hour and run length**, **estimated electric power** and each circuit's **heating curve**.
- A warning when the **hot water stays far under its target**.
- **Units** of your choice: °C or °F; bar, psi or kPa; L/min, US gal/min or m³/h.

**Fewer false alarms**
- Heating the hot water tank no longer raises *No heat produced* or *Water not reaching its target*.
- *Water pressure slowly falling* compares days with the water about as warm, and *Efficiency falling* compares space heating alone: the end of the heating season no longer reads as a fault. Both start again from the first days after the update.

**To do after updating**
1. In the app's settings, turn on the **reading journal** (off by default): the report's curves come from it.
2. In **Maintenance and diagnosis**, confirm your model after reading the nameplate.

:warning: **Your Flows may behave differently.** These are now only written to the event log: pressure above 2.5 bar, a 0.2 bar drop, a hot discharge, a long or frequent defrost, and a unit silent for less than 2 h. Some become a point *To watch* when they repeat. *Problem over* waits 15 minutes, and *Problem detected* does not run again within 24 h at the same level.

It is not a certificate, a diagnosis or a Hitachi document, and the app changes no setting of the heat pump to make it. Feedback from other models is very welcome, especially on the figures that look wrong.

Full list: https://github.com/Volfieldd/homey-csnet/blob/main/CHANGELOG.md
