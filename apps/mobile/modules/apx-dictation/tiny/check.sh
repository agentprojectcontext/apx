#!/bin/sh
# Validate the actual AssetManager paths and bytes, not the input directory.
set -eu
apk=${1:?pass the built APK}
for name in en-es-it-pt.tzf silero_vad.onnx; do
  source=$(gzip -dc "${APX_TINY_DIR:?}/assets/tiny/$name.gz" | shasum -a 256)
  packed=$(unzip -p "$apk" "assets/tiny/$name" | shasum -a 256)
  test "$source" = "$packed"
  echo "$name: $packed"
done
unzip -tq "$apk" lib/arm64-v8a/libapxtiny.so assets/tiny/LICENSE-Apache.txt assets/tiny/LICENSE-Silero.txt
