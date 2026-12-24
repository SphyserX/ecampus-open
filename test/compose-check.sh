#!/usr/bin/env bash
# Test de bout en bout de `docker compose` avec un faux eCampus (données inventées). Prérequis : Docker avec Compose, Node 24, curl, python3.
#   bash test/compose-check.sh
# Tout se passe dans une copie temporaire du projet : ton .env et tes volumes ne sont pas touchés. Nettoyage complet à la fin.
set -u
SRC="$(cd "$(dirname "$0")/.." && pwd)"
WORK="$(mktemp -d)"
tar -C "$SRC" -c --exclude=node_modules --exclude=.git --exclude=.wrangler --exclude=.env --exclude=tunnel.env --exclude=data --exclude=web/dist . | tar -x -C "$WORK"
cd "$WORK"
P="docker compose -p ecampuscheck"
PORT="${CHECK_PORT:-3998}"
N=0
ok() { N=$((N + 1)); echo "ok   $*"; }
fail() {
  echo "ÉCHEC : $*"
  echo "-- appels reçus par le faux eCampus : $(curl -s -m 5 http://127.0.0.1:8788/__stats)"
  echo "-- faux eCampus vivant : $(kill -0 "$MOCK_PID" 2>/dev/null && echo oui || echo NON) ; journal :"; tail -15 "$WORK/mock.log" 2>/dev/null
  echo "-- depuis le conteneur : $($P exec -T ecampus node -e 'const t=Date.now();fetch(process.env.ECAMPUS_URL+"/__stats").then(r=>r.text()).then(x=>console.log(x,Date.now()-t,"ms")).catch(e=>console.log("ERREUR",e.cause?.code||e.message))' </dev/null 2>&1 | head -2)"
  echo "-- journal du conteneur :"; $P logs --no-color 2>&1 | tail -30
  exit 1
}
cleanup() { $P --profile tunnel down -v --rmi local >/dev/null 2>&1; [ -n "${MOCK_PID:-}" ] && kill "$MOCK_PID" 2>/dev/null; cd /; rm -rf "$WORK"; }
trap cleanup EXIT
json() { python3 -c "import json,sys;d=json.load(sys.stdin);print($1)"; }
# Code de sortie 0 seulement quand la synchro est terminée (et non pas simplement lancée).
sync_done() { python3 -c "import json,sys;d=json.load(sys.stdin);sys.exit(0 if d['sync']['finished'] and not d['sync']['running'] else 1)" 2>/dev/null; }
api() { curl -s -m 20 -H "cookie: ${COOKIE:-}" "$@"; }

# A. Sans mot de passe, docker compose refuse de démarrer.
cp .env.example .env
if $P up -d >"$WORK/refus.txt" 2>&1; then fail "docker compose a démarré sans APP_PASSWORD"; fi
grep -q "APP_PASSWORD" "$WORK/refus.txt" || fail "le refus ne parle pas d'APP_PASSWORD : $(head -2 "$WORK/refus.txt")"
[ -z "$($P ps -q 2>/dev/null)" ] || fail "des conteneurs existent malgré le refus"
ok "sans APP_PASSWORD : refus clair, aucun conteneur"

# B. .env réaliste : faux eCampus joignable depuis le conteneur par la passerelle du réseau Docker.
GW="$(docker network inspect bridge -f '{{(index .IPAM.Config 0).Gateway}}' 2>/dev/null)"
[ -n "$GW" ] || GW="172.17.0.1"
MOCK_HOST=0.0.0.0 MOCK_PORT=8788 MOCK_COURSES=5 node scripts/mock-moodle.mjs >"$WORK/mock.log" 2>&1 &
MOCK_PID=$!
cat > .env <<ENV
ECAMPUS_URL=http://$GW:8788
APP_PASSWORD=mdp-compose-check
SCODOC_URL=http://$GW:8788/scodoc
UVSQ_USER=etudiant
MAX_UPLOAD_MB=7
SYNC_TRACE=1
PUBLIC_URL=https://ecampus.exemple.test
ENV
printf 'TUNNEL_TOKEN=jeton-du-tunnel-de-test\n' > tunnel.env
# Publication du port : toutes les adresses par défaut, BIND_ADDR pour la restreindre.
published() { BIND_ADDR="$1" $P config --format json </dev/null | json "[(p.get('host_ip', ''), str(p['published'])) for p in d['services']['ecampus']['ports']]"; }
[ "$(published '')" = "[('', '3000')]" ] || fail "sans BIND_ADDR, le port n'est pas publié partout : $(published '')"
[ "$(published 127.0.0.1)" = "[('127.0.0.1', '3000')]" ] || fail "BIND_ADDR ignoré : $(published 127.0.0.1)"
ok "port publié partout par défaut, restreint par BIND_ADDR"
cat > docker-compose.override.yml <<YML
services:
  ecampus:
    ports: !override
      - "127.0.0.1:$PORT:3000"
YML
$P up -d --build </dev/null >"$WORK/up.log" 2>&1 || { tail -15 "$WORK/up.log"; fail "docker compose up a échoué"; }
for i in $(seq 1 40); do curl -fs "http://127.0.0.1:$PORT/api/health" >/dev/null && break; sleep 1; done
[ "$(curl -s "http://127.0.0.1:$PORT/api/health")" = '{"ok":true}' ] || fail "l'appli ne répond pas"
ok "démarrage avec un .env : l'appli répond"

# C. Le conteneur reçoit bien les réglages du .env (et pas le jeton du tunnel).
env_of() { $P exec -T ecampus printenv "$1" </dev/null 2>/dev/null; }
[ "$(env_of MAX_UPLOAD_MB)" = "7" ] || fail "MAX_UPLOAD_MB du .env n'arrive pas au conteneur"
[ "$(env_of UVSQ_USER)" = "etudiant" ] || fail "UVSQ_USER du .env n'arrive pas au conteneur"
[ "$(env_of PUBLIC_URL)" = "https://ecampus.exemple.test" ] || fail "PUBLIC_URL du .env n'arrive pas au conteneur"
[ "$(env_of APP_PASSWORD)" = "mdp-compose-check" ] || fail "APP_PASSWORD n'arrive pas au conteneur"
[ -z "$(env_of TUNNEL_TOKEN)" ] || fail "le jeton du tunnel est arrivé dans le conteneur de l'appli"
[ "$($P exec -T ecampus id -un </dev/null)" = "node" ] || fail "l'appli ne tourne pas en utilisateur node"
ok "le .env arrive au conteneur ; le jeton du tunnel reste dehors ; utilisateur node"
STATUS="$($P exec -T ecampus cat /proc/1/status </dev/null)"
echo "$STATUS" | grep -qE '^CapBnd:[[:space:]]+0+$' || fail "des capacités Linux restent disponibles"
echo "$STATUS" | grep -qE '^NoNewPrivs:[[:space:]]+1$' || fail "no-new-privileges absent"
ok "aucune capacité Linux, pas d'élévation de privilèges"
$P --profile tunnel config --services </dev/null | grep -q cloudflared || fail "le profil tunnel ne déclare pas cloudflared"
ok "profil tunnel valide"

# D. Accès : API fermée sans session, connexion, connexion automatique, synchro.
[ "$(curl -s -o /dev/null -w '%{http_code}' "http://127.0.0.1:$PORT/api/overview")" = "401" ] || fail "API ouverte sans session"
[ "$(curl -s "http://127.0.0.1:$PORT/" | grep -c 'id="app"')" = "1" ] || fail "page d'accueil absente"
COOKIE="$(curl -s -i -X POST -H 'content-type: application/json' -d '{"password":"mdp-compose-check"}' "http://127.0.0.1:$PORT/api/auth/login" | grep -i '^set-cookie' | sed -E 's/set-cookie: ([^;]*);.*/\1/I' | tr -d '\r' | paste -sd ';' | sed 's/;/; /g')"
[ -n "$COOKIE" ] || fail "connexion à l'appli impossible"
ok "API fermée sans session, page servie, connexion avec le mot de passe"
BAD="$(api -X POST -H 'content-type: application/json' -d '{"username":"etudiant","password":"faux"}' "http://127.0.0.1:$PORT/api/token/login")"
echo "$BAD" | grep -q "refusé" || fail "mauvais mot de passe non refusé : $BAD"
GOOD="$(api -X POST -H 'content-type: application/json' -d '{"username":"etudiant","password":"mot-de-passe-fictif","keep":true}' "http://127.0.0.1:$PORT/api/token/login")"
echo "$GOOD" | grep -q '"ok":true' || fail "connexion automatique échouée : $GOOD"
for i in $(seq 1 60); do
  OV="$(api "http://127.0.0.1:$PORT/api/overview")"
  echo "$OV" | sync_done && break; sleep 2
done
echo "$OV" | json "print('cours', len(d['courses']), '| devoirs', len(d['assignments']), '| erreur', d['sync']['error'])" | grep -q "cours 5 .*erreur None" || fail "synchro incomplète : $(echo "$OV" | json "(len(d['courses']), d['sync'])")"
echo "$OV" | json "d['setup']['renew']['on'] and d['setup']['renew']['stored']" | grep -q True || fail "renouvellement automatique non enregistré"
ok "connexion automatique (refus puis succès), synchro de 5 cours, renouvellement activé"

# E. Réglages enregistrés, puis redémarrage et arrêt/relance : le volume garde tout.
api -X PUT -H 'content-type: application/json' -d '{"assign":["1d"],"exam":["3d","1h"],"ann":false}' "http://127.0.0.1:$PORT/api/notif-prefs" >/dev/null
$P restart </dev/null >/dev/null 2>&1
for i in $(seq 1 40); do curl -fs "http://127.0.0.1:$PORT/api/health" >/dev/null && break; sleep 1; done
$P down </dev/null >/dev/null 2>&1
$P up -d </dev/null >/dev/null 2>&1
for i in $(seq 1 40); do curl -fs "http://127.0.0.1:$PORT/api/health" >/dev/null && break; sleep 1; done
COOKIE="$(curl -s -i -X POST -H 'content-type: application/json' -d '{"password":"mdp-compose-check"}' "http://127.0.0.1:$PORT/api/auth/login" | grep -i '^set-cookie' | sed -E 's/set-cookie: ([^;]*);.*/\1/I' | tr -d '\r' | paste -sd ';' | sed 's/;/; /g')"
api "http://127.0.0.1:$PORT/api/notif-prefs" | json "d['assign'] == ['1d'] and d['exam'] == ['3d','1h'] and d['ann'] is False" | grep -q True || fail "réglages perdus après arrêt/relance"
api "http://127.0.0.1:$PORT/api/overview" | json "len(d['courses']) == 5 and d['setup']['tokenSet'] and d['setup']['renew']['on']" | grep -q True || fail "données ou token perdus après arrêt/relance"
ok "réglages, token et données conservés après redémarrage et arrêt/relance"
echo "TOUT EST BON ($N contrôles)"
