// Contexte partagé par le cœur : configuration, base et ports propres à la plateforme. L'entrée (Node, Worker, appli Android,
// tests) le remplit avant tout le reste, par server/runtime.mjs (web) ou mobile/local/runtime.mjs (mobile). Une différence
// entre les deux versions passe par un port ou une option d'ici, jamais par une copie d'un module du cœur.
export const rt = {
  env: {},
  // Base asynchrone (db.mjs), et sur le web la même base en accès direct et synchrone : { prepare, exec, tx }.
  db: null,
  sql: null,
  // Nombre d'appels sortants depuis le démarrage (le web découpe la synchro en tranches d'après lui).
  calls: 0,
  ...ports(),
};

export function ports() {
  return {
    options: {
      // Pause entre deux tâches de la synchro, délai maximal d'un appel à eCampus.
      pauseMs: 300, callTimeoutMs: 30000,
      // Alertes « Nouvelle note » du bulletin (sur Android, le natif les donne : Grades.kt).
      bulletinAlerts: false,
      // Devoirs et annonces déjà connus notés en une fois (notif_baseline), et non chacun de leur côté.
      oneBaseline: false,
      // Relectures demandées après un réglage (emploi du temps, bulletin) : par la file de la synchro, en tranches.
      queueTasks: true,
      // Lien d'emploi du temps en http accepté (essais locaux seulement).
      allowHttp: () => false,
      // D'où part le réseau, pour les messages d'erreur : « injoignable depuis … ».
      here: 'ton installation',
    },
    // Accès réseau. Le token est ajouté par la plateforme et n'apparaît ni dans le cœur ni dans un message d'erreur.
    // ws(site, fonction, paramètres, { timeoutMs }) -> { status, body } ; get(url, { timeoutMs }) -> { status, body }, sans token ;
    // hasToken(). Une erreur porte un code (notoken, network, timeout, dns, tls, http) et parfois « display », montrable tel quel.
    net: null,
    // Demande d'avancer la synchro en arrière-plan.
    kick: () => {},
    // Prévenu au début et à la fin de chaque synchro complète.
    onSync: () => {},
    // Compte eCampus : peut-on lancer une synchro ? se reconnecter sans l'utilisateur ? renew() -> { ok, reason }.
    auth: { canStart: async () => rt.net.hasToken(), canRenew: async () => false, renew: async () => ({ ok: false }) },
    // Suites d'une synchro : token accepté, token refusé (une alerte par épisode), données fraîches (rappels). prefsChanged (facultatif) :
    // réglage des rappels ou « fait » changé, les rappels programmés sont à refaire.
    hooks: { tokenOk: async () => {}, tokenExpired: async () => {}, synced: async () => {} },
    // Bulletin ScoDoc : read() -> [{ id, semestre, releve }] sans état civil, ou null (rien à lire) ; notes(id) -> notes de la
    // promo à une évaluation, sans nom.
    bulletin: { enabled: async () => false, read: async () => null, notes: async () => [], status: async () => ({ configured: false, synced: null, error: null }) },
    // Messages de l'auteur : read() -> { status, body } du fichier publié. retryS : nouvel essai après un échec (null : à la
    // prochaine occasion). onScreen : les messages lus sont déjà à l'écran, aucune notification ne suivra ; sinon notify(message).
    messages: { enabled: () => false, read: null, everyS: 6 * 3600, retryS: 3600, onScreen: false, notify: async () => {} },
    // Numéros des devoirs dont un dépôt est préparé et pas envoyé (Android).
    pendingDeposits: async () => new Set(),
    // Fichiers d'eCampus tels que l'écran les reçoit : rend une fonction (liste) -> liste.
    fileView: async () => (files) => files,
    // Champs ajoutés à /api/overview : { setup, sync, assignment(id), … }.
    overview: async () => ({}),
  };
}
