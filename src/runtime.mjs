// Contexte partagé par le cœur : configuration, base SQL synchrone et hooks propres à la plateforme.
// Chaque entrée (Node, Worker) appelle initRuntime() avant de servir quoi que ce soit.
export const rt = {
  env: {},
  db: null,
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

export function initRuntime(opts) {
  Object.assign(rt, { vapid: null, platform: 'node' }, opts);
  return rt;
}
