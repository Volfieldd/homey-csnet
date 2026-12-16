# Test fixtures

`elements_two_zones.json`, `installation_alarms.json` and the `ha-yutaki-s/` files come from the test suite of
[home-assistant-csnet-home](https://github.com/mmornati/home-assistant-csnet-home) (Apache License 2.0),
already sanitized there. `ha-yutaki-s/` holds the first answer of each kind from its recorded
`yutaki-s-8hp-midnight-defrost` sample (Yutaki S 8 HP, two air circuits, no hot water tank).

`translations/` holds excerpts of CSNet Manager's English and French translation files (the alarm
texts), from the same test suite (`translations_*_alarms.json`). The texts are Hitachi's; the app
reads them from CSNet Manager at run time and only the tests use these excerpts.
