#!/usr/bin/env bash
# (Re)lance le faux eCampus pour l'émulateur, depuis le dossier de travail (bash tools/sync-work.sh avant) :
# arrête le processus qui tient le port (trouvé par le port, pas par son nom), démarre la version à jour, puis vérifie
# qu'elle répond et que c'est bien le nouveau processus qui tient le port. Journal : ~/build/ecampus-mobile/mock.log.
set -euo pipefail
PORT=${MOCK_PORT:-8788}
W="$HOME/build/ecampus-mobile/work"
source "$W/tools/env.sh"
holder() { ss -ltnpH "sport = :$PORT" 2>/dev/null | grep -oE 'pid=[0-9]+' | cut -d= -f2 | sort -u; }
for pid in $(holder); do kill "$pid"; done
for _ in $(seq 1 20); do ss -ltnH "sport = :$PORT" | grep -q . || break; sleep 0.5; done
if ss -ltnH "sport = :$PORT" | grep -q .; then echo "port $PORT toujours occupé" >&2; exit 1; fi
cd "$W"
MOCK_HOST=127.0.0.1 MOCK_PORT=$PORT MOCK_BASE=${MOCK_BASE:-http://10.0.2.2:$PORT} nohup node mock/mock-moodle.mjs > "$HOME/build/ecampus-mobile/mock.log" 2>&1 &
new=$!
for _ in $(seq 1 20); do curl -sf "http://127.0.0.1:$PORT/__stats" >/dev/null && break; sleep 0.5; done
stats=$(curl -sf "http://127.0.0.1:$PORT/__stats") || { echo "faux eCampus muet" >&2; cat "$HOME/build/ecampus-mobile/mock.log" >&2; exit 1; }
[ "$(holder)" = "$new" ] || { echo "le port $PORT n'est pas tenu par le nouveau faux eCampus ($new)" >&2; exit 1; }
echo "faux eCampus neuf sur le port $PORT (processus $new)"
