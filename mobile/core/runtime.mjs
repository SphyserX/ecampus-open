// Contexte partagé par le cœur : configuration, base SQL asynchrone et accès réseau propres à la plateforme.
// L'entrée (appli Capacitor, tests Node) appelle initRuntime() avant tout le reste.
export const rt = {
  env: {},
  // Base : voir db.mjs (createDb).
  db: null,
  // Accès réseau. ws(wsfunction, params, { timeoutMs }) rend le JSON de l'appel web service ; le token est ajouté par la
  // plateforme (code natif sur Android) et ne passe jamais par ce code. setToken(token, site) lie le token
  // au site : la plateforme refuse ensuite de l'envoyer ailleurs. hasToken() / clearToken() sont asynchrones.
  net: null,
  // Prévenu au début et à la fin de chaque synchro (l'interface relit alors la base).
  onSync: () => {},
  // Notifications locales : cancel(ids), schedule(rappels), show(nouveautés). null : pas de notifications (tests).
  notify: null,
  // Nombre d'appels sortants faits depuis le démarrage.
  calls: 0,
};

export function initRuntime(opts) {
  Object.assign(rt, opts);
  return rt;
}
