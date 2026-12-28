// Relais des fichiers d'eCampus vers le navigateur (/api/file).
import { fetchFile } from './net.mjs';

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
