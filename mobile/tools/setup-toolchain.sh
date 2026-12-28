#!/usr/bin/env bash
# Installe Node 24, Temurin JDK 21, detekt et les paquets SDK Android 37 dans ~/build/android-toolchain (sans sudo).
set -euo pipefail
T="$HOME/build/android-toolchain"; mkdir -p "$T"; cd "$T"
# Node 24 (dernière LTS 24.x), somme SHA-256 vérifiée.
NV=$(curl -fsS https://nodejs.org/dist/index.json | python3 -c 'import json,sys; print(next(r["version"] for r in json.load(sys.stdin) if r["version"].startswith("v24.")))')
if [ ! -x "$T/node-$NV-linux-x64/bin/node" ]; then
  curl -fsSLO "https://nodejs.org/dist/$NV/node-$NV-linux-x64.tar.xz"
  curl -fsS "https://nodejs.org/dist/$NV/SHASUMS256.txt" | grep " node-$NV-linux-x64.tar.xz\$" | sha256sum -c -
  tar xJf "node-$NV-linux-x64.tar.xz" && rm "node-$NV-linux-x64.tar.xz"
fi
ln -sfn "node-$NV-linux-x64" node24
# Temurin 21, somme SHA-256 vérifiée.
J=$(curl -fsS 'https://api.adoptium.net/v3/assets/latest/21/hotspot?architecture=x64&image_type=jdk&os=linux&vendor=eclipse')
URL=$(printf '%s' "$J" | python3 -c 'import json,sys; print(json.load(sys.stdin)[0]["binary"]["package"]["link"])')
SUM=$(printf '%s' "$J" | python3 -c 'import json,sys; print(json.load(sys.stdin)[0]["binary"]["package"]["checksum"])')
DIR=$(printf '%s' "$J" | python3 -c 'import json,sys; print(json.load(sys.stdin)[0]["release_name"])')
if [ ! -x "$T/$DIR/bin/java" ]; then
  curl -fsSL -o jdk21.tar.gz "$URL"; echo "$SUM  jdk21.tar.gz" | sha256sum -c -
  tar xzf jdk21.tar.gz && rm jdk21.tar.gz
fi
ln -sfn "$DIR" jdk21
export JAVA_HOME="$T/jdk21"
SDKM="$T/sdk/cmdline-tools/latest/bin/sdkmanager"
yes | "$SDKM" --sdk_root="$T/sdk" --licenses >/dev/null 2>&1 || true
BT=$("$SDKM" --sdk_root="$T/sdk" --list 2>/dev/null | grep -oE 'build-tools;37\.[0-9]+\.[0-9]+ ' | tr -d ' ' | sort -V | tail -1)
"$SDKM" --sdk_root="$T/sdk" "platforms;android-37.0" "$BT" "platform-tools" </dev/null | tail -3
# detekt (analyse du Kotlin), jar de Maven Central, somme SHA-256 vérifiée.
DK=1.23.8; DKJ="$T/detekt-$DK/detekt-cli-$DK-all.jar"
if [ ! -f "$DKJ" ]; then
  mkdir -p "$T/detekt-$DK"
  M="https://repo1.maven.org/maven2/io/gitlab/arturbosch/detekt/detekt-cli/$DK/detekt-cli-$DK-all.jar"
  curl -fsSL -o "$DKJ.part" "$M"
  echo "$(curl -fsS "$M.sha256" | cut -c1-64)  $DKJ.part" | sha256sum -c - && mv "$DKJ.part" "$DKJ"
fi
echo "DONE node=$("$T/node24/bin/node" -v) java=$("$T/jdk21/bin/java" -version 2>&1 | head -1) bt=$BT"
