**CSNet Home 0.4.0: a maintenance report for your heat pump** :wrench:

![The two pages of a maintenance report, made from synthetic test data|690x487](https://raw.githubusercontent.com/Volfieldd/homey-csnet/main/docs/forum/images/report.png)

**New**
- A **PDF report** for your technician, short or detailed, built on your Homey from the recorded readings, in English, French, Dutch or German. No AI service, nothing sent elsewhere.
- Anomalies graded and kept with their history, the interventions you note, and a before / after comparison.
- Manufacturer figures and alarm codes with their manual page, once you confirm your model (Yutaki S and S Combi, R410A).
- A longer history, with CSV exports.

**To do after updating**
1. In the app's settings, turn on the **reading journal** (off by default): the report's curves come from it.
2. In **Maintenance and diagnosis**, confirm your model after reading the nameplate.

:warning: **Your Flows may behave differently.** These are now only written to the event log: pressure above 2.5 bar, a 0.2 bar drop, a hot discharge, a long or frequent defrost, and a unit silent for less than 2 h. *Problem over* waits 15 minutes, and *Problem detected* does not run again within 24 h at the same level.

It is not a certificate, a diagnosis or a Hitachi document, and the app changes no setting of the heat pump to make it. Feedback from other models is very welcome, especially on the figures that look wrong.

Full list: https://github.com/Volfieldd/homey-csnet/blob/main/CHANGELOG.md
