// Accès à l'appli : mot de passe sur les installations publiques (Cloudflare Workers).
export const auth = $state({ phase: 'loading', required: false, configured: true, error: '', busy: false });

// Copies locales des données (lecture hors ligne) : effacées dès que la session est fermée ou refusée.
export async function forget() {
  try { localStorage.removeItem('overview-v1'); } catch { /* stockage indisponible */ }
  navigator.serviceWorker?.controller?.postMessage('forget'); // les réponses encore en route ne seront pas gardées
  try { await caches?.delete('api-v1'); } catch { /* pas de cache */ }
}

// Déconnexion que le serveur n'a pas confirmée : le cookie reste valable, elle est refaite à la prochaine ouverture.
const PENDING = 'logout-pending';
let unsent = false; // tient lieu de marque pour cette page si le stockage refuse
function setPending(on) {
  unsent = on;
  try { if (on) localStorage.setItem(PENDING, '1'); else localStorage.removeItem(PENDING); } catch { /* stockage indisponible */ }
}
const isPending = () => { try { return unsent || localStorage.getItem(PENDING) === '1'; } catch { return unsent; } };

async function closeSession() {
  const r = await fetch('/api/auth/logout', { method: 'POST', signal: AbortSignal.timeout?.(10000) }).catch(() => null);
  setPending(!r?.ok);
  auth.error = r?.ok ? '' : r
    ? 'Le serveur n’a pas confirmé la déconnexion : la session de cet appareil sera fermée à la prochaine ouverture.'
    : 'Pas de réseau : la session de cet appareil sera fermée à la prochaine ouverture avec réseau.';
  return !!r?.ok;
}

export async function checkAuth() {
  if (isPending() && !(await closeSession())) { await forget(); auth.phase = 'login'; return; }
  try {
    const r = await fetch('/api/auth/state');
    const j = await r.json();
    if (r.status === 403) { auth.error = j.error; auth.phase = 'setup'; return; }
    auth.required = j.required;
    try { localStorage.setItem('auth-required', j.required ? '1' : '0'); } catch { /* stockage indisponible */ }
    auth.configured = j.configured;
    if (j.required && j.configured && !j.authenticated) await forget();
    auth.phase = !j.configured ? 'setup' : j.authenticated ? 'ready' : 'login';
  } catch {
    // La déconnexion reste proposée si l'installation a un mot de passe (dernière réponse connue).
    try { auth.required = localStorage.getItem('auth-required') === '1'; } catch { /* stockage indisponible */ }
    auth.phase = 'ready'; // hors ligne : on affiche ce qui est en cache
  }
}

export async function login(password) {
  auth.busy = true; auth.error = '';
  try {
    const r = await fetch('/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ password }) });
    if (r.ok) { setPending(false); auth.phase = 'ready'; return true; }
    auth.error = (await r.json().catch(() => ({}))).error ?? `Échec (${r.status})`;
  } catch { auth.error = 'Serveur injoignable.'; } finally { auth.busy = false; }
  return false;
}

// La déconnexion efface aussi les copies locales, avec ou sans réseau. Les fichiers de cours
// déjà ouverts restent dans le cache du navigateur tant que le serveur n'a pas retiré le cookie. Marque et effacement
// d'abord : l'appli peut être fermée avant la réponse du serveur. Second effacement ensuite, pour un chargement en cours.
export async function logout() {
  setPending(true);
  await forget();
  await closeSession();
  auth.phase = 'login';
  await forget();
}
