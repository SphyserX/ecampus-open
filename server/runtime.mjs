// Contexte du serveur (Node, Worker, tests du web) : le contexte commun (core/runtime.mjs) et ce que le web y ajoute.
import { rt } from '../core/runtime.mjs';
import { createSyncDb } from '../core/db.mjs';

export { rt };

const DEFAULTS = {
  // Demande d'exécuter la synchro en arrière-plan (Node : tout de suite ; Worker : par alarme).
  kick: () => {},
  // fetch avec autorités de certification supplémentaires (Node seulement), pour l'emploi du temps et ScoDoc.
  fetchExtra: null,
  // Résolution d'un nom en adresses IP (Node seulement) : sert à refuser un lien iCal dont le nom pointe vers le réseau local.
  resolveHost: null,
  // Les Workers sont publics : le mot de passe est obligatoire.
  requireAuth: false,
  // « worker » sur Cloudflare (mise à jour en un clic possible), « node » sinon (Docker, Node).
  platform: 'node',
  // Nombre d'appels sortants faits depuis le démarrage (sert à découper la synchro).
  calls: 0,
  vapid: null,
  // Adresse du client (verrou de connexion par adresse) : (contexte Hono) -> chaîne ou null.
  clientIp: null,
};

// `sql` : base synchrone { prepare, exec, tx } (node/db.mjs, worker/sqldb.mjs). Le code du serveur s'en sert directement là où une
// lecture et l'écriture qui en dépend ne doivent pas être séparées (verrous, clés, réservation d'une notification).
export function initRuntime(opts) {
  Object.assign(rt, DEFAULTS, opts);
  if (opts.sql) rt.db = createSyncDb(opts.sql);
  return rt;
}
