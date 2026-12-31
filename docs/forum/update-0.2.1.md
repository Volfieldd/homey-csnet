# Forum update for 0.2.1

Version 0.2.1 is live in the Homey App Store. Two things to do in the topic: edit the first post (it holds the 0.2.0 text), then post the reply.

## 1. Edit the first post

Edit it in place rather than pasting a new text: the images already in the topic stay as they are.

**Under the introduction**, add this line after the "Unofficial app" warning:

```markdown
> :white_check_mark: **Now in the Homey App Store:** https://homey.app/a/io.github.volfieldd.csnet/
```

**In "Install"**, replace the two lines *Test version* and *Homey App Store* with:

```markdown
- **Homey App Store**: https://homey.app/a/io.github.volfieldd.csnet/
```

If the title of the topic contains "Test" or "Beta", take it out.

Do not paste [post.md](post.md) yet: it describes version 0.4.0.

## 2. Post the reply

```markdown
## :tada: CSNet Home is now in the Homey App Store

Version **0.2.1** passed Athom's review: https://homey.app/a/io.github.volfieldd.csnet/

No test link needed any more: install it from the store and it updates by itself.

**What changed since 0.2.0**
- The app is now simply named **CSNet Home**. It is still a community app, not affiliated with Hitachi.
- New images for the app and its three devices, and new widget previews.

The features are those of 0.2.0: heating zones and hot water with boost, the heat pump's readings and energy, three widgets, and health monitoring with trends over the days.

**Already using the test version?** Your devices, settings and Flows stay as they are.

**Two known false alarms**, fixed in the next version:
- *No heat produced* or *Water not reaching its target* while the hot water tank is being heated.
- *Water pressure slowly falling* or *Efficiency falling* when the weather turns mild or the heating stops for the season. Colder water simply has a lower pressure: check the gauge before looking for a leak.

**Next**: a maintenance report in PDF for your technician, a boost that turns itself off, and a choice of units. It will come as a test version first.

Thank you to everyone who tried the test version :pray: If you have a model other than a Yutaki SC, a second circuit or cooling, I would love to hear how it goes, even just "works fine".
```
