// Planificateur du serveur : appelé toutes les 5 minutes (minuterie de Node, Cron Trigger et alarme du Worker).
import { rt } from '../core/runtime.mjs';
import { startSync, stepSync, isSyncing } from '../core/sync.mjs';
import { checkMessages } from '../core/messages.mjs';
import { runNotifications } from './notify.mjs';
import { checkUpdate } from './update.mjs';
import { getMeta } from './db.mjs';

// Synchro complète d'une traite (scripts, tests) ; rend les compteurs.
export async function syncAll({ reason = 'manual' } = {}) {
  await startSync(reason);
  while (!(await stepSync()).done);
  try { return JSON.parse(getMeta('sync_last') || '{}'); } catch { return {}; }
}

// Un passage : lance une synchro si la dernière est trop ancienne, avance la file, envoie les rappels.
// Rend { done: false } quand il reste des tâches (le Worker se rappelle alors tout de suite).
export async function tick(opts = {}) {
  let r;
  try {
    r = await runTick(opts);
    return r;
  } finally {
    // Pas sur une tranche qui a épuisé son budget d'appels : le plafond d'appels sortants d'une invocation Worker est proche.
    if (!r || r.done) {
      await checkUpdate().catch(() => {});
      await checkMessages().catch(() => {});
    }
  }
}

async function runTick({ budget = Infinity, minutes = 45 } = {}) {
  if (!(await isSyncing()) && Math.floor(Date.now() / 1000) - (Number(getMeta('sync_finished')) || 0) >= minutes * 60) await startSync('planifiée');
  const r = (await isSyncing()) ? await stepSync({ budget }) : { done: true, idle: true };
  // Une synchro qui vient d'aboutir a déjà envoyé les rappels ; après un échec (token expiré, eCampus en panne), ils partent ici.
  if (r.done && !r.idle && !r.fatal) return r;
  // Pas avant la première synchro : les devoirs qu'elle apporte passeraient pour nouveaux.
  if (!(await isSyncing()) && getMeta('sync_finished')) await runNotifications().catch(() => {});
  return r;
}
