#!/usr/bin/env bash
# Analyse du Kotlin (detekt, règles par défaut, réglages propres au projet dans tools/detekt.yml, chacun avec sa raison).
# Aucune ligne de base : tout problème signalé fait échouer (code de sortie non nul).
set -euo pipefail
DIR="$(cd "$(dirname "$0")/.." && pwd)"
source "$DIR/tools/env.sh"
JAR="$HOME/build/android-toolchain/detekt-1.23.8/detekt-cli-1.23.8-all.jar"
[ -f "$JAR" ] || { echo "detekt absent : bash tools/setup-toolchain.sh" >&2; exit 1; }
cfg=(); [ -f "$DIR/tools/detekt.yml" ] && cfg=(--config "$DIR/tools/detekt.yml")
exec java -jar "$JAR" --input "$DIR/android/app/src/main/java" --build-upon-default-config "${cfg[@]}"
