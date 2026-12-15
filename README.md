<p align="center">
  <img src="assets/images/large.png" alt="A house on a winter evening, heated by its heat pump" width="500">
</p>

# CSNet Home for Homey

[![CI](https://github.com/Volfieldd/homey-csnet/actions/workflows/ci.yml/badge.svg)](https://github.com/Volfieldd/homey-csnet/actions/workflows/ci.yml)
[![License: Apache 2.0](https://img.shields.io/badge/license-Apache%202.0-blue.svg)](LICENSE)
[![Homey](https://img.shields.io/badge/Homey-%E2%89%A512.11.0-1F4E79.svg)](https://homey.app)
[![Homey Apps SDK](https://img.shields.io/badge/Homey%20Apps%20SDK-v3-1F4E79.svg)](https://apps.developer.homey.app)

A [Homey](https://homey.app) app for **Hitachi air-to-water heat pumps** (Yutaki, Yutampo) connected to the **CSNet Manager** cloud through the ATW-IOT-01 module, the service behind the CSNET Home phone app.

Ported from [CSNet Home for Home Assistant](https://github.com/mmornati/home-assistant-csnet-home) by Marco Mornati: see [Credits](#credits).

Each heating circuit becomes a thermostat, the hot water tank becomes a water heater with boost, and the heat pump shows its readings, its alarms and the energy CSNet records, which Homey Energy can count.

> [!IMPORTANT]
> **Unofficial community app.** It is not affiliated with, endorsed or supported by Hitachi. CSNet Manager has no public API, so this app talks to it the way its web application does. It can stop working when Hitachi changes that service.

| Heat pump | Heating zone | Hot water |
| :---: | :---: | :---: |
| <img src="drivers/heatpump/assets/images/large.png" width="180" alt="Outdoor unit"> | <img src="drivers/heating-zone/assets/images/large.png" width="180" alt="Room thermostat"> | <img src="drivers/dhw/assets/images/large.png" width="180" alt="Hot water tank"> |
| Temperatures, water flow and pressure, compressor, defrost, alarms, energy and COP | Target temperature, heat/off, comfort/eco, operation status | Target temperature, on/off, boost, anti-legionella cycle |

## Features

- **Heating zones** (C1 and C2, room or water controlled): target temperature within the unit's limits, heat/off mode (cool and auto on units that have them), comfort/eco, what the circuit is doing right now.
- **Domestic hot water**: target temperature with an adjustable maximum, on/off, boost (forced heating), anti-legionella cycle status.
- **Heat pump**: outdoor temperature, outgoing, return and target water temperatures, water flow rate and pressure, pump speed, compressor state and frequency, defrosting, alarm code and what it means (CSNet Manager's own text, in your language).
- **Energy**: electricity used and heat produced since installation, today and this month, COP of the month and over 12 months. The electricity total feeds **Homey Energy**.
- **Flow cards**: comfort/eco, operation changed, heating or not, anti-legionella cycle, alarm raised with its code and text, compressor and defrosting, and *a reading changed* / *a reading is above* for every heat pump reading (outdoor temperature, water temperatures, COP…). Homey adds its own cards for the thermostat, on/off, boost and alarm.
- **Dashboard widgets** for the heating and the hot water: the temperature and a target slider coloured by range (eco, comfort, hot, very hot), with on/off and comfort/eco for the heating, on/off and boost for the hot water.
- English, French, Dutch and German. The user guide is in English and French.

See the [user guide](docs/user-guide.md) ([guide en français](docs/guide-utilisateur.md)) for every capability, setting and Flow card.

## Requirements

- Homey Pro or Homey Self-Hosted Server, version **12.11.0** or later.
- A Hitachi heat pump with an **ATW-IOT-01** module, working in the CSNET Home app.
- Your **CSNet Manager** user name and password, the ones you use at csnetmanager.com.

Tested on a Yutaki SC with one heating circuit and a hot water tank. Other Yutaki models, a second circuit, cooling and pools follow what the Home Assistant integration supports, but they have not been tried with this app yet: [reports are welcome](https://github.com/Volfieldd/homey-csnet/issues).

## Installation

- **Homey App Store**: not published yet.
- **From source**: see [docs/development.md](docs/development.md) (`homey app install`).

Then, in the Homey app, go to *Devices → + → CSNet Home*, choose **Heating zone**, **Hot water** or **Heat pump**, and sign in with your CSNet Manager account. You only sign in once: the next devices use the same account.

## Documentation

| Document | Contents |
| --- | --- |
| [docs/user-guide.md](docs/user-guide.md) | Pairing, devices, settings, Flow cards, energy, troubleshooting |
| [docs/guide-utilisateur.md](docs/guide-utilisateur.md) | The same, in French |
| [docs/development.md](docs/development.md) | Architecture, the CSNet Manager API, tests, images, releases |
| [docs/publishing.md](docs/publishing.md) | How the app gets to the Homey App Store |
| [docs/roadmap.md](docs/roadmap.md) | Roadmap (French) |
| [CHANGELOG.md](CHANGELOG.md) | What changed in each version |
| [CREDITS.md](CREDITS.md) | Where the code comes from, and who to thank |

## Development

```bash
npm install
npm run lint && npm run typecheck && npm test
homey app validate --level publish
homey app run        # development run on the Homey chosen with `homey select`
homey app install    # keeps the app installed after you quit
```

Details in [docs/development.md](docs/development.md).

## Contributing

Bug reports, reports from other heat pump models and pull requests are welcome: see [CONTRIBUTING.md](CONTRIBUTING.md) and the [code of conduct](CODE_OF_CONDUCT.md). Report security issues privately, as [SECURITY.md](SECURITY.md) explains.

## Credits

> [!NOTE]
> **This app is a port of [CSNet Home for Home Assistant](https://github.com/mmornati/home-assistant-csnet-home) by [Marco Mornati (@mmornati)](https://github.com/mmornati) and its contributors** (Apache License 2.0). They worked out how CSNet Manager works, without any public API: the sign-in, the requests, the meaning of the unit's fields, the orders and the energy records. Everything this app knows about CSNet comes from their work. Thank you!

[CREDITS.md](CREDITS.md) lists the contributors and, file by file, what was ported and from where. Each derived file also says so in its header, and [NOTICE](NOTICE) carries the attribution the licence asks for.

## License

[Apache License 2.0](LICENSE). Hitachi, Yutaki, Yutampo and CSNet are trademarks of their owners.
