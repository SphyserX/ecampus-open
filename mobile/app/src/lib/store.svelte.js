// État partagé des écrans : vue d'ensemble lue dans la base locale (/api/overview), relue pendant et après chaque synchro.
export const app = $state({
  data: null,
  loading: true,
  offline: false,
  now: Math.floor(Date.now() / 1000),
  // Synchro demandée à la main (tirer, « Actualiser ») : seule celle-ci se montre ; celle de l'ouverture reste discrète.
  manual: false,
});
// Synchro en cours à montrer à l'écran.
export const syncShown = () => !!app.data?.sync.running && app.manual;

async function readOverview() {
  try {
    const r = await fetch('/api/overview');
    if (!r.ok) throw new Error(String(r.status));
    app.data = await r.json();
    app.offline = false;
  } catch {
    app.offline = true;
  } finally {
    app.loading = false;
  }
}
// Une lecture à la fois : au démarrage, l'écran, le suivi de la synchro et ses événements la demandent ensemble, et chaque
// requête de la base coûte cher sur un téléphone lent. Une lecture en cours a pu commencer avant le changement qui motive
// l'appel : une seule autre la suit, partagée par tous les appels faits entre-temps.
let reading = null, next = null;
export function loadOverview() {
  if (!reading) {
    reading = readOverview().finally(() => { reading = null; });
    return reading;
  }
  next ??= reading.then(() => { next = null; return loadOverview(); });
  return next;
}

export async function startSync() {
  app.manual = true;
  try {
    await fetch('/api/sync', { method: 'POST' }).catch(() => {});
    await followSync();
  } finally { app.manual = false; }
}
export async function followSync() {
  await loadOverview();
  // La synchro tourne à côté : on relit la base jusqu'à la fin.
  for (let i = 0; i < 300 && app.data?.sync.running; i++) {
    await new Promise((r) => setTimeout(r, 1000));
    await loadOverview();
  }
}

setInterval(() => { app.now = Math.floor(Date.now() / 1000); }, 30000);
setInterval(loadOverview, 15000);
// Début et fin de chaque synchro (core/sync.mjs) : l'écran relit la base aussitôt.
// ui.sync augmente à la fin de chaque synchro : Cours, Agenda et Annonces se relisent. La fiche d'un devoir ne suit pas
// ce compteur (une note en cours de frappe ne doit pas être rechargée sous les doigts).
window.addEventListener('ecampus-sync', (e) => { loadOverview(); if (e.detail === 'fin' || e.detail === 'fichiers') ui.sync++; });

const NOTICE_KEY = 'avertissement-lu';
function noticeSeen() { try { return localStorage.getItem(NOTICE_KEY) === '1'; } catch { return false; } }

// État d'interface partagé : la feuille de réglages s'ouvre depuis n'importe quel écran.
// calDay : jour à ouvrir dans l'agenda (depuis un DS de la liste « À rendre »).
// task : tâche dont la feuille est ouverte ({} : nouvelle).
// keep : case « Garder mes identifiants » de la connexion (cochée d'office quand on vient de « Activer les notes »).
export const ui = $state({ task: null, sync: 0, settings: false, token: false, ical: false, rev: 0, calDay: null, keep: false, whatsnew: false, notice: !noticeSeen(), noticeDone: noticeSeen() });
// Avertissement lu : gardé sur le téléphone, y compris après une déconnexion.
export function noticeRead() {
  ui.notice = false;
  // La suite (connexion) attend que la feuille soit sortie : jamais deux feuilles l'une sur l'autre.
  setTimeout(() => { ui.noticeDone = true; }, 320);
  try { localStorage.setItem(NOTICE_KEY, '1'); } catch { /* stockage indisponible : il reviendra à la prochaine ouverture */ }
}
