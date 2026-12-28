import { mount } from 'svelte';
import '@fontsource-variable/figtree';
import '../../ui/style.css';
import './web.css';
import '../../ui/theme.svelte.js';
import App from './App.svelte';
import { auth, forget } from './lib/auth.svelte.js';

// Une réponse 401 de l'API renvoie à l'écran de connexion, quel que soit l'écran qui a fait l'appel.
const nativeFetch = window.fetch.bind(window);
window.fetch = async (input, init) => {
  const res = await nativeFetch(input, init);
  const url = typeof input === 'string' ? input : input.url ?? '';
  if (res.status === 401 && url.startsWith('/api/') && !url.startsWith('/api/auth/')) { auth.phase = 'login'; await forget(); }
  return res;
};

mount(App, { target: document.getElementById('app') });

if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js');

// Une appli installée reste en mémoire sans jamais recharger sa page : au retour au premier plan,
// on compare le script de la version en ligne à celui qui tourne, et on recharge s'ils diffèrent.
const running = document.querySelector('script[type=module][src]')?.getAttribute('src');
export async function checkForUpdate() {
  try {
    const html = await (await fetch('/', { cache: 'no-store' })).text();
    const online = html.match(/<script[^>]*type="module"[^>]*src="([^"]+)"/)?.[1];
    if (running && online && online !== running) location.reload();
  } catch { /* hors ligne : on garde la version en cours */ }
  navigator.serviceWorker?.getRegistration().then((r) => r?.update()).catch(() => {});
}
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') checkForUpdate(); });
