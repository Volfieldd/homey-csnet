## :tada: Version 0.2.0 is out in test

**Test version**: https://homey.app/en-us/app/io.github.volfieldd.csnet/test/

A big one: the health monitoring now looks ahead, the heat pump shows a lot more of what CSNet reports, and heating zones get a boost.

### Health monitoring that warns before a fault

New checks while the unit runs:
- **Compressor discharge too hot** (over 100 °C for 10 min)
- **Defrost too long** (over 15 min) or **too frequent** (more than 4 in 2 hours)
- **Backup heater running in mild weather** (for an hour above 5 °C outside): it costs 3 to 4 times the heat pump's heat
- **Signs of a refrigerant shortage**: experimental and off by default, turn it on in the device settings if you want to try it

And **trends over the days**. Each day is summed up and kept for 45 days on your Homey, so the app can warn you when:
- the **water pressure falls a little every day**, and tell you in how many days it will reach the minimum (a slow leak, a dripping safety valve, an expansion vessel to recharge)
- **less water flows at the same pump speed** than the week before (a filter or strainer clogging up)
- the **COP drops** compared with days at the same outdoor temperature

The trends need a few days of readings before they start (5 days for the pressure). Every check and threshold is a device setting.

### More readings on the heat pump

Average outdoor temperature, water at the heat pump's outlet (before a backup heater), compressor discharge, evaporator, refrigerant gas and liquid pipes, compressor current, refrigerant high and low pressure, mixing valve, **backup heater** and tank electric heater, and an **estimated heat output** in kW. Each one appears the first time your unit reports it, so you only see what your model has.

New Flow cards: *The backup heater started / stopped* and *The backup heater is running*, and all the new values are in the reading cards. The hot water device also shows the **top and bottom of the tank** on units with both probes.

### Boost for heating zones

*Start a boost* raises the target by 0.5 to 5 °C, *End the boost* takes off exactly what it added, and *A boost is running* tells you if one is on. For example, to store solar surplus as heat in a concrete floor. The target never drifts, even if the two cards do not always run in pairs.

### Weekly schedule

Heating zones and hot water show **Weekly schedule active**, with a matching condition. Good to know in a Flow: a schedule set in CSNet Manager or on the unit can overwrite a target set from Homey at its next step.

### Reading interval

In the app's settings (*More → Apps → CSNet Home → Settings*), CSNet Manager can be read every 1, 2, 5 or 10 minutes. Every minute stays the default: it gives the most precise monitoring.

### Fixes

- The short cycle warning could read "started 1 times in an hour (limit 6)" after a restart.
- Thermostat modes showed in English in German and Dutch on circuits that can cool or run on auto.

---

Thanks to **Remco** for his topic on reading and controlling a Yutaki through CSNet Manager: his list of the values CSNet reports was the starting point of this version :pray:

**Feedback welcome**, especially:
- the **refrigerant pressures**: if you have a gauge or the installer's readings, do they match?
- the **refrigerant shortage** check, if you turn it on: false alarms, or nothing at all?
- any value that looks wrong or stays empty on your model

Full list of changes: [changelog](https://github.com/Volfieldd/homey-csnet/blob/main/CHANGELOG.md)
