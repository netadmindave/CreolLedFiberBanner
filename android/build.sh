#!/bin/bash
# Builds the Android app. Most projects use Gradle for this, which does the same steps behind the scenes.
# Needs a JDK, plus aapt, dalvik-exchange, zipalign and apksigner (all in Ubuntu's apt).
# Usage: ANDROID_JAR=.../android-34/android.jar SIGNING_DIR=../signing BUILD=12 ./build.sh out.apk
set -euo pipefail                                    # stop at the first error

OUT=$(realpath -m "${1:?Give the output file}")
mkdir -p "$(dirname "$OUT")"
cd "$(dirname "$0")"
KEYS=$(realpath "${SIGNING_DIR:-../signing}")
SOURCE=app/src/main

# Start with an empty work folder
WORK=../build/android
mkdir -p "$WORK"
find "$WORK" -mindepth 1 -delete
mkdir -p "$WORK/generated" "$WORK/classes"

# 1. Pack the page, the icon and the manifest. An APK is really a zip file.
aapt package -f -m -J "$WORK/generated" -F "$WORK/unsigned.apk" \
  -M "$SOURCE/AndroidManifest.xml" -S "$SOURCE/res" -A "$SOURCE/assets" -I "$ANDROID_JAR" -0 arsc \
  --min-sdk-version 26 --target-sdk-version 34 --version-code "${BUILD:-1}" --version-name 1.0

# 2. Translate our Java code to Java bytecode, and that to the format that phones understand (dex)
javac -nowarn -Xlint:-options -source 8 -target 8 -bootclasspath "$ANDROID_JAR" -d "$WORK/classes" \
  $(find "$SOURCE/java" "$WORK/generated" -name '*.java')
dalvik-exchange --dex --min-sdk-version=26 --output="$WORK/classes.dex" "$WORK/classes"
(cd "$WORK" && aapt add unsigned.apk classes.dex > /dev/null)

# 3. Arrange the files so that the phone can read them faster
zipalign -f -p 4 "$WORK/unsigned.apk" "$WORK/aligned.apk"

# 4. Sign it. Android only installs an update if it has the same signature as the app that is already there.
apksigner sign --ks "$KEYS/release.jks" --ks-pass "file:$KEYS/password.txt" --v4-signing-enabled false \
  --out "$OUT" "$WORK/aligned.apk"
