import { rt } from './runtime.mjs';

export const siteUrl = () => String(rt.env.ECAMPUS_URL || '').replace(/\/$/, '');
export const hasToken = () => rt.net.hasToken();

// Moodle attend les tableaux sous la forme cle[0]=a, cle[1]=b, objet[champ]=v.
export function flatten(params, prefix = '', out = {}) {
  for (const [k, v] of Object.entries(params)) {
    const key = prefix ? `${prefix}[${k}]` : k;
    if (v !== null && typeof v === 'object') flatten(v, key, out);
    else if (v !== undefined) out[key] = String(v);
  }
  return out;
}

// Raison d'un échec, à montrer à l'utilisateur, d'après le code de la plateforme (natif) ou de l'appel web service.
const REASONS = {
  notoken: 'ta session eCampus a expiré : reconnecte-toi (Réglages), puis réessaie',
  network: 'le réseau a coupé ou est indisponible',
  timeout: 'eCampus a mis trop de temps à répondre',
  http: 'refusé par eCampus',
  badjson: 'réponse illisible d\'eCampus',
  missing: 'un fichier préparé a disparu du téléphone : retire-le puis ajoute-le de nouveau',
};
REASONS.invalidtoken = REASONS.notoken;
REASONS.offline = REASONS.network;
export const reason = (code) => REASONS[code] ?? 'eCampus a renvoyé une erreur';

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// Délai maximal d'un appel : un réseau lent ne bloque jamais la synchro au-delà.
export const CALL_TIMEOUT_MS = 20000;

// Appel REST. Le token est ajouté par la plateforme (code natif) : il n'apparaît ni ici, ni dans un message d'erreur.
// Une erreur porte errorcode : « invalidtoken » (token refusé ou absent), « network », « timeout », ou le code de Moodle.
export async function call(wsfunction, params = {}) {
  if (!siteUrl()) throw Object.assign(new Error(`${wsfunction}: adresse d'eCampus manquante`), { errorcode: 'noconfig' });
  rt.calls++;
  let res;
  try {
    res = await rt.net.ws(siteUrl(), wsfunction, flatten(params), { timeoutMs: CALL_TIMEOUT_MS });
  } catch (e) {
    const code = e.code === 'notoken' ? 'invalidtoken' : e.code === 'timeout' ? 'timeout' : 'network';
    throw Object.assign(new Error(`${wsfunction}: ${code === 'invalidtoken' ? 'token manquant' : code === 'timeout' ? 'délai dépassé' : 'réseau'}`), { errorcode: code });
  }
  if (res.status !== 200) throw Object.assign(new Error(`${wsfunction}: HTTP ${res.status}`), { errorcode: 'http' });
  let data;
  try { data = JSON.parse(res.body); } catch { throw Object.assign(new Error(`${wsfunction}: réponse illisible`), { errorcode: 'badjson' }); }
  if (data && data.exception) {
    throw Object.assign(new Error(`${wsfunction}: ${data.errorcode || data.exception}: ${data.message}`), { errorcode: data.errorcode });
  }
  return data;
}
