// Accès à l'appli : mot de passe sur les installations publiques (Cloudflare Workers).
export const auth = $state({ phase: 'loading', required: false, configured: true, error: '', busy: false });

export async function checkAuth() {
  try {
    const j = await (await fetch('/api/auth/state')).json();
    auth.required = j.required;
    auth.configured = j.configured;
    auth.phase = !j.configured ? 'setup' : j.authenticated ? 'ready' : 'login';
  } catch {
    auth.phase = 'ready'; // hors ligne : on affiche ce qui est en cache
  }
}

export async function login(password) {
  auth.busy = true; auth.error = '';
  try {
    const r = await fetch('/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ password }) });
    if (r.ok) { auth.phase = 'ready'; return true; }
    auth.error = (await r.json().catch(() => ({}))).error ?? `Échec (${r.status})`;
  } catch { auth.error = 'Serveur injoignable.'; } finally { auth.busy = false; }
  return false;
}

// La déconnexion efface aussi les copies locales : un appareil partagé ne garde rien.
export async function logout() {
  await fetch('/api/auth/logout', { method: 'POST' }).catch(() => {});
  try { localStorage.removeItem('overview-v1'); await caches?.delete('api-v1'); } catch { /* pas de cache */ }
  auth.phase = 'login';
}
