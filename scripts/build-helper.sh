#!/bin/bash
# Compiles the on-device helper to assets/helper.jar (a dex in a jar, run with app_process).
set -euo pipefail
cd "$(dirname "$0")/.."
source scripts/android-env.sh
OUT="$(mktemp -d)"; trap 'rm -rf "$OUT"' EXIT
mkdir -p assets
javac --release 17 -Xlint:-options -cp "$ANDROID_JAR" -d "$OUT/classes" $(find android-helper/src -name '*.java')
"$TOOLS/d8" --release --min-api 29 --lib "$ANDROID_JAR" --output "$OUT/helper.jar" $(find "$OUT/classes" -name '*.class')
cp "$OUT/helper.jar" assets/helper.jar
echo "assets/helper.jar $(wc -c < assets/helper.jar) bytes"
