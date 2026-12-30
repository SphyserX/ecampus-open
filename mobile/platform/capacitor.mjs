// Plateforme Android : SQLite (plugin communautaire) et plugin natif « Ecampus » (connexion, token chiffré, appels web service).
import { registerPlugin, Capacitor } from '@capacitor/core';
import { CapacitorSQLite, SQLiteConnection } from '@capacitor-community/sqlite';

export const Native = registerPlugin('Ecampus');
const DB_NAME = 'ecampus';

export async function capacitorDriver() {
  const sqlite = new SQLiteConnection(CapacitorSQLite);
  const exists = (await sqlite.isConnection(DB_NAME, false)).result;
  const db = exists ? await sqlite.retrieveConnection(DB_NAME, false) : await sqlite.createConnection(DB_NAME, false, 'no-encryption', 1, false);
  await db.open();
  await db.execute('PRAGMA foreign_keys = ON', false);
  // Le natif (rappels, widget, synchro de fond) écrit parfois au même moment : attendre son tour au lieu d'échouer.
  await db.query('PRAGMA busy_timeout = 5000');
  // Chaque instruction est envoyée seule et hors transaction implicite du plugin : les transactions sont celles de db.mjs.
  return {
    exec: async (sql) => { await db.execute(sql, false); },
    run: async (sql, params) => { const r = await db.run(sql, params, false); return { changes: r.changes?.changes ?? 0 }; },
    all: async (sql, params) => (await db.query(sql, params)).values ?? [],
    begin: () => db.beginTransaction(),
    commit: () => db.commitTransaction(),
    rollback: () => db.rollbackTransaction(),
    close: () => db.close(),
  };
}

// Lien externe (eCampus, site web, courriel) : ouvert hors de l'appli par le code natif, qui filtre les schémas.
export const openExternal = (url) => Native.openExternal({ url }).catch(() => {});
export const openFile = (path, name) => Native.openFile({ path, name });
export const saveDocument = (name, text) => Native.saveDocument({ name, text });
export const openDocument = async () => (await Native.openDocument()).text;
// Sélecteur de fichiers pour un dépôt : copies dans l'appli (depots/<id>/), jamais le contenu dans le JS.
export const pickFiles = async (assignId) => (await Native.pickFiles({ assignId })).files;

// Widget d'écran d'accueil : redessiné par le natif d'après la base, quelques instants après le dernier changement.
let redraw = null;
export function refreshWidget() {
  clearTimeout(redraw);
  redraw = setTimeout(() => Native.refreshWidget().catch(() => {}), 500);
}

// Mise à jour de l'appli : manifeste et APK lus par le natif à une adresse fixée à la construction ; l'installateur Android
// demande confirmation. Erreurs : code none, busy, site, invalid, hash, rejected, permission, timeout, network, http.
// channel : « stable » ou « dev » ; les adresses sont fixées dans le natif.
export const updateCheck = (channel) => Native.updateCheck({ channel });
export const updateInstall = (channel) => Native.updateInstall({ channel });

let filesRoot = null;
// À appeler au démarrage : dossier privé de l'appli, pour afficher les images téléchargées (miniatures).
export async function initFiles() { filesRoot = (await Native.filesRoot()).path; }
// Les erreurs du plugin natif portent un code (notoken, timeout, network, cancelled) et jamais d'URL ni de token.
const coded = (e) => Object.assign(new Error(e.message || e.code || 'erreur'), { code: e.code || 'network' });

export const capacitorNet = {
  network: () => Native.network(),
  localUrl: (path) => (filesRoot ? Capacitor.convertFileSrc(`${filesRoot}/${path}`) : null),
  fileExists: async (path) => (await Native.fileExists({ path })).value,
  deleteFile: (path) => Native.deleteFile({ path }),
  async download(url, path) { try { return await Native.download({ url, path }); } catch (e) { throw coded(e); } },
  async upload(path, name, itemid) { try { return await Native.upload({ path, name, itemid }); } catch (e) { throw coded(e); } },
  hasToken: async () => (await Native.hasToken()).value,
  setToken: (token, site) => Native.setToken({ token, site }),
  clearToken: () => Native.clearToken(),
  async login(url, { keep = false } = {}) {
    try { return (await Native.login({ url, keep })).url; } catch (e) { if (e.code === 'cancelled') return null; throw e; }
  },
  // Identifiants gardés (natif, chiffrés) : reconnexion automatique, état, effacement. Le mot de passe ne sort jamais du natif.
  async renew(url) { try { return (await Native.renew({ url })).url; } catch (e) { throw coded(e); } },
  credentials: () => Native.credentials(),
  forgetCredentials: () => Native.forgetCredentials(),
  // Bulletin ScoDoc lu par le natif, notes seules : { semestres: [{ id, semestre, releve }] }.
  async scodoc() { try { return await Native.scodoc(); } catch (e) { throw Object.assign(coded(e), { detail: e.message }); } },
  // Notes de la promo à une évaluation, sans nom : { notes: [nombres] }.
  async scodocNotes(id) { try { return await Native.scodocNotes({ id }); } catch (e) { throw coded(e); } },
  async get(url, { timeoutMs }) {
    try { return await Native.get({ url, timeoutMs }); } catch (e) { throw Object.assign(new Error(e.code || 'network'), { code: e.code || 'network', detail: e.message }); }
  },
  async ws(site, wsfunction, params, { timeoutMs }) {
    try {
      return await Native.ws({ site, wsfunction, params, timeoutMs });
    } catch (e) { throw Object.assign(new Error(e.code || 'network'), { code: e.code || 'network' }); }
  },
};
