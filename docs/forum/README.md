# Homey Community forum topic

The announcement of the app on the [Homey Community forum](https://community.homey.app), ready to paste.

| | |
| --- | --- |
| **Category** | *Apps* |
| **Title** | `[APP][Pro] CSNet Home (unofficial) - Hitachi Yutaki & Yutampo heat pumps` |
| **Tags** | `heat-pump`, `climate`, `energy` (if the forum offers them) |
| **Text** | [post.md](post.md), in Discourse Markdown |
| **Images** | [images/](images/), 2400 px wide, shown at 690 px by the forum |

## Posting

1. Release the app as **Test** first ([publishing.md](../publishing.md)): the post links to the test page.
2. Merge this folder into `main`: the post shows its images from `raw.githubusercontent.com/.../main/docs/forum/images/`. Discourse copies remote images onto the forum when the post is saved.
   Not merged yet? Drag each image from `images/` into the editor instead, and replace the matching `![...](https://raw...)` line with what the editor inserts.
3. Paste `post.md` into a new topic and check the preview on the right before posting.
4. Once the app is live in the App Store, edit the *Install* section and the title (Homey App Store link instead of the test link).

## New versions

Reply in the same topic with the version's post, such as [release-0.4.0.md](release-0.4.0.md), once that version can be installed. If the topic is not open yet, post.md already covers it.

## Images

The sources are the pages in [design/forum/](../../design/forum/); the widgets image renders the real widget pages through `design/widget-preview.html`. After a change:

```bash
sh scripts/render-forum-images.sh            # every image
sh scripts/render-forum-images.sh flows      # one image
```

The heat pump values and the notification in the images are examples, and say so. `report.png` is the English example report, from synthetic data (needs `pdftoppm`).
