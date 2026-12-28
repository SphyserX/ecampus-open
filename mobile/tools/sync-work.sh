#!/usr/bin/env bash
# Copie les sources (dossier synchronisé, sans liens symboliques possibles) vers le dossier de travail local
# ~/build/ecampus/work (ou ECAMPUS_WORK), où vivent node_modules, dist et les builds Gradle. Sens unique : le dépôt fait foi,
# rien ne s'écrit dans le dossier de travail qui ne soit généré. Les dossiers générés là-bas sont protégés de --delete.
set -euo pipefail
SRC="$(cd "$(dirname "$0")/../.." && pwd)"; W="${ECAMPUS_WORK:-$HOME/build/ecampus/work}"; mkdir -p "$W"
# Garde-fou : un fichier source présent seulement dans le dossier de travail serait effacé. On s'arrête et on le liste.
orphans=$(cd "$W" && find . -type f \( -name '*.java' -o -name '*.kt' -o -name '*.xml' -o -name '*.gradle' -o -name '*.mjs' -o -name '*.svelte' -o -name '*.js' \) \
  -not -path '*/node_modules/*' -not -path '*/dist/*' -not -path '*/build/*' -not -path './mobile/android/.gradle/*' \
  -not -path './mobile/android/capacitor-cordova-android-plugins/*' -not -path './mobile/android/app/src/main/assets/*' \
  -not -path './mobile/android/app/src/main/res/xml/config.xml' \
  | while read -r f; do
      [ -e "$SRC/$f" ] && continue
      # Fichier connu de Git (suivi puis supprimé dans le dépôt) : suppression voulue, pas une source orpheline.
      [ -n "$(git -C "$SRC" log -1 --format=%h -- "${f#./}" 2>/dev/null)" ] && continue
      echo "$f"
    done)
if [ -n "$orphans" ]; then echo "Fichiers présents seulement dans $W (non copiés, rien n'est effacé) :" >&2; echo "$orphans" >&2; exit 1; fi
rsync -a --delete \
  --filter='P node_modules/' --filter='P dist/' --filter='P mobile/android/app/build/' --filter='P mobile/android/build/' \
  --filter='P mobile/android/.gradle/' --filter='P mobile/android/capacitor-cordova-android-plugins/' --filter='P mobile/android/app/src/main/assets/' \
  --filter='P mobile/android/local.properties' --filter='P mobile/android/app/src/main/res/xml/config.xml' \
  --exclude node_modules --exclude dist --exclude .git --exclude 'mobile/android/app/build' --exclude 'mobile/android/build' \
  --exclude 'mobile/android/.gradle' --exclude 'mobile/android/capacitor-cordova-android-plugins' --exclude 'mobile/android/app/src/main/assets' \
  --exclude 'mobile/android/local.properties' --exclude 'mobile/android/app/src/main/res/xml/config.xml' --exclude TRACES.md --exclude HANDOFF.md "$SRC/" "$W/"
printf '%s\n' "$W"
