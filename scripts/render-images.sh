#!/bin/sh
# Render the Store images and the widget previews from the sources in design/ (needs Google Chrome and ImageMagick).
set -eu
cd "$(dirname "$0")/.."
CHROME="${CHROME:-/Applications/Google Chrome.app/Contents/MacOS/Google Chrome}"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT

render() { # svg width height out
  "$CHROME" --headless=new --disable-gpu --hide-scrollbars --force-device-scale-factor=1 \
    --screenshot="$4" --window-size="$2,$3" "file://$PWD/$1" >/dev/null 2>&1
}

render design/app-image.svg 1000 700 "$TMP/app.png"
mkdir -p assets/images
magick "$TMP/app.png" -strip assets/images/xlarge.png
magick "$TMP/app.png" -resize 500x350 -strip assets/images/large.png
magick "$TMP/app.png" -resize 250x175 -strip assets/images/small.png

for driver in heatpump heating-zone dhw; do
  render "design/driver-$driver.svg" 1000 1000 "$TMP/$driver.png"
  out="drivers/$driver/assets/images"
  mkdir -p "$out"
  magick "$TMP/$driver.png" -strip "$out/xlarge.png"
  magick "$TMP/$driver.png" -resize 500x500 -strip "$out/large.png"
  magick "$TMP/$driver.png" -resize 75x75 -strip "$out/small.png"
done
# Widget previews: the real widget pages in light and dark (design/widget-preview.html)
for widget in dhw-temperature heating heatpump-health; do
  for mode in light dark; do
    "$CHROME" --headless=new --disable-gpu --hide-scrollbars --force-device-scale-factor=2 \
      --allow-file-access-from-files --default-background-color=00000000 --lang=en-US --virtual-time-budget=3000 \
      --screenshot="$TMP/$widget-$mode.png" --window-size=512,512 \
      "file://$PWD/design/widget-preview.html?widget=$widget&mode=$mode" >/dev/null 2>&1
    magick "$TMP/$widget-$mode.png" -strip "widgets/$widget/preview-$mode.png"
  done
done

echo "Images rendered."
