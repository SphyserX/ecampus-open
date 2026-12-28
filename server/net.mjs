// Accès réseau du serveur (port rt.net) : appels eCampus avec le token gardé en base, relais et envoi de fichiers, lecture d'un lien
// iCal sans pouvoir sonder le réseau de l'hébergeur.
import { rt } from '../core/runtime.mjs';
import { siteUrl } from '../core/moodle.mjs';
import { getMeta } from './db.mjs';

// Le token saisi dans l'appli prime sur la variable d'environnement.
export const getToken = () => getMeta('ecampus_token') || rt.env.ECAMPUS_TOKEN || '';

const coded = (code, message, extra = {}) => Object.assign(new Error(message), { code, ...extra });
const failure = (e) => (e?.name === 'TimeoutError' ? 'timeout' : /ENOTFOUND|EAI_AGAIN/.test(e?.code ?? e?.cause?.code ?? '') ? 'dns' : /CERT|SELF_SIGNED|UNABLE_TO/.test(e?.code ?? e?.cause?.code ?? '') ? 'tls' : 'network');

// ---- Adresses refusées ----
// Adresse IP privée, locale ou réservée (IPv4 et IPv6).
export function privateAddress(ip) {
  const v4 = String(ip).match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (v4) {
    const [a, b, c] = [Number(v4[1]), Number(v4[2]), Number(v4[3])];
    return a === 0 || a === 10 || a === 127 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168)
      || (a === 100 && b >= 64 && b <= 127) || (a === 198 && (b === 18 || b === 19)) // 198.18.0.0/15 : bancs d'essai
      || (a === 192 && b === 0 && (c === 0 || c === 2)) || (a === 198 && b === 51 && c === 100) || (a === 203 && b === 0 && c === 113) // réservées et documentation
      || a >= 224;
  }
  const host = String(ip).toLowerCase();
  if (!host.includes(':')) return false;
  return host === '::' || host === '::1' || /^f[cd]/.test(host) || /^fe[89ab]/.test(host) || /^::ffff:/.test(host)
    || /^64:ff9b:/.test(host) // NAT64
    || /^2002:/.test(host) // 6to4
    || /^2001:(0{1,4})?:/.test(host); // Teredo (2001::/32)
}

// Adresse du réseau local, d'un hôte interne ou d'une machine locale : refusée, pour que le lien iCal ne serve pas à sonder le réseau de
// l'hébergeur. Ici le contrôle porte sur le nom écrit dans l'adresse (point final retiré) ; get() contrôle aussi les adresses vers
// lesquelles le nom se résout quand l'environnement sait le faire (Node, Docker). Sur Cloudflare Workers le réseau de l'hébergeur n'est de
// toute façon pas joignable. ALLOW_LOCAL_HTTP est réservé aux tests : il autorise 127.0.0.1 et localhost, rien d'autre.
export function internalHostError(u) {
  const host = u.hostname.replace(/^\[|\]$/g, '').toLowerCase().replace(/(?<!\.)\.+$/, '');
  if (rt.env.ALLOW_LOCAL_HTTP === '1' && (host === '127.0.0.1' || host === 'localhost')) return null;
  const bad = 'Adresse refusée : elle pointe vers le réseau local ou un hôte interne.';
  if (host === 'localhost' || (!host.includes('.') && !host.includes(':')) || /\.(local|localhost|localdomain|internal|lan|home|corp|intranet)$/.test(host)) return bad;
  return privateAddress(host) ? bad : null;
}

// Contrôle des adresses vers lesquelles un nom se résout (une seule adresse privée suffit à refuser). Il reste théoriquement possible
// qu'un nom change de réponse entre ce contrôle et la connexion (DNS rebinding) : la protection est celle d'un garde-fou, pas d'un pare-feu.
async function resolvedAddressError(u) {
  const host = u.hostname.replace(/^\[|\]$/g, '').toLowerCase().replace(/(?<!\.)\.+$/, '');
  if (!rt.resolveHost || /^[\d.]+$/.test(host) || host.includes(':')) return null;
  if (rt.env.ALLOW_LOCAL_HTTP === '1' && host === 'localhost') return null;
  let addresses = [];
  try { addresses = await rt.resolveHost(host); } catch { return null; } // introuvable : la connexion échouera d'elle-même
  return addresses.some(privateAddress) ? 'Adresse refusée : elle pointe vers le réseau local ou un hôte interne.' : null;
}

// Lit une page sans token. Les redirections sont suivies à la main (4 au plus), chaque étape étant contrôlée comme l'adresse de départ :
// une adresse publique ne peut pas rediriger vers le réseau local. Node peut fournir un fetch avec une autorité de certification en plus
// (serveur qui n'envoie pas son certificat intermédiaire).
async function get(url, { timeoutMs }) {
  let target = new URL(url);
  for (let hop = 0; ; hop++) {
    const refused = internalHostError(target) ?? await resolvedAddressError(target);
    if (refused) throw coded('site', refused, { display: true });
    let res;
    try { res = await (rt.fetchExtra ?? fetch)(target.href, { redirect: 'manual', signal: AbortSignal.timeout(timeoutMs) }); } catch (e) {
      throw Object.assign(coded(failure(e), 'réseau'), { detail: e.code || e.cause?.code || e.name });
    }
    rt.calls++;
    const loc = res.headers.get('location');
    if (res.status >= 300 && res.status < 400 && loc) {
      res.body?.cancel();
      if (hop >= 4) throw coded('http', 'iCal : trop de redirections', { display: true });
      target = new URL(loc, target);
      if (target.protocol !== 'https:' && !(rt.env.ALLOW_LOCAL_HTTP === '1' && target.protocol === 'http:')) throw coded('site', 'Adresse refusée : la redirection ne mène pas vers une adresse https.', { display: true });
      continue;
    }
    if (!res.ok) { res.body?.cancel(); return { status: res.status, body: '' }; }
    return { status: res.status, body: await res.text() };
  }
}

// ---- eCampus ----
// Le token part dans le corps POST, jamais dans l'URL, jamais dans un message d'erreur. `token` : pas encore gardé, à vérifier.
async function ws(site, wsfunction, params, { timeoutMs, token = getToken() }) {
  if (!token) throw coded('notoken', 'token manquant');
  // SYNC_TRACE=1 : nom des fonctions appelées et durée, aucun paramètre (diagnostic).
  const trace = rt.env.SYNC_TRACE === '1' ? Date.now() : 0;
  if (trace) console.warn(`trace appel ${wsfunction}`);
  try {
    const res = await fetch(`${site}/webservice/rest/server.php`, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ ...params, wstoken: token, wsfunction, moodlewsrestformat: 'json' }),
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (trace) console.warn(`trace réponse ${wsfunction} HTTP ${res.status} en ${Date.now() - trace} ms`);
    return { status: res.status, body: await res.text() };
  } catch (e) {
    if (trace) console.warn(`trace échec ${wsfunction} (${e.name}) après ${Date.now() - trace} ms`);
    throw coded(failure(e), 'réseau');
  }
}

// Télécharge un fichier d'eCampus avec le token (qui reste côté serveur). Pas de cache disque : les Workers n'en ont pas,
// le navigateur garde la réponse 24 h.
export async function fetchFile(u) {
  const url = new URL(u);
  url.pathname = url.pathname.replace(/^\/pluginfile\.php\//, '/webservice/pluginfile.php/');
  url.searchParams.set('token', getToken());
  rt.calls++;
  const res = await fetch(url, { signal: AbortSignal.timeout(120000) });
  if (!res.ok) { res.body?.cancel(); throw Object.assign(new Error('fichier indisponible'), { code: 'http', status: res.status === 404 ? 404 : 502 }); }
  return res;
}

// Envoie un fichier dans la zone brouillon de l'utilisateur ; itemid 0 crée la zone, puis on réutilise celui renvoyé.
export async function uploadDraft(itemid, filename, data) {
  const form = new FormData();
  form.set('token', getToken());
  form.set('filearea', 'draft');
  form.set('itemid', String(itemid));
  form.set('filepath', '/');
  form.set('file_1', new Blob([data]), filename);
  rt.calls++;
  let res;
  try {
    res = await fetch(`${siteUrl()}/webservice/upload.php`, { method: 'POST', body: form, signal: AbortSignal.timeout(300000) });
  } catch (e) { throw coded(failure(e) === 'timeout' ? 'timeout' : 'network', 'réseau'); }
  const out = await res.json().catch(() => null);
  if (!res.ok || !Array.isArray(out) || !out[0]?.itemid) {
    if (out?.errorcode === 'invalidtoken') throw coded('notoken', 'token refusé');
    throw coded('http', `« ${filename} » refusé par eCampus : ${out?.error || out?.message || `HTTP ${res.status}`}`, { display: true });
  }
  return out[0].itemid;
}

export const serverNet = { ws, get, hasToken: async () => !!getToken() };
