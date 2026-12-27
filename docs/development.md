# Development

How the app is built, how it talks to CSNet Manager, and how to test, draw and release it.

## Setup

- Node.js 24 or later for the Homey CLI (`npm i -g homey`). The app itself runs on Homey's Node.js 22: do not use newer Node APIs in app code.
- Docker (or OrbStack) for `homey app run`.
- `homey login`, then `homey select` to choose the Homey to run on.

```bash
npm install
npm run check          # lint, types, tests, then validation at the publish level
npm run coverage       # tests with coverage (90 % of lines at least)
homey app run          # development run: logs in the terminal, removed from Homey when you quit
homey app install      # installs for good: updates keep the paired devices
```

> Stopping `homey app run` uninstalls the app and deletes its devices. Use `homey app install` once you want to keep them.

## Layout

```
app.ts                      the app: account settings, one poller per account
lib/csnet/                  CSNet Manager client, independent of Homey (ported from Home Assistant, see CREDITS.md)
  CsnetClient.ts            sign-in, session, reads, orders
  CookieJar.ts              cookies of the session
  commands.ts               forms of the orders
  parse.ts                  answers to typed zones, temperature limits, redaction
  constants.ts, types.ts
lib/CsnetService.ts         the poller: readings every minute, energy every 15 minutes, events
lib/CsnetDevice.ts          base of all devices: availability, pending values, orders
lib/CsnetZoneDevice.ts      base of the zone devices (heating circuits, hot water)
lib/CsnetDriver.ts          pairing and repair shared by the drivers
lib/mapping.ts              zone fields to Homey values (modes, presets, ranges)
lib/unit.ts                 indoor unit readings (heat pump device)
lib/energy.ts               energy records to totals and COP
drivers/heating-zone/       thermostat, one per circuit
drivers/dhw/                water heater
drivers/heatpump/           heat pump, one per indoor unit
.homeycompose/              app manifest, custom capabilities (app.json is generated from it)
locales/                    English, French, Dutch and German texts
design/                     SVG sources of the Store images
scripts/probe.ts            reads your installation and saves redacted answers
scripts/render-images.sh    renders the Store images from design/
test/                       node:test suites and fixtures
```

## How the app works

```mermaid
flowchart LR
  CSNet[(CSNet Manager)] <-- HTTPS --> Client[CsnetClient]
  Client --> Service[CsnetService<br/>poll every 60 s]
  Service -- update / failure --> App[app.events]
  App --> Zone[Heating zone devices]
  App --> DHW[Hot water devices]
  App --> HP[Heat pump devices]
  Zone -- orders --> Client
  DHW -- orders --> Client
```

- **One client and one poller per account.** Every minute the service reads `/data/elements` (the zones) and `/data/installationdevices` (the indoor units) together, and `/data/power/indoors` (energy) every 15 minutes. It emits `update` with a snapshot, or `failure` after a poll without readings.
- **Devices listen to the app's events**, find their zone or unit in the snapshot, and set their capabilities. Three failed polls in a row, or refused credentials, make them unavailable.
- **Orders** go through the client one at a time, 1.5 s apart. After an order, the service reads again after 5 and 30 s; the value the user set stays on screen for up to 3 minutes, until the readings show it.
- **Identifiers**: a zone device's data id is `deviceId-roomId-elementType` (rooms can be renamed); a heat pump's is `unit-<indoor id>`.

Predictive maintenance, long history and the report (architecture, thresholds, test plan, migration and rollback) are described in [maintenance.md](maintenance.md).

## CSNet Manager

There is no public API. The client does what the web app at www.csnetmanager.com does, as [CSNet Home for Home Assistant](https://github.com/mmornati/home-assistant-csnet-home) by Marco Mornati found out (see [CREDITS.md](../CREDITS.md)):

| Step | Request |
| --- | --- |
| Session | `GET /login` sets the `XSRF-TOKEN` cookie; `POST /login` with the form `_csrf`, `token`, `username`, `password_unsanitized`, `password` (with `%` replaced by `#`). Success: status 200 and no `loadContent("login")` in the page. |
| Zones | `GET /data/elements` |
| Indoor units | `GET /data/installationdevices?installationId=-1` (heatingStatus, heatingSetting…) |
| Energy | `GET /data/power/indoors?installationId=…` |
| Alarms | `GET /data/installationalarms?installationId=…` |
| Orders | `POST /data/indoor/heat_setting` with a form (see `lib/csnet/commands.ts`) |

Points worth knowing:

- An expired session answers with the login page (status 200 or a redirect): the client signs in again once and retries.
- After a failed sign-in the client waits from 1 to 30 minutes; after 3 refusals it stops until new credentials are given.
- Element types: 1, 2 room-controlled circuits C1, C2; 3 hot water; 4 pool; 5, 6 water-controlled circuits C1, C2.
- Units: water flow in tenths of m³/h, water pressure in fiftieths of a bar, a missing temperature probe sends −127 or −67.
- Energy: hourly, daily and monthly lists of `input` (electricity) and `capacity` (heat) in whole kWh. The first record of each list holds everything before the list, so a list adds up to the total since installation.

## Tests

```bash
npm test
```

The suites under `test/` run with `node:test` through `tsx`. `test/helpers/fakeCsnet.ts` is a fake CSNet Manager (sign-in flow, cookies, routes) used by the client and service tests. Fixtures come from the Home Assistant integration's samples (see `test/fixtures/README.md`).

### Recording your own installation

Put your credentials in `.env` (ignored by git):

```
CSNET_USERNAME=you@example.com
CSNET_PASSWORD=...
```

Then run `npm run probe`. It only reads: it signs in, prints the zones and indoor units, and saves every answer, redacted (names, e-mails, serial numbers, addresses), under `fixtures/raw/<date>/`, also ignored by git. Read those files before copying any of them into `test/fixtures/`.

## Images and icons

- Icons (`assets/icon.svg`, `drivers/*/assets/icon.svg`) are line drawings on a 960 × 960 canvas with a transparent background, as the App Store guidelines ask. Homey draws them in white on the brand colour (`#1F4E79`).
- Store images are drawn in SVG in `design/` and rendered with `npm run images` (Google Chrome headless and ImageMagick): the app image at 250 × 175, 500 × 350 and 1000 × 700, each driver image at 75 × 75, 500 × 500 and 1000 × 1000 on a white background.

## Releases

1. `npm run check`.
2. `homey app version patch|minor|major` with the changelog in English, French, Dutch and German (written to `.homeychangelog.json`).
3. `homey app publish`, then the steps in [publishing.md](publishing.md).

## Branches

`main` holds what is released. Work happens on a branch per phase or fix (`feat/…`, `fix/…`) and comes back through a pull request. CI (`.github/workflows/ci.yml`) runs lint, types and tests with coverage on Node.js 22 and 24, and the publish-level validation. Dependabot proposes dependency updates every week. See also [CONTRIBUTING.md](../CONTRIBUTING.md).
