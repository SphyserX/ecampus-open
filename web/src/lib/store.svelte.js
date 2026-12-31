// État partagé : rendu immédiat depuis le cache local du navigateur, rafraîchi en arrière-plan.
import { auth } from './auth.svelte.js';
import { toDo, workOf } from '../../../ui/format.js';

const KEY = 'overview-v1';
let initial = null;
try { initial = JSON.parse(localStorage.getItem(KEY)); } catch { /* cache absent ou corrompu */ }

export const app = $state({
  data: initial,
  loading: !initial,
  offline: false,
  now: Math.floor(Date.now() / 1000),
});

export const syncShown = () => !!app.data?.sync.running;

export async function loadOverview() {
  // Hors session (déconnexion, écran de connexion), rien n'est relu ni recopié sur l'appareil.
  if (auth.phase !== 'ready') return;
  try {
    const r = await fetch('/api/overview');
    if (!r.ok) throw new Error(String(r.status));
    const data = await r.json();
    if (auth.phase !== 'ready') return;
    // Synchro terminée depuis la dernière lecture : Cours, Agenda, Notes et Annonces se relisent (ui.sync).
    if (app.data && data.sync.finished !== app.data.sync.finished) ui.sync++;
    app.data = data;
    app.offline = false;
    localStorage.setItem(KEY, JSON.stringify(app.data));
    // Pastille sur l'icône de l'application installée : nombre de devoirs, de tests et de tâches encore à faire.
    const n = workOf(app.data).filter(toDo).length;
    if ('setAppBadge' in navigator) (n ? navigator.setAppBadge(n) : navigator.clearAppBadge()).catch(() => {});
  } catch {
    app.offline = true;
  } finally {
    app.loading = false;
  }
}

export async function startSync() {
  await fetch('/api/sync', { method: 'POST' }).catch(() => {});
  await followSync();
}
export async function followSync() {
  await loadOverview();
  // La synchro tourne côté serveur : on relit jusqu'à la fin.
  for (let i = 0; i < 60 && app.data?.sync.running; i++) {
    await new Promise((r) => setTimeout(r, 2000));
    await loadOverview();
  }
}

setInterval(() => { app.now = Math.floor(Date.now() / 1000); }, 30000);
setInterval(loadOverview, 60000);

// État d'interface partagé (sync : augmente à la fin de chaque synchro) : la feuille de réglages s'ouvre depuis n'importe quel écran.
// calDay : jour à ouvrir dans l'agenda (depuis un DS de la liste « À rendre »). task : tâche dont la feuille est ouverte ({} : nouvelle).
export const ui = $state({ task: null, settings: false, token: false, ical: false, notes: false, renew: false, selfupdate: false, whatsnew: false, rev: 0, sync: 0, calDay: null });
