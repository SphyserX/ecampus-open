#!/usr/bin/env bash
# Relie le port local 9222 à la WebView de l'APK de test en cours d'exécution (ADB_SERIAL pour choisir l'appareil).
set -euo pipefail
source "$(dirname "$0")/env.sh"
S=${ADB_SERIAL:-127.0.0.1:5556}
pid=$(adb -s "$S" shell pidof io.github.sphyserx.ecampus.test | tr -d '\r')
[ -n "$pid" ] || { echo "appli de test non lancée" >&2; exit 1; }
adb -s "$S" forward tcp:${CDP_PORT:-9222} localabstract:webview_devtools_remote_$pid >/dev/null
echo "WebView du processus $pid sur 127.0.0.1:${CDP_PORT:-9222}"
