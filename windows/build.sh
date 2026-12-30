#!/bin/bash
# Builds the Windows installer. This runs on Linux, and needs node, unzip and makensis (apt install nsis).
# Usage: BUILD=12 ./build.sh out.exe
# If you already downloaded Electron, say where: ELECTRON_ZIP=...
set -euo pipefail                                    # stop at the first error

OUT=$(realpath -m "${1:?Give the output file}")
mkdir -p "$(dirname "$OUT")"
cd "$(dirname "$0")"
export BUILD="${BUILD:-0}"

# Electron: the browser that our app runs in. The checksum proves that we got exactly the file we expect.
VERSION=45.8.3
CHECKSUM=ecd177071a451c969516cc945187ea1c9dcd5c95804c852081e8d36a994c7600
ZIP="${ELECTRON_ZIP:-../build/electron.zip}"

# Start with an empty work folder
WORK=../build/windows
mkdir -p "$WORK"
find "$WORK" -mindepth 1 -delete

# 1. Get Electron and unpack it
if [ ! -f "$ZIP" ]; then
  curl -sfL -o "$ZIP" "https://github.com/electron/electron/releases/download/v$VERSION/electron-v$VERSION-win32-x64.zip"
fi
echo "$CHECKSUM  $ZIP" | sha256sum -c --quiet
unzip -q "$ZIP" -d "$WORK"

# 2. Remove what we do not need: other languages and the example app
find "$WORK/locales" -name '*.pak' ! -name 'en-US.pak' -delete
rm -f "$WORK/resources/default_app.asar"

# 3. Add our app
[ -d node_modules/resedit ] || npm ci --silent       # gets the two packages named in package.json
./stage.sh "$WORK/resources/app"
node pack.js "$WORK" "$BUILD"

# 4. Make the installer
makensis -V2 -DOUT="$OUT" -DSRC="$WORK" -DBUILD="$BUILD" installer.nsi
