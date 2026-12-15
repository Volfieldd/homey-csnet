# homey-csnet

Native Homey app (SDK v3) for Hitachi heat pumps connected to the CSNet Manager cloud (ATW-IOT-01 module), based on mmornati's work: [home-assistant-csnet-home](https://github.com/mmornati/home-assistant-csnet-home).

Goal: heating zones (C1/C2), domestic hot water (boost, eco/comfort, anti-legionella) and the unit's measurements (flow, temperatures, energy, COP, alarms) in Homey, published on the Homey App Store.

> **Unofficial.** Not affiliated with, endorsed by or supported by Hitachi. CSNet Manager has no public API: this app talks to it the way its web application does and can break when Hitachi changes it.

Status: project skeleton. See [PLAN.md](PLAN.md) for the roadmap (in French).

## Development

Requirements: Node.js ≥ 24 (Homey CLI), Docker (for `homey app run`), the Homey CLI (`npm i -g homey`).

```bash
npm install
npm run lint
homey app validate --level debug
homey app run          # runs the app against the Homey selected with `homey select`
```

Homey runs apps on Node.js 22: do not use newer Node APIs in app code.

## License

Apache License 2.0. See [LICENSE](LICENSE) and [NOTICE](NOTICE).
