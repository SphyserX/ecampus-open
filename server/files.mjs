import { getToken, siteUrl } from './moodle.mjs';
import { rt } from './runtime.mjs';

// Seules les URLs de fichiers d'eCampus passent par le relais.
export function isEcampusFile(u) {
  try {
    const url = new URL(u);
    return url.origin === new URL(siteUrl()).origin && /^\/(webservice\/)?pluginfile\.php\//.test(url.pathname);
  } catch { return false; }
}

export const proxyUrl = (u) => `/api/file?u=${encodeURIComponent(u)}`;

// Télécharge un fichier d'eCampus avec le token (qui reste côté serveur). Pas de cache disque : les Workers n'en ont pas,
// le navigateur garde la réponse 24 h.
export async function fetchFile(u) {
  const url = new URL(u);
  url.pathname = url.pathname.replace(/^\/pluginfile\.php\//, '/webservice/pluginfile.php/');
  url.searchParams.set('token', getToken());
  rt.calls++;
  const res = await fetch(url, { signal: AbortSignal.timeout(120000) });
  if (!res.ok) { res.body?.cancel(); throw Object.assign(new Error('fichier indisponible'), { status: res.status === 404 ? 404 : 502 }); }
  return res;
}

// Un fichier de cours ne doit jamais s'exécuter dans notre origine (cookie de session) : les types actifs sont forcés en téléchargement.
const ACTIVE = /html|xml|svg|javascript|ecmascript/i;
export async function serveFile(u, { download = false, name = 'fichier' } = {}) {
  let res;
  try { res = await fetchFile(u); } catch (e) { return Response.json({ error: e.message }, { status: e.status || 502 }); }
  const type = res.headers.get('content-type') || 'application/octet-stream';
  const headers = new Headers({
    'content-type': type,
    'cache-control': 'private, max-age=86400',
    vary: 'Cookie', // après la déconnexion, la copie du navigateur n'est plus servie
    'x-content-type-options': 'nosniff',
    'content-security-policy': 'sandbox',
    'content-disposition': `${download || ACTIVE.test(type) ? 'attachment' : 'inline'}; filename*=UTF-8''${encodeURIComponent(name)}`,
  });
  const len = res.headers.get('content-length');
  if (len) headers.set('content-length', len);
  return new Response(res.body, { headers });
}
