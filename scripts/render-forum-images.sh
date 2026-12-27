#!/bin/sh
# Render the images of the Homey Community forum post (docs/forum/) from design/forum/
# (needs Google Chrome and ImageMagick). Usage: sh scripts/render-forum-images.sh [page ...]
set -eu
cd "$(dirname "$0")/.."
CHROME="${CHROME:-/Applications/Google Chrome.app/Contents/MacOS/Google Chrome}"
OUT=docs/forum/images
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
mkdir -p "$OUT"

# page:height of the page in CSS pixels (every page is 1200 px wide)
PAGES="banner:500 how-it-works:440 devices:580 heatpump-device:500 widgets:776 monitoring:700 flows:720 report:0"
if [ "$#" -gt 0 ]; then
  PAGES="$(for p in $PAGES; do for want in "$@"; do if [ "${p%%:*}" = "$want" ]; then echo "$p"; fi; done; done)"
fi

for entry in $PAGES; do
  page="${entry%%:*}"
  height="${entry##*:}"
  # the report: the two pages of the English summary, from synthetic data (needs pdftoppm)
  if [ "$page" = report ]; then
    node --import tsx scripts/render-examples.ts "$TMP/examples" >/dev/null
    pdftoppm -r 145 -png "$TMP/examples/summary-en.pdf" "$TMP/report"
    magick "$TMP"/report-*.png -resize 1176x -bordercolor '#9AA5B1' -border 2 -bordercolor white -border 10 +append -strip -define png:compression-level=9 "$OUT/report.png"
    echo "$OUT/report.png"
    continue
  fi
  "$CHROME" --headless=new --disable-gpu --hide-scrollbars --force-device-scale-factor=2 \
    --allow-file-access-from-files --lang=en-US --virtual-time-budget=4000 \
    --screenshot="$TMP/$page.png" --window-size="1200,$height" \
    "file://$PWD/design/forum/$page.html" >/dev/null 2>&1
  magick "$TMP/$page.png" -strip -define png:compression-level=9 "$OUT/$page.png"
  echo "$OUT/$page.png"
done
