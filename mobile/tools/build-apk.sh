#!/usr/bin/env bash
# Construit un APK. bash tools/build-apk.sh test   -> APK de test (faux eCampus 10.0.2.2:8788, non minifié, WebView inspectable)
#                    bash tools/build-apk.sh moodle -> APK de test vers le Moodle de test local (10.0.2.2:8789, paquet .moodle)
#                    bash tools/build-apk.sh reel   -> APK réel (eCampus de Paris-Saclay), release minifiée
#                    bash tools/build-apk.sh reeltest -> vrai eCampus et vrai ScoDoc, mais APK de debug inspectable (paquet .reel)
# Les deux sont signés avec la même clé (~/.android-keys/ecampus-mobile). Rend le chemin de l'APK.
# ECAMPUS_VERSION_CODE=N : versionCode forcé (essai de mise à jour sur émulateur avec un APK « plus récent »).
set -euo pipefail
kind=${1:?test, moodle, reel ou reeltest}
start=$(date +%s)
DIR="$(cd "$(dirname "$0")" && pwd)"
source "$DIR/env.sh"
W=$(bash "$DIR/sync-work.sh")
cd "$W"
[ -d node_modules ] || npm ci --no-audit --no-fund >/dev/null
cd mobile
[ -d node_modules ] || npm ci --no-audit --no-fund >/dev/null
echo "sdk.dir=$ANDROID_HOME" > android/local.properties
if [ "$kind" = test ] || [ "$kind" = moodle ]; then
  site=http://10.0.2.2:8788; [ "$kind" = moodle ] && site=http://10.0.2.2:8789
  # APK de test : lien d'emploi du temps en http permis (flux iCal du faux eCampus ; le natif ne l'accepte qu'en test).
  VITE_ECAMPUS_URL=$site VITE_BROADCAST_URL=http://10.0.2.2:8788/__annonces VITE_ALLOW_HTTP_ICAL=1 npx vite build --logLevel error --minify false --sourcemap inline >/dev/null
  npx cap sync android >/dev/null
  (cd android && bash gradlew -q -PecampusTestSite=$site ${ECAMPUS_VERSION_CODE:+-PecampusVersionCode=$ECAMPUS_VERSION_CODE} assembleDebug 2>&1 | grep -vE "^w: |warning:|unchecked or unsafe|Recompile with" >&2 || true)
  out=android/app/build/outputs/apk/debug/app-debug.apk
elif [ "$kind" = reeltest ]; then
  VITE_ECAMPUS_URL=https://ecampus.paris-saclay.fr npx vite build --logLevel error --minify false --sourcemap inline >/dev/null
  npx cap sync android >/dev/null
  (cd android && bash gradlew -q -PecampusReel=1 assembleDebug 2>&1 | grep -vE "^w: |warning:|unchecked or unsafe|Recompile with" >&2 || true)
  out=android/app/build/outputs/apk/debug/app-debug.apk
else
  VITE_ECAMPUS_URL=https://ecampus.paris-saclay.fr npx vite build --logLevel error >/dev/null
  npx cap sync android >/dev/null
  (cd android && bash gradlew -q ${ECAMPUS_VERSION_CODE:+-PecampusVersionCode=$ECAMPUS_VERSION_CODE} assembleRelease 2>&1 | grep -vE "^w: |warning:|unchecked or unsafe|Recompile with" >&2 || true)
  out=android/app/build/outputs/apk/release/app-release.apk
fi
# L'APK doit dater de cette construction : un échec de Gradle laisserait sinon passer l'ancien.
[ -f "$out" ] && [ "$(stat -c %Y "$out")" -ge "$start" ] || { echo "APK absent ou pas reconstruit (échec de Gradle ?) : $out" >&2; exit 1; }
echo "$W/mobile/$out"
