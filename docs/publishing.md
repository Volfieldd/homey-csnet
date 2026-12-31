# Publishing to the Homey App Store

From the code on GitHub to an app anyone can install. The steps follow Athom's [publishing guide](https://apps.developer.homey.app/app-store/publishing) and [App Store guidelines](https://apps.developer.homey.app/app-store/guidelines).

## The path

```mermaid
flowchart LR
  A[homey app publish] --> B[Draft]
  B --> C[Test<br/>link to share]
  C --> D[Submit for certification]
  D --> E{Athom review}
  E -- approved --> F[Live in the App Store]
  E -- changes asked --> A
```

| Stage | Who can install | What happens |
| --- | --- | --- |
| **Draft** | Nobody | `homey app publish` uploads a build to your account. |
| **Test** | Anyone with the test link | You release the build as Test from the developer tools. Good for a few volunteer testers. |
| **Certification** | — | Athom reviews the app against the guidelines. A first release always goes through it. |
| **Live** | Every Homey user | The app appears in the App Store. Later versions go through the same path. |

## Before publishing

- [ ] `npm run check` passes (lint, types, tests, validation at the publish level).
- [ ] Version and changelog: `homey app version minor` (or `patch`), with the English, French, Dutch and German texts of what changed.
- [ ] Images and icons up to date (`npm run images` after editing `design/`).
- [ ] `README.txt`, `README.fr.txt`, `README.nl.txt` and `README.de.txt` are short (two paragraphs), with no links and no list of features.
- [ ] The app works on a real installation, including after an update with `homey app install` (devices kept).
- [ ] Optionally, `homey app review`: an AI check against the guidelines (needs an OpenAI or Anthropic API key).

What is left for each version, and the texts to post, are in [releases/](releases/).

## Publishing

```bash
homey login                      # the Athom account the app is published under
homey app publish
```

Then go to [tools.developer.homey.app](https://tools.developer.homey.app) → *Apps SDK* → *My Apps* → the app:

1. Release the new build as **Test** and share the test link with testers.
2. When it is ready, **Submit for certification**. For a first release, untick "publish directly after approval" if you want to keep control of the release date.
3. After approval, publish it **Live** (or it goes live by itself if the box was ticked).

Athom reviews within about two weeks, faster when everything meets the guidelines. The answer is an approval, feedback to address, or questions; a rejection says what to change. The test link is `https://homey.app/en-us/app/io.github.volfieldd.csnet/test/`, the store page `https://homey.app/a/io.github.volfieldd.csnet/`. The first version live in the store is 0.2.1 (December 2026).

## Points the reviewers will look at

- **Name**: short, at most four words, no "Homey"/"Athom", no protocol names. The guidelines prefer the brand name. This app is unofficial: the readme states it is not affiliated with Hitachi. The name carries no qualifier such as "(unofficial)": certification refused it (December 2026).
- **Description**: a one-liner that does not repeat the name and does not say "adds support for…".
- **Images**: app image lively and not a flat icon; driver images on white showing the device; no Homey logo anywhere.
- **Icons**: line drawings, transparent background, full 960 × 960 canvas, a different icon for each driver.
- **Translations**: everything in English, French, Dutch and German, consistently (`test/translations.test.ts` fails on a gap).
- **Credits**: code based on another project must say so in the manifest (`contributors`) and have its author's consent. This app ports the Apache-2.0 [CSNet Home for Home Assistant](https://github.com/mmornati/home-assistant-csnet-home) by Marco Mornati: the licence allows it, the manifest and [CREDITS.md](../CREDITS.md) credit it, and the guidelines ask for the author's consent: Marco gave it on 17 December 2026 in [issue #317](https://github.com/mmornati/home-assistant-csnet-home/issues/317#issuecomment-7811437541). Mention it when submitting.
- **Duplicates**: one app per brand or concept. In December 2026 no CSNet or Yutaki app was in the App Store (only HomeyScript recipes on the community forum, and an app for Hitachi air conditioners on airCloud Go). Mention it when submitting.

## After release

- Answer issues on GitHub (the app's support link).
- Announce it on the [Homey Community forum](https://community.homey.app) under *Apps*, in a topic named after the app, which is where users look for help.
- Each update: version and changelog, `homey app publish`, Test, then submit for certification again.
