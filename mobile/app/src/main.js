import { mount } from 'svelte';
import '@fontsource-variable/figtree';
import '../../../ui/style.css';
import App from './App.svelte';
import { onTheme, restoreTheme } from '../../../ui/theme.svelte.js';
import { readAppearance, writeAppearance } from '../../local/appearance.mjs';
import { backLevel } from '../../../ui/nav.svelte.js';
import { initRuntime } from '../../local/runtime.mjs';
import { createApi } from '../../local/routes.mjs';
import { ensureSchema } from '../../local/schema.mjs';
import { createDb, getMeta } from '../../../core/db.mjs';
import { checkMessages } from '../../../core/messages.mjs';
import { runSync } from '../../../core/sync.mjs';
import { checkUpdateDaily } from './lib/update.svelte.js';
import { Native, capacitorDriver, capacitorNet, openExternal, openFile, initFiles, refreshWidget } from '../../platform/capacitor.mjs';
import { toast } from './lib/toast.js';
import { capacitorNotify, initNotify } from '../../platform/notify.mjs';

// Les écrans appellent /api/* comme sur la version web ; ici ces appels sont servis par la couche locale (local/routes.mjs),
// qui ne lit que la base. Tout autre fetch est refusé : le réseau passe par le code natif.
async function boot() {
  // Barres système à la couleur du thème de l'appli, heure et batterie lisibles dessus, quel que soit le thème du téléphone.
  onTheme((t, { bg }) => Native.setBars({ dark: t === 'dark', color: bg }).catch(() => {}));
  // Bouton Retour (appelé par MainActivity) : false quand il ne reste rien à refermer, le natif quitte alors l'appli.
  window.ecampusBack = backLevel;
  const db = createDb(await capacitorDriver());
  await ensureSchema(db);
  initRuntime({
    env: { ECAMPUS_URL: import.meta.env.VITE_ECAMPUS_URL || 'https://ecampus.paris-saclay.fr', ALLOW_HTTP_ICAL: import.meta.env.VITE_ALLOW_HTTP_ICAL || '',
      BROADCAST_URL: import.meta.env.VITE_BROADCAST_URL || 'https://raw.githubusercontent.com/SphyserX/ecampus-open/main/mobile/annonces.json', BROADCAST_EVERY_S: import.meta.env.VITE_BROADCAST_URL ? 0 : undefined }, db, net: capacitorNet,
    onSync: (phase) => { window.dispatchEvent(new CustomEvent('ecampus-sync', { detail: phase })); if (phase !== 'début') refreshWidget(); },
    notify: capacitorNotify,
  });
  // Le choix gardé en base passe devant celui de la WebView ; ensuite chaque changement y est écrit (le premier appel
  // y porte le choix d'avant la mise à jour).
  restoreTheme(await readAppearance());
  onTheme((t, choice) => writeAppearance(choice).then(refreshWidget).catch(() => {}));
  await initFiles();
  await initNotify().catch(() => {});
  const api = createApi();
  window.fetch = async (input, init) => {
    const req = new Request(input, init);
    const url = new URL(req.url);
    if (url.origin === location.origin && url.pathname.startsWith('/api/')) {
      const res = await api.fetch(req);
      // « Fait », dépôt, tâche, déconnexion : le widget suit.
      if (req.method !== 'GET') refreshWidget();
      return res;
    }
    return Response.json({ error: 'accès réseau direct interdit' }, { status: 403 });
  };
  // Un lien qui sort de l'appli (eCampus, web, courriel) s'ouvre dans l'appli adaptée ; les liens internes (#/…) restent ici.
  document.addEventListener('click', (e) => {
    const a = e.target.closest?.('a[href]');
    if (!a) return;
    const href = a.getAttribute('href');
    if (href.startsWith('/api/file?')) { e.preventDefault(); openEcampusFile(new URL(href, location.origin).searchParams); return; }
    if (href.startsWith('#') || href.startsWith('/api/')) return;
    e.preventDefault();
    if (href !== '#') openExternal(a.href);
  }, true);
  mount(App, { target: document.getElementById('app') });
  // Synchro à l'ouverture : les écrans s'affichent d'abord depuis la base.
  runSync('ouverture').catch(() => {});
  checkUpdateDaily().catch(() => {});
  const readMessages = () => checkMessages().then((read) => { if (read) window.dispatchEvent(new Event('ecampus-sync')); });
  readMessages();
  document.addEventListener('visibilitychange', async () => {
    if (document.visibilityState !== 'visible') return;
    readMessages();
    if (Date.now() / 1000 - (Number(await getMeta('sync_finished')) || 0) > 600) runSync('retour').catch(() => {});
  });
}

// Fichier d'eCampus : ouvert depuis le téléphone s'il est téléchargé, sinon téléchargé d'abord (selon le réglage
// « Wi-Fi seulement » ; sur données mobiles, on propose de forcer).
async function openEcampusFile(q, force = false) {
  const u = q.get('u'), name = q.get('name') || 'fichier';
  toast(`Ouverture de « ${name} »…`);
  const r = await fetch('/api/files/fetch', { method: 'POST', body: JSON.stringify({ u, force }) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) {
    if (j.code === 'metered') { toast(j.error, { action: 'Télécharger quand même', onaction: () => openEcampusFile(q, true) }); return; }
    toast(j.error || 'Ouverture impossible.'); return;
  }
  toast(j.stale ? 'Hors ligne : ancienne version du fichier.' : '');
  window.dispatchEvent(new Event('ecampus-sync'));
  try { await openFile(j.path, j.name || name); } catch (e) { toast(e.message || 'Ouverture impossible.'); }
}

// Aperçu dans un navigateur (tools/preview.mjs) : la couche locale tourne côté Node, les /api/* y partent directement.
const preview = import.meta.env.VITE_PREVIEW === '1';
(preview ? Promise.resolve(mount(App, { target: document.getElementById('app') })) : boot()).catch((e) => {
  document.getElementById('app').textContent = `Démarrage impossible : ${e.message}`;
});
