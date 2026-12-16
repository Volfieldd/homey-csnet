# Changelog

All notable changes to this app. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and versions follow [Semantic Versioning](https://semver.org/). The Homey App Store shows the short version of each entry, from `.homeychangelog.json`.

## [Unreleased]

### Added

- Heat pump **monitoring**: low, high and falling water pressure (a possible leak, compared at the same water temperature), poor water circulation, a compressor that runs without making heat, water staying far under its target, short cycles, and a unit CSNet no longer hears from. Each check waits for the anomaly to last, is raised once until it is over, and can be turned off; the thresholds are device settings.
- User guide in German and Dutch.
- **Units** in the app's settings: temperature in °C or °F, water pressure in bar, psi or kPa, water flow in L/min, US gal/min or m³/h; by default, those of the Homey's unit system. They apply to the widgets, the heat pump's pressure and flow, the monitoring's texts and notifications and the Flow cards of the readings.
- **Dashboard widget** for the heat pump's health: a green, orange or red badge, each problem in progress with when it started and what to check, the unit's own alarm, the water pressure and flow.
- Heat pump **Health** and **Health details** capabilities, a **Problem detected** alarm for the device's status indicator (Homey's *Problem* alarm: the tile reads "Problem"; also on when the unit raises its own alarm), a Homey warning on the device while a problem is in progress, Flow cards **Problem detected**, **Problem over** and **A problem is in progress**, and a Homey timeline notification for each problem and its end.
- Heat pump Flow cards **A reading fell below** and **A reading rose above**, for every reading of *A reading changed*.
- Icons for the heat pump's own values: water pressure, circulator, compressor and its frequency, defrosting, alarm code and text, heat and electricity totals of the day and month, COP, health; and for the anti-legionella cycle, the operation status and comfort / eco.

### Fixed

- On circuits that can cool or run on auto, the thermostat modes showed in English in German and Dutch.
- Comfort / eco, or a new target, given right after a mode change or switching a circuit off (in one Flow, or from the widget) no longer undoes that change, and a target set right after switching to cooling goes to the cooling setpoint.
- Switching the hot water on and starting a boost in the same Flow no longer drops the boost.
- Closing the pairing without adding a device no longer leaves the CSNet user name and password on the Homey, nor the app polling CSNet.
- After CSNet refused the password three times, the 6-hour pause now lasts across restarts; pairing asks for the credentials again instead of failing.
- When CSNet accepts the login but keeps refusing the session, the app now waits longer each time (up to 30 minutes) instead of signing in every minute or two.
- Widgets show at once that a device became unavailable or available again; a new hot water maximum applies at once.
- Hardening: a refused order no longer copies CSNet's error page into the logs, and alarm texts with stray `<` are cleaned in linear time.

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
