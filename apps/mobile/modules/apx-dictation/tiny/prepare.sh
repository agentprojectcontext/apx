#!/bin/sh
# Build outside the checkout. Only the explicitly selected lab variant includes these outputs.
set -eu
here=$(cd "$(dirname "$0")" && pwd)
cd "${APX_TINY_DIR:?set an absolute scratch folder}"
rev=c2e03f26442ab2e4b9e14c3919a85eede2f86d84
if [ ! -d src ]; then
  git init -q src
  git -C src fetch -q --depth=1 --filter=blob:none https://github.com/dkaraush/tinyasr.git "$rev"
fi
pack=en-es-it-pt.tzf.gz
vad=silero_vad.onnx.gz
git -C src checkout "$rev" -- Cargo.toml src include LICENSE "models/$pack" "models/$vad"
mkdir -p assets/tiny
cp "src/models/$pack" "src/models/$vad" assets/tiny/
cp src/LICENSE assets/tiny/LICENSE-Apache.txt
curl -fsSL https://raw.githubusercontent.com/snakers4/silero-vad/446da2ad95fc90d67a3b12e12ea3f5410b9b3ec4/LICENSE -o assets/tiny/LICENSE-Silero.txt
(cd assets/tiny && printf '%s\n' \
  "7f2dcfcf16abd076769291aff538afa48ae08697c1ec69b90c7b9896f28b2e20  $pack" \
  "4f4fd094f7d05a852d037c5c190c91fd2c0b87047f4f788da63ad7322e7fbc13  $vad" \
  '2e63e9a38b6e8fc0c7bc37ce174caca1862870856c6daf5697cfb785e925520b  LICENSE-Silero.txt' | shasum -a 256 -c -)
if [ "${1:-}" = web ]; then
  git -C src checkout "$rev" -- web/tinyasr.wasm
  echo 'feaf674f85b66ff80243397f3c10f103d5eef92ffae277490601ea45af2eb0e7  src/web/tinyasr.wasm' | shasum -a 256 -c -
  out="$here/../../../../web/node_modules/.cache/apx-tiny/c2e03f26"
  mkdir -p "$out"
  cp assets/tiny/LICENSE* "$out/"
  gzip -dc "assets/tiny/$pack" > "$out/model.bin"
  gzip -dc "assets/tiny/$vad" > "$out/vad.bin"
  cp src/web/tinyasr.wasm "$out/decoder.wasm"
  exit
fi
if [ "${1:-}" = host ]; then
  (cd src && cargo build --offline --release --lib --features c-api)
  gzip -dc "assets/tiny/$pack" > model
  gzip -dc "assets/tiny/$vad" > vad
  cc -O2 -Isrc/include "$here/recognize.c" src/target/release/libtinyasr.a -lm -lpthread -ldl -o recognize
  exit
fi
(cd src && cargo build --offline --release --lib --features c-api --target aarch64-linux-android)
mkdir -p jni/arm64-v8a
"${ANDROID_NDK_HOME:?}/toolchains/llvm/prebuilt/$(uname -s | tr '[:upper:]' '[:lower:]')-x86_64/bin/aarch64-linux-android24-clang" \
  -O2 -shared -fPIC -Wall -Werror -Isrc/include "$here/bridge.c" src/target/aarch64-linux-android/release/libtinyasr.a \
  -Wl,--exclude-libs,ALL,-z,max-page-size=16384,--no-undefined -ldl -lm -llog -o jni/arm64-v8a/libapxtiny.so
