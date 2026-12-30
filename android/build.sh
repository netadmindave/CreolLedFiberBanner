#!/bin/bash
# Builds the APK without Gradle. Needs aapt, dalvik-exchange, zipalign, apksigner (all in Ubuntu's apt) and a JDK.
# Usage: ANDROID_JAR=.../android-34/android.jar SIGNING_DIR=../signing BUILD=12 ./build.sh out.apk
set -euo pipefail
OUT=$(realpath -m "${1:?output file}")
cd "$(dirname "$0")"
M=app/src/main; B=../build/android
KEYS=$(realpath "${SIGNING_DIR:-../signing}")
mkdir -p "$B"; find "$B" -mindepth 1 -delete; mkdir -p "$B/gen" "$B/cls" "$(dirname "$OUT")"
aapt package -f -m -J $B/gen -M $M/AndroidManifest.xml -S $M/res -A $M/assets -I "$ANDROID_JAR" -0 arsc \
  --min-sdk-version 26 --target-sdk-version 34 --version-code "${BUILD:-1}" --version-name 1.0 -F $B/u.apk
javac -nowarn -Xlint:-options -source 8 -target 8 -bootclasspath "$ANDROID_JAR" -d $B/cls $(find $M/java $B/gen -name '*.java')
dalvik-exchange --dex --min-sdk-version=26 --output=$B/classes.dex $B/cls
(cd $B && aapt add u.apk classes.dex >/dev/null)
zipalign -f -p 4 $B/u.apk $B/a.apk
apksigner sign --ks "$KEYS/release.jks" --ks-pass "file:$KEYS/password.txt" --v4-signing-enabled false --out "$OUT" $B/a.apk
