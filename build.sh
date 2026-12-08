#!/usr/bin/env bash
export JAVA_HOME="${JAVA_HOME:-/tmp/jdk}"; export PATH="$JAVA_HOME/bin:$PATH"
# Builds a signed release APK with the Android SDK build-tools only (no Gradle).
set -euxo pipefail
SDK="${ANDROID_SDK_ROOT:-${ANDROID_HOME:-/tmp/sdk}}"
if [ -d "$SDK/build-tools/34.0.0" ]; then BT="$SDK/build-tools/34.0.0/"; else BT="$(ls -d "$SDK"/build-tools/*/ 2>/dev/null | sort -V | tail -1)"; fi
if [ -d "$SDK/platforms/android-34" ]; then PLAT="$SDK/platforms/android-34"; else PLAT="$(ls -d "$SDK"/platforms/android-*/ | sort -V | tail -1)"; fi
JAR="$PLAT/android.jar"
VERSION_CODE="${APP_VERSION_CODE:-1}"
VERSION_NAME="${APP_VERSION_NAME:-1.0.0}"
OUT="${OUT_DIR:-/tmp/build}"
echo "build-tools: $BT"; echo "platform: $PLAT"; echo "version: $VERSION_NAME ($VERSION_CODE)"
rm -rf "$OUT"; mkdir -p "$OUT"/{gen,classes,dex}
"${BT}aapt2" compile --dir res -o "$OUT/res.zip"
"${BT}aapt2" link -o "$OUT/base.apk" -I "$JAR" --manifest AndroidManifest.xml -A assets \
  -R "$OUT/res.zip" --java "$OUT/gen" --min-sdk-version 26 --target-sdk-version 34 \
  --version-code "$VERSION_CODE" --version-name "$VERSION_NAME" --auto-add-overlay
find src "$OUT/gen" -name '*.java' > "$OUT/sources.txt"
javac -encoding UTF-8 -source 11 -target 11 -nowarn -classpath "$JAR" -d "$OUT/classes" @"$OUT/sources.txt" 2>&1 | grep -v 'bootstrap class path' || true
find "$OUT/classes" -name '*.class' > "$OUT/classes.txt"
"${BT}d8" --release --lib "$JAR" --min-api 26 --output "$OUT/dex" @"$OUT/classes.txt"
cp "$OUT/base.apk" "$OUT/work.apk"
(cd "$OUT/dex" && zip -q -X "$OUT/work.apk" classes.dex)
"${BT}zipalign" -p -f 4 "$OUT/work.apk" "$OUT/aligned.apk"
if [ -n "${KEYSTORE_PATH:-}" ]; then
  "${BT}apksigner" sign --ks "$KEYSTORE_PATH" --ks-key-alias "${KEY_ALIAS:-abdocash}" \
    --ks-pass "pass:${KEYSTORE_PASSWORD}" --key-pass "pass:${KEY_PASSWORD:-$KEYSTORE_PASSWORD}" \
    --out "$OUT/abdo-cash.apk" "$OUT/aligned.apk"
  "${BT}apksigner" verify --print-certs "$OUT/abdo-cash.apk" | grep -E 'Signer #1 certificate (DN|SHA-256)'
else
  echo "no KEYSTORE_PATH set; leaving unsigned"; cp "$OUT/aligned.apk" "$OUT/abdo-cash-unsigned.apk"
fi
ls -la "$OUT"/*.apk
