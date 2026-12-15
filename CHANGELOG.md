# Changelog

All notable changes to this app. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and versions follow [Semantic Versioning](https://semver.org/). The Homey App Store shows the short version of each entry, from `.homeychangelog.json`.

## [Unreleased]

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
