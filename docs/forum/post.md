![CSNet Home for Homey: your Hitachi Yutaki or Yutampo heat pump in Homey|690x287](https://raw.githubusercontent.com/Volfieldd/homey-csnet/main/docs/forum/images/banner.png)

Hi everyone :wave:

I have a **Hitachi Yutaki** heat pump, and the only way to see or control it was the CSNET Home phone app. So I built **CSNet Home**, a community app that brings Hitachi air-to-water heat pumps into Homey through **CSNet Manager**, the cloud behind the unit's **ATW-IOT-01** Wi-Fi module.

Each heating circuit becomes a thermostat, the hot water tank a water heater you can boost, and the heat pump itself shows what it is doing: temperatures, water flow and pressure, compressor, refrigerant circuit, backup heater, defrosting, alarms, energy and COP. It also keeps an eye on the unit: it tells you when something looks wrong, and follows the trends over the days to warn you before a fault.

> :warning: **Unofficial app.** It is not affiliated with, endorsed or supported by Hitachi. CSNet Manager has no public API: the app uses it the way its web app does, so a change on Hitachi's side can break it until the app is updated.

---

## Three devices

![The three devices: heating zone, hot water and heat pump|690x333](https://raw.githubusercontent.com/Volfieldd/homey-csnet/main/docs/forum/images/devices.png)

| Device | What you get |
| --- | --- |
| **Heating zone** (thermostat), one per circuit C1 / C2 | Target temperature within the unit's own limits, room or water temperature, heat / off (cool and auto on units that have them), comfort / eco, what the circuit is doing, **boost** (raise the target for a while, then back), weekly schedule status |
| **Hot water** (water heater) | Target temperature with an adjustable maximum, tank temperature (top and bottom on units with both probes), on / off, **boost** (it can turn itself off once the tank is hot, or after a longest duration), the unit's **anti-legionella cycle** (when it starts, how long it ran, how hot the tank got), weekly schedule status |
| **Heat pump** | Outdoor, outgoing, return and target water temperatures, water flow and pressure, pump speed, compressor and frequency, defrosting, alarm code **with its meaning in your language**, health (with its own dashboard widget), electricity, heat and COP, compressor starts per hour and run length, estimated electric power, each circuit's heating curve. When your unit reports them: refrigerant temperatures and pressures, compressor current, **backup heater** and tank heater, mixing valve, **estimated heat output** |

## The heat pump, in one place

![The heat pump device: temperatures, water circuit, compressor and energy|690x287](https://raw.githubusercontent.com/Volfieldd/homey-csnet/main/docs/forum/images/heatpump-device.png)

- **Homey Energy**: the electricity the unit records feeds Homey Energy. You also get electricity and heat for today and this month, the totals since installation, and the **COP** of the month and over 12 months.
- **Refrigerant circuit and heaters**: compressor discharge, evaporator, gas and liquid pipes, high and low pressure, compressor current, the backup heater and the tank's electric heater, and the heat the heat pump puts in the water (kW, estimated from the flow and the temperature rise). Each value appears the first time your unit reports it, so you only see what your model has.
- **Alarms explained**: the code shows as on the unit (`3E`), with what it means, its origin and what to check, taken from CSNet Manager's own texts. Everything is available as Flow tokens.

## Dashboard widgets

![Heating, hot water and heat pump health widgets, light and dark|690x446](https://raw.githubusercontent.com/Volfieldd/homey-csnet/main/docs/forum/images/widgets.png)

Three widgets for your dashboards:

- **Heating**: temperature, what the circuit is doing, target slider, comfort / eco, on / off.
- **Hot water**: tank temperature, target slider, boost, on / off, the anti-legionella cycle while it runs.
- **Heat pump health**: a green, orange or red badge, each problem in progress with when it started and what to check, the unit's own alarm when it raises one, and the water pressure and flow. It updates live.

The sliders are coloured from eco to very hot, and you can change the ranges in each widget's settings.

## Health monitoring

![Health monitoring: seventeen checks, trends over the days and a push notification|690x402](https://raw.githubusercontent.com/Volfieldd/homey-csnet/main/docs/forum/images/monitoring.png)

The app checks every reading and warns you about a **low, high or falling water pressure** (a possible leak, compared at the same water temperature), **poor circulation**, a **compressor that runs without heating**, water or hot water that stays far under its target, **short cycles**, a unit that **stops reporting**, a **compressor discharge too hot**, **defrosts too long or too frequent**, and the **backup heater running in mild weather**. A check for the **signs of a refrigerant shortage** is there too, experimental and off by default.

It also **follows the trends over the days**: each day is summed up and kept for 45 days on your Homey, and the app warns you when the **water pressure falls a little every day** (with the number of days before it reaches the minimum), when **less water flows** at the same pump speed than the week before (a filter clogging up), and when the **COP of space heating drops** compared with similar days (outdoor temperature and heating need). The pressure is compared between days with the water about as warm, so the end of the heating season does not read as a leak. These start after a few days of readings.

An anomaly has to last before it is raised, and it is raised only once until it is over. Smaller variations (a pressure that moves with the water temperature, one long defrost) are only written to the event log. You get a **Health** status (*OK*, *To watch*, *Problem*), Homey's **Problem** alarm on the device tile, a warning on the device with the details, the **Heat pump health** widget, a timeline message, and Flow cards. Every threshold is a device setting.

It does not replace the yearly service, but it can tell you about a slow leak or a clogging filter before the unit stops.

## Prepare the service visit

![The two pages of a maintenance report, made from synthetic test data|690x487](https://raw.githubusercontent.com/Volfieldd/homey-csnet/main/docs/forum/images/report.png)

In the app's settings, **Maintenance and diagnosis** builds a report to hand to your technician: short (2 pages) or detailed, as a PDF, with the curves of water pressure, flow, compressor cycles, temperatures and energy, the alarms and anomalies to check, and a sheet for the visit. You can also note what was done (refill, filter, pump speed…) and compare before and after.

- It is built **on your Homey**, in English, French, Dutch or German. No AI service, nothing sent elsewhere.
- The curves need the **reading journal**, off by default: turn it on and let it collect a few days.
- Manufacturer limits are applied only once you have confirmed your model from the nameplate (Yutaki S and S Combi, R410A for now).
- It is not a certificate, a diagnosis or a Hitachi document.

*The pictured report uses made-up data.*

## Flows

![Example Flows: eco when everyone leaves, hot water from solar, leak alert|690x414](https://raw.githubusercontent.com/Volfieldd/homey-csnet/main/docs/forum/images/flows.png)

[details="All Flow cards"]
**When**
- Heat pump: *A reading changed*, *fell below*, *rose above* (outdoor and water temperatures, flow, pressure, pump speed, compressor frequency and current, refrigerant temperatures and pressures, estimated heat output, today's energy, COP)
- Heat pump: *An alarm was raised* (tokens: code, text, origin, what to check)
- Heat pump: *Problem detected*, *Problem over* (any problem or a given one)
- Heat pump: *The compressor started / stopped*, *Defrosting started / ended*, *The backup heater started / stopped*
- Heating zone: *Comfort / eco changed*, *Operation changed*
- Hot water: *Anti-legionella cycle started / ended*, *Operation changed*

**And**
- Heat pump: *A reading is above*, *A problem is in progress*, *The compressor is running*, *Defrosting is in progress*, *The backup heater is running*
- Heating zone: *Is in comfort / eco*, *The circuit is heating or cooling*, *A boost is running*, *A weekly schedule is driving the circuit*
- Hot water: *The water is being heated*, *Anti-legionella cycle is running*, *A weekly schedule is driving the hot water*

**Then**
- Heating zone: *Switch to comfort / eco*, *Start a boost* (+0.5 to 5 °C), *End the boost*
- Plus Homey's own cards for the thermostat, on / off, boost and alarms.
[/details]

The [user guide](https://github.com/Volfieldd/homey-csnet/blob/main/docs/user-guide.md#monitoring) has a set of recommended alert Flows: which problems should wake you up, and which can wait until the morning.

## How it works

![From the heat pump to Homey, through the ATW-IOT-01 module and CSNet Manager|690x253](https://raw.githubusercontent.com/Volfieldd/homey-csnet/main/docs/forum/images/how-it-works.png)

You sign in once with your CSNet Manager account, and every device uses it. The app reads the unit every minute (or every 2, 5 or 10 minutes, in the app's settings) and sends your orders through a short queue, so a Flow in a loop cannot flood CSNet. If CSNet refuses the password three times, the app waits 6 hours before trying again, so your account does not get locked.

> :bulb: **Tip:** give Homey its own CSNet account. CSNet Manager lets you invite a second user to your installation, so you can cut Homey's access without touching your own. [How to do it](https://github.com/Volfieldd/homey-csnet/blob/main/docs/user-guide.md#protecting-your-csnet-account)

## Requirements

- **Homey Pro** or **Homey Self-Hosted Server**, version 12.11.0 or later
- A Hitachi heat pump with an **ATW-IOT-01** module that works in the CSNET Home app
- A **CSNet Manager** account (csnetmanager.com)

## Compatibility

| Hardware | Status |
| --- | --- |
| Yutaki SC, one room-controlled circuit and a hot water tank | :white_check_mark: Tested (my own setup) |
| Other Yutaki models and Yutampo | Should work, not tested yet |
| Second circuit (C2), water-controlled circuits, cooling and auto modes | Supported, not tested yet |
| Swimming pool | Not supported |

**Testers wanted!** :pray: If you have another Yutaki model, a Yutampo, two circuits or cooling, please try the app and tell me how it goes, here or on GitHub. Even a "works fine on my S80" helps.

## Install

- **Homey App Store**: https://homey.app/a/io.github.volfieldd.csnet/
- **From source**: see the [development guide](https://github.com/Volfieldd/homey-csnet/blob/main/docs/development.md).

Then: *Devices → + → CSNet Home*, choose **Heating zone**, **Hot water** or **Heat pump**, sign in, and pick what to add.

## Languages

English, French, Dutch and German. The user guide too: [English](https://github.com/Volfieldd/homey-csnet/blob/main/docs/user-guide.md), [French](https://github.com/Volfieldd/homey-csnet/blob/main/docs/guide-utilisateur.md), [German](https://github.com/Volfieldd/homey-csnet/blob/main/docs/benutzerhandbuch.md) and [Dutch](https://github.com/Volfieldd/homey-csnet/blob/main/docs/gebruikershandleiding.md).

## Credits

This app is a port of [CSNet Home for Home Assistant](https://github.com/mmornati/home-assistant-csnet-home) by **Marco Mornati** and its contributors. They worked out how CSNet Manager works without any public API: the sign-in, the requests, what the unit's fields mean, the orders and the energy records. Thank you! :clap:

Thanks also to **Remco**, whose topic on reading and controlling a Yutaki through CSNet Manager listed the values CSNet reports: it was the starting point of the new readings of version 0.2.0.

## Links

- :package: Source code: https://github.com/Volfieldd/homey-csnet
- :book: User guide: https://github.com/Volfieldd/homey-csnet/blob/main/docs/user-guide.md
- :wrench: Alerts, thresholds and the report (in French): https://github.com/Volfieldd/homey-csnet/blob/main/docs/maintenance.md
- :bug: Report a problem: https://github.com/Volfieldd/homey-csnet/issues
- :scroll: Changelog: https://github.com/Volfieldd/homey-csnet/blob/main/CHANGELOG.md

Questions, ideas and feedback are welcome in this topic. For bugs, a GitHub issue with your heat pump model is the easiest way for me to follow up.

<sub>Hitachi, Yutaki, Yutampo and CSNet are trademarks of their owners. Homey is a trademark of Athom B.V.</sub>
