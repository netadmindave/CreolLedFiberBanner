#!/bin/bash
# Collects the files of the Windows app in one folder: the page from the Android app, plus the Windows parts.
# Usage: BUILD=12 ./stage.sh <folder>
set -euo pipefail                                    # stop at the first error
cd "$(dirname "$0")"
FOLDER="${1:?Give the destination folder}"

mkdir -p "$FOLDER/ui" "$FOLDER/node_modules"
cp main.js preload.js package.json "$FOLDER/"
cp ../android/app/src/main/assets/* "$FOLDER/ui/"    # the shared page
cp desktop.js "$FOLDER/ui/"                          # replaces the empty desktop.js of the Android app
cp -r node_modules/dns-packet node_modules/@leichtgewicht "$FOLDER/node_modules/"
echo "${BUILD:-0}" > "$FOLDER/build.txt"
