#!/usr/bin/env bash
# Publie une version de l'appli Android : construit l'APK réel, écrit update.json (lu par l'appli pour se mettre à jour) et
# dépose les deux dans une release fixe du dépôt : « android » pour une stable X.Y.Z (depuis main), « android-dev » pour une version
# de développement X.Y.Z-dev.N (depuis dev), que seul le canal dev regarde. Ces étiquettes ne changent jamais (adresses fixées dans
# les applis installées) et ne sont jamais « latest » : cette place est à la version web, dont les installations suivent les vX.Y.Z.
#   bash tools/release.sh           publie
#   bash tools/release.sh --essai   construit et vérifie tout, montre ce qui serait publié, n'écrit rien sur GitHub
# Les notes viennent de nouveautes.json (version de package.json, ou version que prépare une version dev), aussi affichées dans
# l'appli après la mise à jour.
set -euo pipefail
trap 'echo "release.sh : échec à la ligne $LINENO" >&2' ERR
DIR="$(cd "$(dirname "$0")" && pwd)"
source "$DIR/env.sh"
essai=; [ "${1:-}" = --essai ] && { essai=1; shift; }
[ $# = 0 ] || { echo "Option inconnue : $1" >&2; exit 1; }
cd "$DIR/.."
refuse() { if [ -n "$essai" ]; then echo "Empêcherait la publication : $1" >&2; else echo "Arrêt : $1" >&2; exit 1; fi; }
# Contrôlé avant de construire : numéro de version valide, publié depuis sa branche, elle-même identique à GitHub.
version=$(node -p 'require("./package.json").version')
case "$version" in *-dev.*) branch=dev ;; *) branch=main ;; esac
here=$(git rev-parse --abbrev-ref HEAD)
plan() { node --input-type=module -e '
import { releasePlan } from "../scripts/release-lib.mjs";
const [version, branch] = process.argv.slice(1);
try { const p = releasePlan({ target: "android", version, branch }); console.log(`${p.tag} ${p.channel}`); } catch (e) { console.log(`refus ${e.message}`); }' "$version" "$1"; }
read -r TAG channel <<<"$(plan "$here")"
if [ "$TAG" = refus ]; then refuse "$channel"; read -r TAG channel <<<"$(plan "$branch")"; fi
[ "$TAG" != refus ] || { echo "Arrêt : $channel" >&2; exit 1; }
[ -z "$(git status --porcelain --untracked-files=all)" ] || refuse "des fichiers sont modifiés ou non suivis"
if git fetch -q origin "$branch"; then [ "$(git rev-parse HEAD)" = "$(git rev-parse FETCH_HEAD)" ] || refuse "$branch n'est pas identique à origin/$branch"
else refuse "la branche $branch n'existe pas sur origin"; fi
notes=$(node --input-type=module -e '
import { readFileSync } from "node:fs";
import { newsFor } from "./app/src/lib/news.js";
const v = process.argv[1], n = newsFor(JSON.parse(readFileSync("nouveautes.json", "utf8")), v);
if (!n?.length) { console.error(`nouveautes.json : rien pour ${v}`); process.exit(1); }
console.log(n.map((x) => `- ${x}`).join("\n"));' "$version")
apk=$(bash "$DIR/build-apk.sh" reel)
# Sorties lues en entier : un « | head » ou « | grep -q » ferme le tube, l'outil reçoit SIGPIPE et pipefail arrête le script.
badging=$("$ANDROID_HOME/build-tools/37.0.0/aapt2" dump badging "$apk")
badging=${badging%%$'\n'*}
code=$(sed -nE "s/.*versionCode='([0-9]+)'.*/\1/p" <<<"$badging")
name=$(sed -nE "s/.*versionName='([^']+)'.*/\1/p" <<<"$badging")
[ -n "$code" ] && [ -n "$name" ] || { echo "Version illisible dans l'APK" >&2; exit 1; }
[ "$name" = "$version" ] || { echo "L'APK porte la version $name, package.json la $version" >&2; exit 1; }
# Un versionCode trop haut bloquerait toutes les mises à jour suivantes des téléphones qui l'installent.
expected=$(node --input-type=module -e 'import { versionCode } from "../core/version.mjs"; console.log(versionCode(process.argv[1]));' "$version")
[ "$code" = "$expected" ] || { echo "L'APK porte le versionCode $code au lieu de $expected (ECAMPUS_VERSION_CODE défini ?)" >&2; exit 1; }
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
REPO=SphyserX/ecampus-open
title="Campuni Android $name"; intro="Campuni, l'appli Android pour eCampus, version $name."; kind=--prerelease=false
if [ "$channel" = dev ]; then
  title="Campuni Android $name (dev)"; kind=--prerelease
  intro="Version de développement de Campuni pour Android : $name. Nouveautés en avance, bugs possibles. Pour la recevoir depuis l'appli : Réglages, Canal de mise à jour, Dev. Le retour à une version stable se fait à la prochaine version stable."
fi
# Toute écriture sur GitHub passe par ici.
publish() { if [ -n "$essai" ]; then printf 'Serait lancé : gh'; printf ' %q' "$@"; echo; else gh "$@"; fi; }
page="$intro Télécharge le fichier .apk sur ton téléphone, puis ouvre-le. Android 8 ou plus récent.

$notes"
if ! gh release view "$TAG" --repo "$REPO" >/dev/null 2>&1; then
  publish release create "$TAG" --repo "$REPO" --target "$branch" --title "$title" --notes "$page" "$kind" --latest=false
fi
# L'APK d'abord, update.json ensuite : une appli qui cherche une mise à jour pendant l'envoi trouve toujours un APK complet.
publish release upload "$TAG" "$out/ecampus-$name.apk" --repo "$REPO" --clobber
publish release upload "$TAG" "$out/update.json" --repo "$REPO" --clobber
publish release edit "$TAG" --repo "$REPO" --title "$title" --notes "$page" "$kind" --latest=false
# Un seul APK proposé au téléchargement : le plus récent.
{ gh release view "$TAG" --repo "$REPO" --json assets --jq '.assets[].name' || [ -n "$essai" ]; } | while read -r f; do
  case "$f" in "ecampus-$name.apk" | update.json) ;; *.apk) publish release delete-asset "$TAG" "$f" --repo "$REPO" --yes ;; esac
done
echo "https://github.com/$REPO/releases/tag/$TAG"
