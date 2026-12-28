#!/usr/bin/env bash
# Publie une version de l'appli Android : construit l'APK réel, écrit update.json (lu par l'appli pour se mettre à jour) et
# dépose les deux dans la release « android » du dépôt. Cette release garde toujours la même étiquette (adresse fixée dans les
# applis installées) et n'est jamais « latest » : cette place est à la version web, dont les installations suivent les vX.Y.Z.
#   bash tools/release.sh
# Les notes viennent de nouveautes.json (version de package.json), aussi affichées dans l'appli après la mise à jour.
set -euo pipefail
trap 'echo "release.sh : échec à la ligne $LINENO" >&2' ERR
DIR="$(cd "$(dirname "$0")" && pwd)"
source "$DIR/env.sh"
notes=$(cd "$DIR/.." && node -p 'const v = require("./package.json").version, n = require("./nouveautes.json")[v]; if (!n?.length) { console.error(`nouveautes.json : rien pour ${v}`); process.exit(1); } n.map((x) => `- ${x}`).join("\n")')
apk=$(bash "$DIR/build-apk.sh" reel)
# Sorties lues en entier : un « | head » ou « | grep -q » ferme le tube, l'outil reçoit SIGPIPE et pipefail arrête le script.
badging=$("$ANDROID_HOME/build-tools/37.0.0/aapt2" dump badging "$apk")
badging=${badging%%$'\n'*}
code=$(sed -nE "s/.*versionCode='([0-9]+)'.*/\1/p" <<<"$badging")
name=$(sed -nE "s/.*versionName='([^']+)'.*/\1/p" <<<"$badging")
[ -n "$code" ] && [ -n "$name" ] || { echo "Version illisible dans l'APK" >&2; exit 1; }
certs=$("$ANDROID_HOME/build-tools/37.0.0/apksigner" verify --print-certs "$apk") || { echo "Signature de l'APK invalide" >&2; exit 1; }
[[ $certs == *"SHA-256 digest"* ]] || { echo "APK non signé" >&2; exit 1; }

out=$HOME/build/ecampus-mobile/release/v$name
mkdir -p "$out"
cp "$apk" "$out/ecampus-$name.apk"
node -e '
const [file, code, name, apkName, notes] = process.argv.slice(1);
const { createHash } = require("node:crypto"); const fs = require("node:fs");
const data = fs.readFileSync(file);
fs.writeFileSync(process.argv[6], JSON.stringify({ versionCode: Number(code), versionName: name, apk: apkName,
  sha256: createHash("sha256").update(data).digest("hex"), size: data.length, notes }, null, 2) + "\n");
' "$out/ecampus-$name.apk" "$code" "$name" "ecampus-$name.apk" "$notes" "$out/update.json"
cat "$out/update.json"
REPO=SphyserX/ecampus-open TAG=android
page="Appli Android d'eCampus, version $name. Télécharge le fichier .apk sur ton téléphone, puis ouvre-le. Android 8 ou plus récent.

$notes"
if ! gh release view "$TAG" --repo "$REPO" >/dev/null 2>&1; then
  gh release create "$TAG" --repo "$REPO" --target main --title "Appli Android $name" --notes "$page" --latest=false
fi
# L'APK d'abord, update.json ensuite : une appli qui cherche une mise à jour pendant l'envoi trouve toujours un APK complet.
gh release upload "$TAG" "$out/ecampus-$name.apk" --repo "$REPO" --clobber
gh release upload "$TAG" "$out/update.json" --repo "$REPO" --clobber
gh release edit "$TAG" --repo "$REPO" --title "Appli Android $name" --notes "$page" --latest=false
# Un seul APK proposé au téléchargement : le plus récent.
gh release view "$TAG" --repo "$REPO" --json assets --jq '.assets[].name' | while read -r f; do
  case "$f" in "ecampus-$name.apk" | update.json) ;; *.apk) gh release delete-asset "$TAG" "$f" --repo "$REPO" --yes ;; esac
done
echo "https://github.com/$REPO/releases/tag/$TAG"
