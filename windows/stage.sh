#!/bin/bash
# Puts the app's files together: the shared screens from the Android app plus the Windows-only parts
set -euo pipefail
cd "$(dirname "$0")"; D="${1:?destination folder}"
mkdir -p "$D/ui" "$D/node_modules"
cp main.js preload.js package.json icon.png "$D/"
cp ../android/app/src/main/assets/{index.html,map.js,secure.js,updates.js} desktop.js "$D/ui/"
cp -r node_modules/dns-packet node_modules/@leichtgewicht "$D/node_modules/"
echo "${BUILD:-0}" > "$D/build.txt"
