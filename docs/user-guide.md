# User guide

*[Français](guide-utilisateur.md) · [Deutsch](benutzerhandbuch.md) · [Nederlands](gebruikershandleiding.md)*

CSNet Home connects Homey to a Hitachi air-to-water heat pump through the CSNet Manager cloud. This guide covers pairing, the three kinds of devices, their settings and Flow cards, the energy figures, and what to do when something goes wrong.

- [Before you start](#before-you-start)
- [Adding devices](#adding-devices)
- [Heating zone](#heating-zone)
- [Hot water](#hot-water)
- [Heat pump](#heat-pump)
- [Monitoring](#monitoring)
- [Energy and COP](#energy-and-cop)
- [How fresh the values are](#how-fresh-the-values-are)
- [Units](#units)
- [Troubleshooting](#troubleshooting)
- [Privacy](#privacy)
- [Protecting your CSNet account](#protecting-your-csnet-account)
- [Credits](#credits)

## Before you start

You need:

- Homey Pro or Homey Self-Hosted Server, version 12.11.0 or later;
- a Hitachi heat pump with the **ATW-IOT-01** module, working in the CSNET Home phone app;
- the user name and password of your **CSNet Manager** account (csnetmanager.com). Read [Protecting your CSNet account](#protecting-your-csnet-account) first: a secondary account for Homey alone is recommended.

Everything goes through Hitachi's cloud: if the CSNET Home app cannot reach your heat pump, Homey cannot either.

## Adding devices

1. In the Homey app: *Devices → + → CSNet Home*.
2. Choose the kind of device: **Heating zone**, **Hot water** or **Heat pump**.
3. The first time, sign in with your CSNet Manager account. The next devices skip this step.
4. Select the devices to add. The list shows what your installation has: one heating zone per circuit (C1, C2), one hot water tank, one heat pump per indoor unit.

All devices share one connection to CSNet Manager. To change the account, use **Repair** on any of them (*device → settings → Repair*) and sign in again.

## Heating zone

A heating circuit (C1 or C2), controlled on the room temperature (with a room thermostat) or on the water temperature. Homey shows it as a thermostat.

| Value | What it is |
| --- | --- |
| Target temperature | The setpoint. Room control: 0.5 °C steps within the unit's limits (11–35 °C by default). Water control: 1 °C steps. |
| Temperature | The temperature the circuit measures (room or water). |
| Thermostat mode | **Heat** or **Off**. Units that can cool or run on auto also get **Cool** and **Auto**. |
| Comfort / eco | The circuit's comfort or eco setpoint, as on the unit's controller. Only on circuits that have it. |
| Operation | What the circuit is doing: heating, setpoint reached, off, and so on. |

**Flow cards**

| Card | Kind |
| --- | --- |
| Comfort / eco changed (any, comfort or eco) | When |
| Comfort / eco is (or is not) … | And |
| Set comfort / eco | Then |
| Operation changed (token: operation) | When |
| The circuit is (or is not) heating or cooling | And |

**Dashboard widget: Heating.** Add it to a Homey dashboard and choose a heating zone. It shows the temperature, what the circuit is doing (a flame while it heats), a target slider coloured by range, − and + buttons, the on/off button and, on circuits that have it, comfort / eco:

| Colour | Room (default) | Water-controlled circuit (default) |
| --- | --- | --- |
| Blue | up to 19 °C: eco | up to 35 °C: low, the heat pump at its most efficient |
| Green | 19–21 °C: comfort | 35–45 °C: medium |
| Orange | 21–23 °C: warm, each degree costs about 7 % more | 45–55 °C: high, efficiency drops |
| Red | above 23 °C: very warm | above 55 °C: very high |

Change the limits in the widget's settings; empty settings use the defaults of the circuit's kind. The on/off button switches between heat and off.

Homey adds its usual thermostat cards: target temperature, temperature, thermostat mode.

## Hot water

The domestic hot water tank. Homey shows it as a water heater.

| Value | What it is |
| --- | --- |
| Target temperature | The tank setpoint, from 30 °C to the highest target (see the setting below). |
| Temperature | The temperature in the tank. |
| On / off | Hot water production. |
| Forced heating (boost) | Heats the tank now, whatever the schedule. Turning it on also turns hot water on. |
| Anti-legionella cycle | On while the unit runs its anti-legionella cycle. |
| Operation | What the tank is doing. |

**Setting: Highest target temperature.** Most units do not tell CSNet how hot their tank may go. The app then offers up to **60 °C**. Set this to what your tank and heat pump allow, up to 80 °C. A lower limit reported by the unit always applies.

**Flow cards**

| Card | Kind |
| --- | --- |
| Anti-legionella cycle started | When; token: the setting |
| Anti-legionella cycle ended | When; tokens: duration, temperature reached by the coldest part of the tank, setting, whether it was reached |
| Anti-legionella cycle is (or is not) running | And |
| Operation changed (token: operation) | When |
| The water is (or is not) being heated | And |

Homey adds its own cards for the target temperature, on/off and boost.

**Dashboard widget: Hot water temperature.** Add it to a Homey dashboard and choose your hot water device. It shows the tank temperature, a target slider coloured by range, − and + buttons, the boost and an on/off button:

| Colour | Range (default) | Meaning |
| --- | --- | --- |
| Blue | up to 45 °C | Eco: lukewarm, cheapest to heat |
| Green | 45–55 °C | Comfort: showers and dishes |
| Orange | 55–60 °C | Hot: the heat pump works harder |
| Red | above 60 °C | Very hot: scalding, often the backup heater (only when the highest target allows it) |

Change the limits in the widget's settings. The target is sent when you let go of the slider, or a moment after the last tap on − or +.

While the unit runs its anti-legionella cycle, the widget says so, with the cycle's setting.

### Anti-legionella cycle

The cycle is the unit's own: turn it on, and choose its day, time, temperature and duration, on the unit's controller (installer menu, *System configuration → DHW*, last page). CSNet Manager cannot start it, so Homey cannot either; the app tells when it runs and, at the end, what it did. Duration and temperature are measured at each reading of the unit, about once a minute.

The temperature the controller lets you choose is capped by the hot water maximum. Without the tank's electric heater, the heat pump alone tops out around 55 °C, which keeps legionella from growing but does not disinfect: a disinfection takes 60 °C for an hour, or 65 °C for a few minutes. To go higher, an installer has to enable the tank heater.

> For example: *When the anti-legionella cycle ended, and the setting was not reached, send a notification with the temperature reached.*

## Heat pump

The indoor unit and what it measures. It is named after its model (Yutaki SC, Yutaki S80…) when CSNet reports it.

| Value | Unit | What it is |
| --- | --- | --- |
| Outdoor temperature | °C | Measured by the unit's outdoor probe. |
| Water flow temperature | °C | Water leaving the heat pump towards the heating. |
| Water return temperature | °C | Water coming back from the heating. |
| Water target temperature | °C | The water temperature the unit aims for (weather compensation included). |
| Water flow | L/min | Flow in the water circuit. Other units: see [Units](#units). |
| Water pressure | bar | Pressure of the water circuit. Other units: see [Units](#units). |
| Pump speed | % | Speed of the circulation pump. |
| Compressor running | yes/no | Whether the compressor runs. |
| Compressor frequency | Hz | How fast it runs. |
| Defrosting | yes/no | The outdoor unit is defrosting. |
| Alarm, alarm code | | On when the unit reports an alarm, with its code as on the unit's controller (`18`, `3E`…). |
| Alarm (text) | | What the alarm means, in Homey's language, as CSNet Manager tells it. The texts are read from CSNet Manager when an alarm occurs. |
| Health | OK / To watch / Problem | The result of the app's [monitoring](#monitoring). |
| Health details | | The problem in progress explained, or the list of problems when there are several. |
| Electricity used (total), heat produced (total) | kWh | Since installation. See [Energy and COP](#energy-and-cop). |
| Electricity / heat today, this month | kWh | |
| COP this month, COP over 12 months | | Heat produced per kWh of electricity. |

A value the unit does not have (a probe that is not fitted) stays empty.

**Flow cards**

| Card | Kind |
| --- | --- |
| An alarm was raised (tokens: code, description, origin, what to check) | When |
| A reading changed (token: value) | When |
| A reading is (or is not) above a value | And |
| A reading fell below / rose above a value (token: value) | When |
| The compressor started / stopped | When |
| Defrosting started / ended | When |
| The compressor is (or is not) running | And |
| Defrosting is (or is not) in progress | And |

The two reading cards offer the outdoor temperature, the water temperatures (flow, return, target), the water flow and pressure, the pump speed, the compressor frequency, the electricity and heat of the day, and the COP of the month and over 12 months. The value is in the reading's unit (°C, L/min, bar, %, Hz, kWh). For example: *When* the outdoor temperature changed, *and* it is not above 2, *then* send a notification.

The *fell below* and *rose above* cards run once, when the reading crosses the value. For example: *When* the water pressure fell below 1.1, *then* send me a notification.

Homey also adds its own cards for the alarm and the electricity meter.

## Monitoring

The app watches the heat pump at every reading (every minute) and tells you when it does not work as it should, often before the unit raises an alarm itself. It does not replace the yearly service and cannot predict a mechanical failure: it spots readings that are out of the ordinary.

| Check | When the app raises it | Severity | What it can mean |
| --- | --- | --- | --- |
| Unit not reporting | CSNet Manager has not heard from the unit for 30 min | Problem | Power cut, Wi-Fi, ATW-IOT-01 module. The other checks pause: the values are no longer current. |
| Low water pressure | Under the lowest pressure for 5 min | Problem | Pressure to top up, leak |
| Water pressure drop | A fall of 0.2 bar or more within 3 h, at a comparable water temperature, for 10 min | Problem | Leak, dripping safety valve |
| High water pressure | Over the highest pressure for 10 min | To watch | Flat expansion vessel, overfilled circuit |
| Poor water circulation | The pump runs but the flow stays under the minimum for 5 min | Problem | Clogged filter, air in the circuit, closed valve |
| No heat produced | Compressor running for 45 min with less than 1 °C between outgoing and return water | Problem | The heat pump runs without heating |
| Water not reaching its target | Outgoing water more than 5 °C under its target for 2 h of running | To watch | Not enough output, settings to review |
| Short cycles | More compressor starts in an hour than the limit (6) | To watch | Compressor wear, settings to review |

How it works:

- **No alert for a moment's blip.** Each anomaly must last the time shown before it is raised, and a problem is raised once, until it is over.
- **Expansion is not a leak.** Warm water raises the pressure: the pressure drop only compares readings at a close water temperature (3 °C apart at most). It needs an hour of readings after the app starts.
- **Defrosting and cooling** do not count as heating.
- **When a problem ends.** The pressure must climb a little above the minimum (0.05 bar); after a drop, it must come back near its value before the drop. Heating must make at least 2 °C between outgoing and return water again.
- Problems in progress are kept when the app restarts: they are not raised a second time.

**Being told**

- The **Health** capability turns to *To watch* or *Problem*, and **Health details** says what to check.
- The **Problem detected** alarm (Homey's *Problem* alarm) turns on for a *Problem* (not for *To watch*) and when the unit raises its own alarm. Set the device's status indicator to this alarm: the heat pump's tile then shows "Problem". Homey picks the tile's colour. This alarm also brings Homey's Flow cards *A problem is detected*, *The problem is solved* and *There is a problem*.
- While a problem or a *To watch* point is in progress, the device shows a Homey **warning** with the details; it goes away once everything is back to normal.
- **Dashboard widget: Heat pump health.** Add it to a dashboard and choose your heat pump. It shows a green (*All good*), orange (*To watch*) or red (*Problem*) badge, each problem in progress with when it started and what to check, the unit's own alarm when it raises one, and the water pressure and flow.

  ![Heat pump health widget](images/widget-heatpump-health.png)
- Each problem, and its end, is written in the Homey **timeline** (can be turned off in the device settings).
- Flow cards, to send a push notification, a message or turn on a light:

| Card | Type |
| --- | --- |
| Problem detected: *any problem* or a given one (tokens: problem, details, severity) | When |
| Problem over: *any problem* or a given one (same tokens) | When |
| A problem is (or is not) in progress | And |

For example: *When* a problem was detected (*any problem*), *then* send a push notification with the *Problem* and *Details* tokens.

**Recommended alert Flows**

Not every problem deserves the same alert. A leak, or a heat pump that stops heating in mid-winter, should wake you up; short cycles can wait for the next day. A few Flows to start with, to adapt:

| Flow | When | And | Then |
| --- | --- | --- | --- |
| **1. Urgent: leak or heating down** | Problem detected: *water pressure drop*, *low water pressure*, *poor water circulation*, *no heat produced* (one Flow per problem, or one Flow with several *When* cards) | | Push notification to every user: *Problem* and *Details*; turn a light red |
| **2. Frost risk** | Problem detected: *unit not reporting* | The outdoor temperature is not above 3 | Urgent push notification: "The heat pump no longer answers and it is freezing: check the breaker and the Wi-Fi module" |
| **3. Unit alarm** | An alarm was raised | | Push notification with *Alarm code*, *Description* and *What to check* |
| **4. Pressure to top up soon** | The water pressure fell below 1.2 | | Plain notification: "Top up the heating circuit pressure soon" (before the 1 bar threshold) |
| **5. To watch** | Problem detected: *high water pressure*, *water not reaching its target*, *short cycles* | | Plain notification, or a timeline message only |
| **6. Back to normal** | Problem over: *any problem* | | Plain notification: *Problem* "over"; turn the red light off |
| **7. Daily reminder** | Every day at 9:00 | A problem is in progress | Plain notification with the heat pump's *Health details* |

Tips:

- **For an urgent alert to wake you up**, allow the Homey app's notifications through Focus / Do Not Disturb on your phone, or use a notification app that handles priorities (Pushover, Telegram…), keeping the highest priority for Flows 1 and 2.
- **Tell someone else** while you are away: add the person looking after the house as a Homey user, or send a text or an e-mail with a suitable app.
- **A light or LED strip** that changes colour is a good signal for the whole household: red for a problem, orange for *To watch*.
- **No automatic action on the heat pump** in these Flows: turning the heating off on a leak does not fix it, and a heat pump stopped in winter can freeze. Leave the decision to a person.

**Settings** (Heat pump device → Settings → Monitoring)

| Setting | Default | |
| --- | --- | --- |
| Notify in the timeline | yes | |
| Watch the water pressure | yes | Low, high and drop |
| Lowest pressure | 1 bar | Your installer's value is best: it is often marked on the pressure gauge or in the service booklet. |
| Highest pressure | 2.5 bar | The safety valve usually opens at 3 bar. |
| Pressure drop | 0.2 bar | Within 3 hours. |
| Watch the water circulation | yes | |
| Lowest water flow | 5 L/min | Your unit reports the flow in steps of about 1.7 L/min. |
| Watch the heat production | yes | No heat produced, water not reaching its target |
| Watch for short cycles | yes | |
| Most starts per hour | 6 | |
| Watch the connection of the unit | yes | |

The default thresholds are common values for an air-to-water heat pump, not Hitachi values. After a week or two, look at your installation's usual values (water pressure, flow) in Homey's history and adjust them if needed. A reading a minute does not see a compressor start that lasts less than a minute.

## Energy and COP

The figures come from the energy records CSNet Manager keeps for your unit, the same as on the consumption page of the CSNet web app: electricity taken and heat produced, for heating, cooling, hot water and pool, counted in **whole kWh**.

- **Electricity used (total)** is a meter that only goes up. Homey Energy uses it as the heat pump's consumption.
- **Today** and **this month** follow your Homey's time zone. Since CSNet counts whole kWh, they move in steps.
- **COP** is heat produced divided by electricity used. It stays empty below 1 kWh of electricity.
- The records are read every 15 minutes, and CSNet updates them about once an hour.

How CSNet measures the electricity depends on your installation (an electricity meter connected to the unit, or Hitachi's own estimate). Compare with your own meter if you need exact figures.

## How fresh the values are

- Readings: every minute.
- After you change something: read again after 5 and 30 seconds. The value you set stays on screen meanwhile, for up to 3 minutes, because CSNet takes a moment to apply orders.
- Energy: every 15 minutes.
- Orders are sent one at a time, 1.5 seconds apart, as the CSNet web app does.

## Units

The app works in °C, bar and L/min. To see other units, open the app's settings in Homey (**Apps → CSNet Home**, then its settings) and choose each quantity:

| Quantity | Choices |
|---|---|
| Temperature | Like the Homey, Celsius (°C), Fahrenheit (°F) |
| Water pressure | Like the Homey, bar, psi, kilopascal (kPa) |
| Water flow | Like the Homey, litres per minute (L/min), US gallons per minute (gal/min), cubic metres per hour (m³/h) |

**Like the Homey**, the default, follows the Homey's unit system: metric gives °C, bar and L/min, imperial gives °F, psi and gal/min.

The choice applies to:

- the widgets' temperatures, pressure and flow;
- the heat pump's **Water pressure** and **Water flow**, on the device and in Insights (earlier values stay in the earlier unit);
- the monitoring's texts, the device warning and the notifications;
- the Flow cards of the heat pump's readings (the value you give and the one they compare), and the temperatures of the anti-legionella cards.

It does not change:

- the temperatures on the devices' tiles and Homey's own thermostat cards: Homey shows them in its own unit;
- the device and widget settings (monitoring thresholds, hot water maximum, the widgets' colour limits), which stay in °C, bar and L/min;
- the step of the widgets' buttons: 0.5 °C or 1 °C, that is 0.9 °F or 1.8 °F.

## Troubleshooting

| You see | What to do |
| --- | --- |
| *CSNet Manager refused the credentials. Repair the device to enter them again.* | Your password changed, or CSNet refused it several times. The app then tries it only every 6 hours, so the account does not get locked. Use **Repair** on a device and sign in again. |
| *CSNet Manager does not answer. The app keeps trying.* | CSNet Manager (or your internet) has been unreachable for about 3 minutes. The devices come back by themselves. Check that the CSNET Home app works. |
| *This zone is no longer in the CSNet Manager installation.* | The circuit or tank was removed or re-created in CSNet. Remove the device and add it again. |
| *CSNet Manager did not accept the order. Try again later.* | Try again a little later. If it keeps happening, check that the same change works in the CSNET Home app. |
| A value is stuck or wrong | Compare with the CSNET Home app, then [open an issue](https://github.com/Volfieldd/homey-csnet/issues) with your heat pump model. |

After several failed sign-ins the app waits longer and longer before trying again (from 1 minute up to 30 minutes), so that CSNet does not lock your account. If CSNet refuses the password three times in a row, it only tries again every 6 hours, until you repair a device. This pause lasts across restarts of the app or of the Homey.

## Privacy

Your CSNet Manager user name and password are stored in the app's settings on your Homey and sent only to CSNet Manager (www.csnetmanager.com). The app sends nothing anywhere else. When you delete the last device of the app, or close the pairing without adding any device, it forgets them.

## Protecting your CSNet account

Whoever signs in to your CSNet Manager account can change the heating and hot water of the house. Here is how the app handles your credentials, and what you can do on your side.

**What the app does**

- The password is checked with CSNet before it is saved: a refused password is not kept.
- It is saved **in plain text** in the app's settings on the Homey. Homey offers apps no encrypted vault, and CSNet has no token access: the app must keep the password to sign in again when the session expires.
- It is only sent to the CSNet Manager site, over HTTPS. The app does not follow a redirect to another site, never writes it in its logs and never shows it.
- The session (cookies) lives in memory only: restarting the app forgets it.
- Deleting the last device of the app, or closing the pairing without adding a device, erases the user name and password.

**What you can do**

- **A secondary account for Homey alone (recommended).** CSNet Manager lets you invite another user to your installation:
  1. take an e-mail address you use for nothing else;
  2. from your CSNet Manager account, invite that address to your installation;
  3. accept the invitation received at that address and choose a password you use nowhere else;
  4. sign in once with that account in the CSNET Home app and check that it can change a target: the Homey app needs the same rights;
  5. use that account, not yours, to add the devices in Homey (or **Repair** an existing device to switch accounts).

  You can cut Homey's access at any time by removing that user from the installation, without touching your main account or the CSNET Home app on your phone.
- **Otherwise, a password used only for CSNet.** Do not reuse the one of your e-mail or another service: if it leaked from the Homey, only CSNet would be exposed.
- **Protect the Homey itself.** On a Homey Self-Hosted Server, the apps' settings are stored on the machine that runs the server: limit who can reach it, and encrypt or protect its backups. HomeyScript scripts and apps with full access to Homey can in principle read other apps' settings: install only what you know.
- **When in doubt**, change the password on csnetmanager.com, then use **Repair** on a device of the app to enter the new one.

## Credits

This app is a port of [CSNet Home for Home Assistant](https://github.com/mmornati/home-assistant-csnet-home) by Marco Mornati (@mmornati) and its contributors. See [CREDITS.md](../CREDITS.md).
