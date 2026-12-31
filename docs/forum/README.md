# Homey Community forum topic

The announcement of the app on the [Homey Community forum](https://community.homey.app), ready to paste.

| | |
| --- | --- |
| **Category** | *Apps* |
| **Title** | `[APP][Pro] CSNet Home (unofficial) - Hitachi Yutaki & Yutampo heat pumps` |
| **Tags** | `heat-pump`, `climate`, `energy` (if the forum offers them) |
| **Text** | [post.md](post.md), in Discourse Markdown |
| **Images** | [images/](images/), 2400 px wide, shown at 690 px by the forum |

## The first post

The topic is open. Its first post holds the 0.2.0 text; [update-0.2.1.md](update-0.2.1.md) brings it to 0.2.1, now live in the Homey App Store.

[post.md](post.md) is the whole text for **0.4.0**: paste it over the first post once 0.4.0 is live in the App Store, not before, as it describes what store users do not have yet. It shows its images from `raw.githubusercontent.com/.../main/docs/forum/images/`, so merge this folder into `main` first. Discourse copies remote images onto the forum when the post is saved.

## New versions

Reply in the same topic once the version can be installed: [release-0.4.0.md](release-0.4.0.md) when 0.4.0 is released as Test. Once it is live, replace the test link in the reply with `https://homey.app/a/io.github.volfieldd.csnet/`.

## Images

The sources are the pages in [design/forum/](../../design/forum/); the widgets image renders the real widget pages through `design/widget-preview.html`. After a change:

```bash
sh scripts/render-forum-images.sh            # every image
sh scripts/render-forum-images.sh flows      # one image
```

The heat pump values and the notification in the images are examples, and say so. `report.png` is the English example report, from synthetic data (needs `pdftoppm`).
