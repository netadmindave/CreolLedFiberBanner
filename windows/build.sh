#!/bin/bash
# Builds the Windows installer on Linux. Needs node, unzip and makensis (apt install nsis).
# Usage: BUILD=12 ./build.sh out.exe     (ELECTRON_ZIP can point at an already downloaded copy)
set -euo pipefail
OUT=$(realpath -m "${1:?output file}"); mkdir -p "$(dirname "$OUT")"; cd "$(dirname "$0")"
V=45.8.3; SUM=ecd177071a451c969516cc945187ea1c9dcd5c95804c852081e8d36a994c7600
Z=${ELECTRON_ZIP:-../build/electron.zip}; W=../build/windows; mkdir -p "$W"; find "$W" -mindepth 1 -delete
[ -f "$Z" ] || curl -sfL -o "$Z" "https://github.com/electron/electron/releases/download/v$V/electron-v$V-win32-x64.zip"
echo "$SUM  $Z" | sha256sum -c --quiet
[ -d node_modules/resedit ] || npm ci --silent
unzip -q "$Z" -d "$W"
find "$W/locales" -name '*.pak' ! -name 'en-US.pak' -delete; rm -f "$W/resources/default_app.asar"
BUILD=${BUILD:-0} ./stage.sh "$W/resources/app"
node pack.js "$W" "${BUILD:-0}"
makensis -V2 -DOUT="$OUT" -DSRC="$W" -DBUILD="${BUILD:-0}" installer.nsi
