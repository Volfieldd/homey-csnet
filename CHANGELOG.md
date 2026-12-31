# Changelog

All notable changes to this app. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and versions follow [Semantic Versioning](https://semver.org/). The Homey App Store shows the short version of each entry, from `.homeychangelog.json`.

## [Unreleased]

## [0.4.0] - 2026-12-31

Maintenance and diagnosis. The first version in the store after 0.2.1: it also brings everything listed under 0.3.0. See [docs/maintenance.md](docs/maintenance.md) for the thresholds, their origin and the rollback. Nothing here changes a setting of the heat pump.

### Added

- App settings, **Maintenance and diagnosis**: a maintenance report (short or detailed) as PDF, built on Homey from the recorded readings, with a preview and CSV exports of the events and the data.
- **Model profiles** (Yutaki S and S Combi, R410A) with sourced figures, applied only once you have confirmed the model; an alarm catalogue with the manual's page for each code.
- An **event log** with four levels, states, occurrences, comments and the interventions linked to it.
- **Interventions** (refill, filter, pump speed, water law…), shown on the charts, and a before / after comparison.
- **Longer history**: more columns in the daily journal, 15 minute summaries and daily summaries for 400 days.
- Device settings: notifications for maintenance items, and the limits of the short cycle rule.

### Changed

- Monitoring messages are graded. Observations are kept in the log without a warning or a Flow; items for the next visit do not notify unless you ask.
- Water pressure above your maximum is noted, and raised as a problem from 3 bar. A silent unit is noted after 30 minutes and raised after 2 hours.
- A pressure drop is judged against the median of comparable earlier readings.
- An alarm of the unit now writes a timeline notification.
- The flow trend compares the flow at the same pump speed step on earlier days, in space heating only; it no longer assumes that the flow follows the pump speed. It starts afresh after the update, closing a warning in progress, and closes one whose speed step is no longer used.
- Short cycling no longer counts cooling.
- Report: beyond 10 days, the technical charts show one value a day, from the readings where the measure means something; the refrigerant measures have a chart each.
- Report: a day whose energy counters were not read up to its end, today included, is left out of the energy totals.
- Report: more on alarms (unit concerned, severity, trigger, consequence), cycles by week or month, times the electric heaters switched on, how far under target the tank ends, latest pressure, flow and compressor values, more lines on the intervention sheet.
- A candidate event takes no comment or intervention until it is confirmed.
- Every alarm the catalogue rates critical is a level 1 event.
- A problem Flow card no longer runs again for a value hovering around its limit, and the card telling its end waits 15 minutes.
- Settings changes seen are kept 400 days; how long interventions are kept can be chosen.
- The detailed report is shorter: tighter layout, and what two charts side by side share is printed once.

### Fixed

- Heat pump: **Water pressure slowly falling** now compares days with the return water about as warm (within 3 °C). Water that cools down has a lower pressure without any leak: the end of a cold spell or of the heating season could raise the warning by mistake. The trend starts again from the first days after the update; a warning in progress is judged again once 5 of them are known.
- Heat pump: **Efficiency falling** now compares the COP of space heating alone, between days with at least 10 kWh of heating and a similar heating need. Counted in, hot water could raise the warning by mistake once only hot water was made (spring). A warning raised by the old comparison ends at the update, and the trend starts again from the first days after it.
- Heat pump: heating the hot water tank no longer raises **No heat produced** or **Water not reaching its target** by mistake (the heating circuit's outlet probe can stay cold meanwhile).
- Report: the PDF is tagged for screen readers (headings, lists, tables, charts told in words).
- Report: the COP says that it counts hot water, unlike the one the efficiency warning compares.
- A single high pressure reading could leave a pressure drop alert that never cleared.
- A new pressure drop while a repeated one awaited the next visit ran no Flow card and sent no notification.
- A value missing or a defrost during a confirmation delay could lose when an anomaly had first been seen.
- A warning carried over from 0.3.0 could stay without the values and duration of what was still happening.
- Report: counts of short cycles were off by one or more; a few among many read as 0 %.
- The observed duration and median of an event no longer count the readings after the anomaly had gone; an anomaly in its confirmation delay is kept as a candidate.
- With the recording off, the report no longer says that 15 minute means are kept.
- The model suggestion asks to check the nameplate once.
- **Since the last maintenance** also counts the annual maintenances declared as interventions.
- The comparison of two pump speeds gives whole day figures (starts, run time) from the days held at one speed.
- `<` and `>` typed in notes and comments are kept.
- The heating curve text uses a decimal point for languages the app does not speak.
- The report's short cycle rule follows the chosen number of starts, as the monitoring does.
- Short cycle alerts could raise and resolve again and again.
- A compressor start seen with the running flag on at 0 Hz was not counted.
- The weekly anti-legionella follow-up used the values of absent tank probes.
- Heat pump: on an already added device, a reading could stop partway while applying the units, so that the values after the water flow (estimated electric power, heating curve, monitoring) were no longer updated.
- Heat pump: the reading Flow cards now run when the **compressor starts per hour** or the **compressor run length** change (they were evaluated before the new figures were computed).

## [0.3.0] - 2026-12-23

Not released in the store: its changes come with 0.4.0.

### Added

- Hot water: the app can turn the **boost off** by itself, once the tank reaches its target and / or after a longest duration (device settings, both off by default).
- Heat pump: **compressor starts per hour** and **compressor run length** (median) over the last 24 hours, also in the reading Flow cards.
- App settings: keep a **reading a minute** of the heat pump on Homey for 90 days (off by default), export a day as CSV, delete everything.
- Heat pump: a **hot water not reaching its target** warning (the tank 8 °C or more under its target for 6 hours, without a weekly schedule); it can be turned off.
- Heat pump: **electric power (estimated)**, from the compressor, pump and fan readings, without the backup heaters; also in the reading Flow cards. It is not counted in Homey Energy.
- Heat pump: each circuit's **heating curve** (type, fixed water temperature, eco offset), read only.
- App settings: the **browser announced** to CSNet Manager (user agent) can be changed, should it start refusing the app.
- **Units** in the app's settings: temperature in °C or °F, water pressure in bar, psi or kPa, water flow in L/min, US gal/min or m³/h; by default, those of the Homey's unit system. They apply to the widgets, the heat pump's pressure and flow, the monitoring's texts and notifications and the Flow cards of the readings.

### Changed

- The **short cycles** check no longer counts restarts made for hot water or around a defrost, or across a gap in the readings, and needs the compressor's status and frequency to agree. Under the limit, the problem now ends only after 45 counted minutes in the last hour.

### Fixed

- Comfort / eco, or a new target, given right after a mode change or switching a circuit off (in one Flow, or from the widget) no longer undoes that change, and a target set right after switching to cooling goes to the cooling setpoint.
- Switching the hot water on and starting a boost in the same Flow no longer drops the boost.
- Closing the pairing without adding a device no longer leaves the CSNet user name and password on the Homey, nor the app polling CSNet.
- After CSNet refused the password three times, the 6-hour pause now lasts across restarts; pairing asks for the credentials again instead of failing.
- When CSNet accepts the login but keeps refusing the session, the app now waits longer each time (up to 30 minutes) instead of signing in every minute or two.
- Widgets show at once that a device became unavailable or available again; a new hot water maximum applies at once.
- Hardening: a refused order no longer copies CSNet's error page into the logs, and alarm texts with stray `<` are cleaned in linear time.

## [0.2.1] - 2026-12-22

### Changed

- App Store certification: the app is named **CSNet Home** (the readme still says it is not affiliated with Hitachi), and the widget previews are drawn with shapes only, without text, and the app and device images are Hitachi product photos.

## [0.2.0] - 2026-12-19

### Added

- Heat pump **monitoring**: low, high and falling water pressure (a possible leak, compared at the same water temperature), poor water circulation, a compressor that runs without making heat, water staying far under its target, short cycles, and a unit CSNet no longer hears from. Each check waits for the anomaly to last, is raised once until it is over, and can be turned off; the thresholds are device settings.
- User guide in German and Dutch.
- **Dashboard widget** for the heat pump's health: a green, orange or red badge, each problem in progress with when it started and what to check, the unit's own alarm, the water pressure and flow.
- Heat pump **Health** and **Health details** capabilities, a **Problem detected** alarm for the device's status indicator (Homey's *Problem* alarm: the tile reads "Problem"; also on when the unit raises its own alarm), a Homey warning on the device while a problem is in progress, Flow cards **Problem detected**, **Problem over** and **A problem is in progress**, and a Homey timeline notification for each problem and its end.
- Heating zone **boost**: Flow cards **Start a boost** (raise the target by 0.5 to 5 °C, for example to store solar surplus as heat in the floor), **End the boost** (takes off exactly what was added, so the target never drifts) and **A boost is running**.
- Heat pump Flow cards **A reading fell below** and **A reading rose above**, for every reading of *A reading changed*.
- Icons for the heat pump's own values: water pressure, circulator, compressor and its frequency, defrosting, alarm code and text, heat and electricity totals of the day and month, COP, health; and for the anti-legionella cycle, the operation status and comfort / eco.
- Heat pump: more of what CSNet reports, each added the first time the unit sends it: average outdoor temperature, water at the heat pump's outlet (before a backup heater), compressor discharge, evaporator and refrigerant pipe temperatures (negative values read as the outdoor unit sends them), compressor current, refrigerant high and low pressure, mixing valve, **backup heater** and tank electric heater, and an **estimated heat output** (kW) from the flow and the temperature rise. Flow cards **The backup heater started / stopped** and **The backup heater is running**; the new values are in the reading cards.
- Hot water: the temperatures at the top and the bottom of the tank, on units that have both probes.
- Heating zone and hot water: **Weekly schedule active**, with the condition **A weekly schedule is driving the circuit / the hot water** (a schedule may change a target set from Homey at its next step).
- Monitoring of the compressor and the refrigerant circuit: discharge too hot, defrost too long or too frequent, backup heater running in mild weather, and (experimental, off by default) the signs of a refrigerant shortage.
- **Trends over the days**, to warn before a fault: each day is summed up (lowest water pressure, flow at full pump speed, COP, outdoor temperature, running time, defrosts, backup heater) and kept for 45 days; the app warns when the water pressure falls a little every day (and tells in how many days it reaches the lowest pressure), when less water flows at the same pump speed than the week before, and when the COP drops against days at the same outdoor temperature.
- App settings: read CSNet Manager every 1, 2, 5 or 10 minutes (every minute by default).

### Fixed

- On circuits that can cool or run on auto, the thermostat modes showed in English in German and Dutch.
- Short cycles: the message kept counting the starts after the problem was raised, and read "started 1 times in an hour (limit 6)" after a restart; it now keeps the count that raised it.

## [0.1.0] - not released yet

First version.

### Added

- Sign-in to CSNet Manager once for all devices, with repair to change the credentials.
- **Heating zone** device (C1, C2, room or water control): target temperature within the unit's limits, heat/off mode (cool and auto on units that have them), comfort/eco, operation status. Flow cards for comfort/eco.
- **Hot water** device: target temperature with an adjustable maximum (60 °C by default), on/off, boost, anti-legionella cycle status. Flow cards for the anti-legionella cycle.
- **Heat pump** device: outdoor and water temperatures, water flow and pressure, pump speed, compressor, defrosting, alarm code; energy since installation, today and this month, COP of the month and over 12 months; electricity meter for Homey Energy. Flow cards for alarms, compressor and defrosting.
- **Dashboard widget** for the heating: temperature and what the circuit is doing, target slider coloured by range (19 / 21 / 23 °C for a room, 35 / 45 / 55 °C for a water-controlled circuit by default), − and + buttons, on/off, comfort/eco.
- **Dashboard widget** for the hot water: tank temperature, target slider coloured by range (eco, comfort, hot, very hot; limits in the widget's settings), − and + buttons, boost, on/off.
- Heat pump: **what an alarm means**, in Homey's language, as CSNet Manager tells it (text, origin, what to check), as a value and in the tokens of *An alarm was raised*. Codes with a letter show as on the unit (`3E`).
- Heat pump Flow cards **A reading changed** and **A reading is above**, for the outdoor and water temperatures, water flow and pressure, pump speed, compressor frequency, today's energy and the COP.
- Hot water: at the end of the unit's **anti-legionella cycle**, the tokens tell how long it ran, how hot the coldest part of the tank got and whether the setting was reached; the widget shows the cycle while it runs.
- Heating zone and hot water Flow cards **Operation changed**, **The circuit is heating or cooling** and **The water is being heated**.
- English, French, Dutch and German.

### Security

Found by a code review and a security audit before the first release.

- Redirects are only followed on CSNet Manager's own site over HTTPS: the session cookies, and the login form, never go to another site or over plain HTTP.
- After CSNet refused the credentials three times in a row, the app tries them only every 6 hours until a repair, so the CSNet account does not get locked.
- At most 10 orders wait to be sent; a newer order of the same kind (the target of a zone...) replaces the last one queued if it has not started. A Flow in a loop can no longer flood CSNet.
- Answers from CSNet larger than 8 MB are refused.
- The credentials are forgotten when the last device of the app is deleted.
- `.env` and system files can never be part of the app package; the CI actions are pinned by commit.

### Fixed

Found by the same review, before the first release.

- A water-controlled circuit in auto mode got the cooling limits (22 °C at most) for its target.
- An alarm could run *An alarm was raised* twice when two readings overlapped.
- Turning a circuit back on from the widget always chose heating; it now comes back in the mode it had.
- A target from a Flow is rounded to the step and kept within the unit's range, as from the widget.
- A zone whose indoor unit is not found no longer reads another unit's limits and anti-legionella state.
- An alarm text with an invalid character code no longer stops the heat pump's readings.
- Energy records that could not be read are tried again 2 minutes later instead of 15.
- When CSNet stops sending the units list for over 10 minutes, the heat pump shows as unavailable instead of frozen readings.
- The COP of the month is cleared at the start of a month instead of keeping last month's.
- Pairing signs in once instead of twice; orders in a row share one series of reads.
- Widgets: an older answer no longer overwrites a newer one, and a new message is no longer cleared early.
