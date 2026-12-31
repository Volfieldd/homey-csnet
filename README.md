<p align="center">
  <img src="assets/images/large.png" alt="A Hitachi Yutaki heat pump in a laundry room" width="420">
</p>

<h1 align="center">CSNet Home for Homey</h1>

<p align="center">
  <strong>Your Hitachi Yutaki or Yutampo heat pump in Homey, through CSNet Manager.</strong>
</p>

<p align="center">
  <a href="https://github.com/Volfieldd/homey-csnet/actions/workflows/ci.yml"><img src="https://github.com/Volfieldd/homey-csnet/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-Apache%202.0-blue.svg" alt="License: Apache 2.0"></a>
  <a href="https://homey.app"><img src="https://img.shields.io/badge/Homey-%E2%89%A512.11.0-1F4E79.svg" alt="Homey 12.11.0 or later"></a>
  <a href="https://apps.developer.homey.app"><img src="https://img.shields.io/badge/Homey%20Apps%20SDK-v3-1F4E79.svg" alt="Homey Apps SDK v3"></a>
</p>

<p align="center">
  <a href="docs/user-guide.md">User guide</a> ·
  <a href="docs/guide-utilisateur.md">Guide en français</a> ·
  <a href="docs/benutzerhandbuch.md">Benutzerhandbuch</a> ·
  <a href="docs/gebruikershandleiding.md">Gebruikershandleiding</a> ·
  <a href="CHANGELOG.md">Changelog</a> ·
  <a href="https://github.com/Volfieldd/homey-csnet/issues">Report a problem</a>
</p>

---

Heat your home from Homey: each heating circuit becomes a thermostat, the hot water tank a water heater with boost, and the heat pump shows its readings, explains its alarms and reports the energy it uses and produces, which Homey Energy can count.

The app talks to **CSNet Manager**, the Hitachi cloud behind the CSNET Home phone app, through the unit's **ATW-IOT-01** module. It is a port of [CSNet Home for Home Assistant](https://github.com/mmornati/home-assistant-csnet-home) by Marco Mornati ([credits](#credits)).

> [!IMPORTANT]
> **Unofficial community app**, not affiliated with, endorsed or supported by Hitachi. CSNet Manager has no public API: the app uses it the way its web application does, and can stop working if Hitachi changes that service.

## Devices

| Heat pump | Heating zone | Hot water |
| :---: | :---: | :---: |
| <img src="drivers/heatpump/assets/images/large.png" width="160" alt="Indoor and outdoor units"> | <img src="drivers/heating-zone/assets/images/large.png" width="160" alt="Wired controller"> | <img src="drivers/dhw/assets/images/large.png" width="160" alt="Indoor unit with its tank"> |
| Temperatures, water flow and pressure, compressor, defrost, alarms, energy and COP | Target temperature, heat / off, comfort / eco, what the circuit is doing | Target temperature, on / off, boost, anti-legionella cycle |

## Dashboard widgets

| Heating | Hot water |
| :---: | :---: |
| <img src="docs/images/widget-heating.png" width="400" alt="Heating widget: room temperature, target slider coloured by range, comfort / eco and on / off"> | <img src="docs/images/widget-dhw-temperature.png" width="400" alt="Hot water widget: tank temperature, target slider coloured by range, boost and on / off"> |
| Temperature, target slider coloured from eco to very hot, comfort / eco, on / off | Tank temperature, target slider coloured from eco to very hot, boost, on / off |

The colour ranges can be changed in each widget's settings.

<p align="center">
  <img src="docs/images/widget-heatpump-health.png" width="400" alt="Heat pump health widget: a red Problem badge, a low water pressure and short cycles with what to check, the water pressure and flow">
  <br>
  <em>Heat pump health: green, orange or red, each problem with what to check</em>
</p>

## Features

**Heating**
- One device per circuit (C1, C2), controlled on the room or on the water temperature.
- Target temperature within the unit's own limits; heat / off, plus cool and auto on units that have them; comfort / eco.

**Hot water**
- Target temperature with an adjustable maximum, on / off, boost (forced heating), optionally turned off once the water is hot or after a set time.
- The unit's anti-legionella cycle: when it starts, and at the end how long it ran and how hot the tank got.

**Heat pump**
- Outdoor temperature; outgoing, return and target water temperatures; water flow and pressure; pump speed; compressor state and frequency; defrosting.
- Alarm code shown as on the unit, with what it means in your language, from CSNet Manager's own texts.

**Energy**
- Electricity used and heat produced since installation, today and this month; COP of the month and over 12 months.
- The electricity total feeds **Homey Energy**.

**Monitoring**
- Warns about low, high or falling water pressure (a possible leak), poor circulation, a compressor that runs without heating, short cycles and a unit that stops reporting.
- A *Health* status, Flow cards and a timeline notification; every threshold is a device setting.

**Maintenance and diagnosis**
- A maintenance report for the technician, short or detailed, as a PDF built on Homey from the recorded readings, with a preview and CSV exports. In the Homey's language; no AI service, nothing sent elsewhere.
- Anomalies graded on four levels, with a history, comments, the interventions on the installation and a before / after comparison.
- Manufacturer figures and alarm codes with their manual page, for Yutaki S and S Combi (R410A) once you confirm your model.
- The curves need the reading journal, off by default: turn it on in the app's settings.

**Flow cards**
- *A reading changed*, *fell below*, *rose above* and *is above* for every heat pump reading.
- *Problem detected*, *Problem over* and *A problem is in progress* for the monitoring.
- Alarm raised (code, text, origin, what to check), compressor, defrosting, operation changed, comfort / eco, anti-legionella cycle.
- Homey adds its own cards for the thermostat, on / off, boost and alarm.

**Languages**: English, French, Dutch and German. The user guide is in the same four languages.

## Getting started

### Requirements

- Homey Pro or Homey Self-Hosted Server, version **12.11.0** or later.
- A Hitachi heat pump with an **ATW-IOT-01** module, working in the CSNET Home app.
- A **CSNet Manager** account (csnetmanager.com).

> [!TIP]
> Give Homey its own CSNet account: CSNet Manager lets you invite a second user to your installation. You can then cut Homey's access without touching your own account. See [Protecting your CSNet account](docs/user-guide.md#protecting-your-csnet-account).

### Installation

- **Homey App Store**: [CSNet Home](https://homey.app/a/io.github.volfieldd.csnet/).
- **From source**: `homey app install`, see [docs/development.md](docs/development.md).

### Add your devices

1. In the Homey app, go to *Devices → + → CSNet Home*.
2. Choose **Heating zone**, **Hot water** or **Heat pump**.
3. Sign in with your CSNet Manager account. You sign in once: the next devices use the same account.
4. Pick the circuits, tank or unit to add.

The [user guide](docs/user-guide.md) describes every value, setting and Flow card.

## Compatibility

| Hardware | Status |
| --- | --- |
| Yutaki SC, one room-controlled circuit and a hot water tank | ✅ Tested |
| Other Yutaki models and Yutampo | Should work (same CSNet fields as the Home Assistant integration), not tested yet |
| Second circuit (C2), water-controlled circuits, cooling and auto modes | Supported, not tested yet |
| Swimming pool | Not supported |

Tried it on another setup? [Tell us how it went](https://github.com/Volfieldd/homey-csnet/issues): it helps everyone.

## Documentation

| Document | Contents |
| --- | --- |
| [User guide](docs/user-guide.md) · [Guide utilisateur](docs/guide-utilisateur.md) · [Benutzerhandbuch](docs/benutzerhandbuch.md) · [Gebruikershandleiding](docs/gebruikershandleiding.md) | Pairing, devices, widgets, Flow cards, energy, account protection, troubleshooting |
| [Maintenance and diagnosis](docs/maintenance.md) | Alerts, thresholds, journal, PDF report, migration and rollback (French) |
| [Maintenance references](docs/manufacturer-references.md) | The manufacturer figures used and their pages (French) |
| [Development](docs/development.md) | Architecture, the CSNet Manager API, tests, images, releases |
| [Publishing](docs/publishing.md) | How the app gets to the Homey App Store |
| [Roadmap](docs/roadmap.md) | What comes next (French) |
| [Changelog](CHANGELOG.md) | What changed in each version |
| [Credits](CREDITS.md) | Where the code comes from, and who to thank |

## Development

<details>
<summary>Build, test and run the app on your Homey</summary>

```bash
npm install
npm run check        # lint, types, tests and Homey validation at the publish level
homey app run        # development run on the Homey chosen with `homey select`
homey app install    # keeps the app installed after you quit
```

Details in [docs/development.md](docs/development.md).

</details>

## Contributing

Bug reports, reports from other heat pump models, translations and pull requests are welcome: see [CONTRIBUTING.md](CONTRIBUTING.md) and the [code of conduct](CODE_OF_CONDUCT.md). Please report security issues privately, as [SECURITY.md](SECURITY.md) explains.

## Credits

> [!NOTE]
> **This app is a port of [CSNet Home for Home Assistant](https://github.com/mmornati/home-assistant-csnet-home) by [Marco Mornati (@mmornati)](https://github.com/mmornati) and its contributors** (Apache License 2.0). They worked out how CSNet Manager works without any public API: the sign-in, the requests, the meaning of the unit's fields, the orders and the energy records. Thank you!

[CREDITS.md](CREDITS.md) lists the contributors and, file by file, what was ported. Each derived file says so in its header, and [NOTICE](NOTICE) carries the attribution the licence asks for.

## License

[Apache License 2.0](LICENSE).

Hitachi, Yutaki, Yutampo and CSNet are trademarks of their owners. Homey is a trademark of Athom B.V.
