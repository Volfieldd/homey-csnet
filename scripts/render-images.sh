#!/bin/sh
# Render the Store images and the widget previews from the sources in design/ (needs Google Chrome and ImageMagick).
set -eu
cd "$(dirname "$0")/.."
CHROME="${CHROME:-/Applications/Google Chrome.app/Contents/MacOS/Google Chrome}"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT

# App image: a Yutaki S in a laundry room (photo from Hitachi, see NOTICE)
mkdir -p assets/images
magick design/photos/app.jpg -resize 1000x700^ -gravity center -extent 1000x700 -strip "$TMP/app.png"
magick "$TMP/app.png" assets/images/xlarge.png
magick "$TMP/app.png" -resize 500x350 -strip assets/images/large.png
magick "$TMP/app.png" -resize 250x175 -strip assets/images/small.png

# Driver images: the Hitachi product photos of design/photos/ (see NOTICE), cut out on a transparent background
driver_images() { # driver cut-out.png
  out="drivers/$1/assets/images"
  mkdir -p "$out"
  magick "$2" -background none -gravity center -extent 1000x1000 -strip "PNG32:$out/xlarge.png"
  magick "$out/xlarge.png" -resize 500x500 -strip "PNG32:$out/large.png"
  magick "$out/xlarge.png" -resize 75x75 -strip "PNG32:$out/small.png"
}

# The indoor unit is a plain rectangle in its photo; the outdoor unit is cut from its white backdrop
magick design/photos/combi.png -crop 138x401+281+23 +repage -colorspace sRGB "PNG32:$TMP/combi.png"
magick design/photos/outdoor-unit.png -alpha set -bordercolor white -border 1 -fuzz 3% -fill none \
  -draw "alpha 0,0 floodfill" -shave 1x1 -trim +repage "PNG32:$TMP/outdoor.png"

# Heat pump: indoor and outdoor units, side by side on the same floor
magick \( "$TMP/combi.png" -resize x900 \) \( -size 24x900 xc:none \) \( "$TMP/outdoor.png" -resize x680 \) \
  -background none -gravity south +append "PNG32:$TMP/heatpump.png"
driver_images heatpump "$TMP/heatpump.png"

# Hot water: the indoor unit, which holds the tank
magick "$TMP/combi.png" -resize x920 "PNG32:$TMP/dhw.png"
driver_images dhw "$TMP/dhw.png"

# Heating zone: the wired controller, white on white, so its outline is drawn by hand
magick design/photos/thermostat.jpg -alpha set \( +clone -alpha transparent -fill white \
  -draw "path 'M 422,204 Q 421,189 437,188 L 900,183 Q 915,183 916,198 L 929,694 Q 930,709 914,710 L 448,719 Q 433,719 432,704 Z'" \) \
  -compose DstIn -composite -trim +repage -resize 860x860 "PNG32:$TMP/thermostat.png"
driver_images heating-zone "$TMP/thermostat.png"

# Widget previews: shapes only, no text, in light and dark (design/widget-shapes.html)
for widget in dhw-temperature heating heatpump-health; do
  for mode in light dark; do
    "$CHROME" --headless=new --disable-gpu --hide-scrollbars --force-device-scale-factor=1 \
      --default-background-color=00000000 --virtual-time-budget=1000 \
      --screenshot="$TMP/$widget-$mode.png" --window-size=1024,1024 \
      "file://$PWD/design/widget-shapes.html?widget=$widget&mode=$mode" >/dev/null 2>&1
    magick "$TMP/$widget-$mode.png" -strip "widgets/$widget/preview-$mode.png"
  done
done

echo "Images rendered."
