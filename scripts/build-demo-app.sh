#!/bin/bash
# Builds demo-app/demo.apk with the SDK tools directly, so Gradle is not needed.
set -euo pipefail
cd "$(dirname "$0")/.."
source scripts/android-env.sh
OUT="$(mktemp -d)"; trap 'rm -rf "$OUT"' EXIT
"$TOOLS/aapt2" compile --dir demo-app/res -o "$OUT/res.zip"
"$TOOLS/aapt2" link -I "$ANDROID_JAR" --manifest demo-app/AndroidManifest.xml -A demo-app/assets --java "$OUT/gen" -o "$OUT/base.apk" "$OUT/res.zip"
javac --release 17 -Xlint:-options -cp "$ANDROID_JAR" -d "$OUT/classes" $(find demo-app/src "$OUT/gen" -name '*.java')
"$TOOLS/d8" --min-api 29 --lib "$ANDROID_JAR" --output "$OUT" $(find "$OUT/classes" -name '*.class')
(cd "$OUT" && zip -q base.apk classes.dex)
"$TOOLS/zipalign" -f 4 "$OUT/base.apk" "$OUT/aligned.apk"
# A local debug key, kept so rebuilt APKs install over older ones. Only ever used on emulators.
KEY=.cache/debug.jks; mkdir -p .cache
[ -f "$KEY" ] || keytool -genkeypair -keystore "$KEY" -storepass android -alias debug -dname CN=debug -keyalg RSA -validity 10000 2>/dev/null >&2
"$TOOLS/apksigner" sign --ks "$KEY" --ks-pass pass:android --out demo-app/demo.apk "$OUT/aligned.apk" 2>/dev/null
rm -f demo-app/demo.apk.idsig
echo "demo-app/demo.apk $(wc -c < demo-app/demo.apk) bytes"
