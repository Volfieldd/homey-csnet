# Contributing

Thank you for helping. This app controls real heating systems through a service with no public API, so care matters more than speed: small, tested changes, checked on a real unit when they send orders.

## Ways to help

- **Report a bug** with the [bug form](https://github.com/Volfieldd/homey-csnet/issues/new?template=bug_report.yml).
- **Report your heat pump**: a model, a second circuit, cooling, a pool… With the [unit report form](https://github.com/Volfieldd/homey-csnet/issues/new?template=unit_report.yml) and the output of `npm run probe`, support can be checked against real data.
- **Suggest a feature** with the [feature form](https://github.com/Volfieldd/homey-csnet/issues/new?template=feature_request.yml).
- **Translate**: the app is in English, French, Dutch and German, and the Dutch and German texts would gain from a native speaker's eye. Another language needs every text: `locales/`, `.homeycompose/`, the drivers' and widgets' `*.compose.json`, `README.<lang>.txt`, `.homeychangelog.json`; add it to `LANGUAGES` in `test/translations.test.ts`, which then lists what is missing.
- **Send a pull request** for an open issue. For anything large, discuss it in an issue first.

How CSNet Manager works was worked out by [CSNet Home for Home Assistant](https://github.com/mmornati/home-assistant-csnet-home) (see [CREDITS.md](CREDITS.md)). A fix to the shared understanding of CSNet (a field, an order, a bug in the protocol) is worth reporting there too.

## Setting up

See [docs/development.md](docs/development.md). In short:

```bash
nvm use               # Node.js 24, from .nvmrc
npm ci
npm run check         # lint, types, tests, Homey validation at the publish level
```

## Making a change

1. Branch from `main`: `feat/…`, `fix/…`, `docs/…` or `chore/…`.
2. Keep the CSNet client (`lib/csnet/`) free of Homey: it is tested on its own.
3. Put the logic in pure functions under `lib/` and test it in `test/` (`node:test`). Readings and orders are tested against fixtures and the fake CSNet Manager in `test/helpers/fakeCsnet.ts`.
4. Every text the user sees exists in English and French.
5. Code derived from CSNet Home for Home Assistant keeps the header that credits it; new derived code adds one, and [CREDITS.md](CREDITS.md) lists it.
6. `npm run check` passes.
7. Add a line to [CHANGELOG.md](CHANGELOG.md) under *Unreleased*.

### Orders to the heat pump

A change that sends something to CSNet Manager (`lib/csnet/commands.ts`, `CsnetClient.send`) must say in the pull request on which unit it was tried, and how. Copy the form the CSNet web app sends (browser developer tools, *Network* tab) rather than guessing.

### Never commit

- credentials (`.env` is ignored);
- raw answers of CSNet Manager (`fixtures/raw/` is ignored). `npm run probe` redacts names, e-mails, serial numbers and addresses, but read a file before copying it into `test/fixtures/`.

## Commits and pull requests

- One subject per commit, in the imperative, under 72 characters, with a body that says why when it is not obvious.
- Fill in the pull request template. CI must be green.
- Pull requests are merged by the maintainer once reviewed.

## Code of conduct

Everyone taking part follows the [code of conduct](CODE_OF_CONDUCT.md).
