#!/bin/sh
# Validate the actual AssetManager paths and bytes, not the input directory.
set -eu
apk=${1:?pass the built APK}
# An interrupted incremental DEX merge can lose the launcher even with a valid APK signature.
dexdump="${ANDROID_HOME:?}/build-tools/36.0.0/dexdump"
app=mobile/tiny
if [ "${APX_TINY_IN_PLACE:-}" = 1 ]; then app=mobile; fi
classes=$("$dexdump" "$apk" | grep 'Class descriptor' | grep -E "Ldev/apx/($app/Main|dictation/Tiny)")
for class in "$app/MainActivity" "$app/MainApplication" dictation/Tiny; do
  echo "$classes" | grep -F "Ldev/apx/$class;" || { echo "Missing $class" >&2; exit 1; }
done
for name in en-es-it-pt.tzf silero_vad.onnx; do
  source=$(gzip -dc "${APX_TINY_DIR:?}/assets/tiny/$name.gz" | shasum -a 256)
  packed=$(unzip -p "$apk" "assets/tiny/$name" | shasum -a 256)
  test "$source" = "$packed"
  echo "$name: $packed"
done
unzip -tq "$apk" lib/arm64-v8a/libapxtiny.so assets/tiny/LICENSE-Apache.txt assets/tiny/LICENSE-Silero.txt
