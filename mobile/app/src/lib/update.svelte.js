// Mise à jour de l'appli (hors Play Store) : recherche au plus une fois par jour à l'ouverture, ou sur demande dans les
// réglages. Le natif lit le manifeste publié, télécharge et vérifie l'APK, puis ouvre l'installateur Android, qui demande
// confirmation. Rien ne s'installe sans un appui de l'utilisateur.
import { updateCheck, updateInstall } from '../../../platform/capacitor.mjs';

const LAST_KEY = 'ecampus.update.lastCheck';
const DAY_MS = 24 * 3600 * 1000;

const MESSAGES = {
  none: 'Pas de nouvelle version.',
  timeout: 'Délai dépassé : réessaie avec un meilleur réseau.',
  network: 'Pas de réseau : réessaie plus tard.',
  hash: 'Téléchargement altéré : rien n\'a été installé.',
  rejected: 'APK refusé (autre appli, autre version ou autre clé de signature) : rien n\'a été installé.',
  http: 'Mise à jour introuvable sur le serveur.',
  invalid: 'Annonce de mise à jour invalide : rien n\'a été installé.',
  site: 'Adresse de mise à jour refusée.',
  busy: 'Mise à jour déjà en cours.',
};

// phase : idle | checking | downloading ; info : dernier résultat de updateCheck ; error : message à afficher ;
// channel : canal choisi, « stable » ou « dev ».
export const update = $state({ phase: 'idle', info: null, error: '', channel: 'stable' });

// Canal gardé en base (local/routes.mjs), à lire avant la première recherche.
async function loadChannel() {
  const r = await fetch('/api/update/channel').then((x) => x.json()).catch(() => null);
  if (r?.channel) update.channel = r.channel;
}

// Oublie ce que l'ancien canal annonçait et cherche tout de suite dans le nouveau.
export async function setChannel(value) {
  if (update.phase !== 'idle') return;
  // Occupé dès maintenant : « Installer » ne part pas avec l'ancien canal pendant l'enregistrement.
  update.phase = 'checking';
  update.error = '';
  const r = await fetch('/api/update/channel', { method: 'PUT', body: JSON.stringify({ channel: value }) }).catch(() => null);
  update.phase = 'idle';
  if (!r?.ok) { update.error = 'Canal non enregistré : réessaie.'; return; }
  update.channel = value;
  update.info = null;
  try { localStorage.removeItem(LAST_KEY); } catch { /* stockage indisponible */ } // sans réseau : cherché à la prochaine ouverture
  await checkUpdate();
}

export async function checkUpdate() {
  if (update.phase !== 'idle') return;
  update.phase = 'checking';
  update.error = '';
  try {
    update.info = await updateCheck(update.channel);
    localStorage.setItem(LAST_KEY, String(Date.now()));
  } catch (e) {
    update.error = MESSAGES[e.code] ?? 'Recherche impossible.';
  } finally {
    update.phase = 'idle';
  }
}

// À l'ouverture : une recherche par jour au plus, sans message en cas d'échec (l'appli reste utilisable hors ligne).
export async function checkUpdateDaily() {
  await loadChannel();
  const last = Number(localStorage.getItem(LAST_KEY)) || 0;
  if (Date.now() - last < DAY_MS) return;
  await checkUpdate();
  update.error = '';
}

// L'installateur Android prend la main ; si l'utilisateur refuse, l'appli reste à sa version actuelle.
export async function installUpdate() {
  if (update.phase !== 'idle') return;
  update.phase = 'downloading';
  update.error = '';
  try {
    await updateInstall(update.channel);
  } catch (e) {
    update.error = e.code === 'permission' ? e.message : (MESSAGES[e.code] ?? 'Mise à jour impossible.');
    if (e.code === 'none') update.info = { ...update.info, available: false };
  } finally {
    update.phase = 'idle';
  }
}
