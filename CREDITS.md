# Credits

## CSNet Home for Home Assistant

**This app would not exist without [CSNet Home for Home Assistant](https://github.com/mmornati/home-assistant-csnet-home)**, the Home Assistant integration for Hitachi heat pumps and air conditioners connected to CSNet Manager, created and maintained by **[Marco Mornati (@mmornati)](https://github.com/mmornati)**.

CSNet Manager has no public API. Everything this app knows about it was worked out by that project by studying the CSNet web application and testing on real units: how to sign in and keep the session, which requests read the installation, the meaning of more than a hundred fields of the indoor unit, the scales and markers in the readings, the form of every order, and how the server records energy. This app is a port of that work to Homey.

Thank you, Marco, and thank you to everyone who contributed to the integration, including:

- [Marco Mornati (@mmornati)](https://github.com/mmornati), author and maintainer
- [@davigar1391](https://github.com/davigar1391)
- [@CrazYoshi](https://github.com/CrazYoshi)
- [@MakeTotalSense](https://github.com/MakeTotalSense)
- [@MiquelT](https://github.com/MiquelT)
- [@validide](https://github.com/validide)

The full list of contributors is on the project's [contributors page](https://github.com/mmornati/home-assistant-csnet-home/graphs/contributors). If you use Home Assistant, use their integration, and give the project a star.

### License

CSNet Home for Home Assistant is licensed under the Apache License, Version 2.0, and so is this app (see [LICENSE](LICENSE) and [NOTICE](NOTICE)). The port was made from the project's `main` branch as of 13 December 2026 (commit `02d179e2c8eba7405d034272c6f83d22b6cc5e76`).

### Consent

Marco Mornati agreed to this port and to its publication on Homey on 17 December 2026, in [issue #317](https://github.com/mmornati/home-assistant-csnet-home/issues/317#issuecomment-7811437541) of his project.

### What comes from it

Every file below starts with a header naming the upstream files it derives from and how it was changed.

| File in this app | Derived from (`custom_components/csnet_home/`) | What was taken |
| --- | --- | --- |
| [lib/csnet/CsnetClient.ts](lib/csnet/CsnetClient.ts) | `api.py` | Sign-in (XSRF token, login form, password encoding), session detection and renewal, sign-in back-off, the read requests, spacing and retry of orders (the order queue limits, the redirect rule and the answer size limit were written for this app) |
| [lib/csnet/commands.ts](lib/csnet/commands.ts) | `api.py` | The form of the orders the app sends: temperatures, modes, comfort/eco, hot water modes and boost |
| [lib/csnet/constants.ts](lib/csnet/constants.ts) | `const.py`, `api.py` | Addresses, headers, time-outs, element types, modes, operation statuses, temperature limits, the fields to redact |
| [lib/csnet/parse.ts](lib/csnet/parse.ts) | `api.py`, `helpers.py` | Reading zones from `/data/elements`, finding the indoor unit, circuit numbering, temperature limits, redaction |
| [lib/csnet/types.ts](lib/csnet/types.ts) | `api.py` | The zone fields the integration reads |
| [lib/mapping.ts](lib/mapping.ts) | `climate.py`, `water_heater.py`, `api.py` | Modes and presets of the circuits and the tank, their temperature ranges, the anti-legionella status (the adjustable hot water maximum, target bounding and tank temperatures were written for this app) |
| [lib/unit.ts](lib/unit.ts) | `sensor.py`, `binary_sensor.py`, `unit_sensors.py` | The indoor unit's fields, the flow and pressure scales, the missing-probe markers, the status flag bits, the model table |
| [lib/energy.ts](lib/energy.ts) | `server_energy.py` | The energy records: uses, electricity (`input`) and heat (`capacity`), periods |
| [lib/alarm.ts](lib/alarm.ts) | `alarm_codes.py`, `api.py` | What a Yutaki alarm code means: how CSNet Manager decodes and shows codes, its tables of text keys and origins, the check points, and reading CSNet Manager's translation files |
| [test/alarm.test.ts](test/alarm.test.ts) | `tests/test_alarm_codes.py` | The Yutaki alarm cases |
| [test/fixtures/](test/fixtures/README.md) | `tests/` | Sanitized answers of CSNet Manager from the integration's test suite and recorded samples, and excerpts of CSNet Manager's translation files |

The Homey side was written for this app: the app and its polling service, the devices and drivers, the Flow cards, the anti-legionella cycle report (`lib/legionella.ts`), the coloured ranges and the dashboard widgets, the cookie jar, the translations, images and texts.

Orders the integration knows but this app does not send (silent mode, fan speed, swimming pool, fixed water temperature, alarm reset) were left out; they can be ported again from the same commit if a device needs them.

## Homey

Built on the [Homey Apps SDK](https://apps.developer.homey.app) by Athom, with its CLI and its validation tools.

## Trademarks

This app is not affiliated with, endorsed or supported by Hitachi or by Athom. Hitachi, Yutaki, Yutampo and CSNet are trademarks of their owners. Homey is a trademark of Athom B.V.
