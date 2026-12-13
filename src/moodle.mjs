import { rt } from './runtime.mjs';
import { getMeta } from './db.mjs';
import { timeoutSignal } from './timeout.mjs';

export const siteUrl = () => String(rt.env.ECAMPUS_URL || '').replace(/\/$/, '');
// Le token saisi dans l'appli prime sur la variable d'environnement.
export const getToken = () => getMeta('ecampus_token') || rt.env.ECAMPUS_TOKEN || '';
export const hasToken = () => !!getToken();

// Moodle attend les tableaux sous la forme cle[0]=a, cle[1]=b, objet[champ]=v.
export function flatten(params, prefix = '', out = new URLSearchParams()) {
  for (const [k, v] of Object.entries(params)) {
    const key = prefix ? `${prefix}[${k}]` : k;
    if (v !== null && typeof v === 'object') flatten(v, key, out);
    else if (v !== undefined) out.append(key, String(v));
  }
  return out;
}

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Appel REST. Le token part dans le corps POST, jamais dans l'URL, jamais dans un message d'erreur.
export async function call(wsfunction, params = {}, override = {}) {
  const url = override.url ?? siteUrl();
  const token = override.token ?? getToken();
  if (!url) throw Object.assign(new Error(`${wsfunction}: ECAMPUS_URL manquant`), { errorcode: 'noconfig' });
  if (!token) throw Object.assign(new Error(`${wsfunction}: token manquant`), { errorcode: 'invalidtoken' });
  const body = flatten({ ...params, wstoken: token, wsfunction, moodlewsrestformat: 'json' });
  rt.calls++;
  // SYNC_TRACE=1 : nom des fonctions appelées et durée, aucun paramètre (diagnostic).
  const trace = rt.env.SYNC_TRACE === '1' ? Date.now() : 0;
  if (trace) console.warn(`trace appel ${wsfunction}`);
  let res;
  try {
    res = await fetch(`${url}/webservice/rest/server.php`, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body,
      signal: timeoutSignal(30000),
    });
  } catch (e) {
    if (trace) console.warn(`trace échec ${wsfunction} (${e.name}) après ${Date.now() - trace} ms`);
    throw new Error(`${wsfunction}: réseau (${e.name})`);
  }
  if (trace) console.warn(`trace réponse ${wsfunction} HTTP ${res.status} en ${Date.now() - trace} ms`);
  if (!res.ok) throw new Error(`${wsfunction}: HTTP ${res.status}`);
  const data = await res.json();
  if (data && data.exception) {
    const e = new Error(`${wsfunction}: ${data.errorcode || data.exception}: ${data.message}`);
    e.errorcode = data.errorcode;
    throw e;
  }
  return data;
}

const paris = new Intl.DateTimeFormat('fr-FR', {
  timeZone: 'Europe/Paris', weekday: 'short', day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit',
});
export const fmtDate = (ts) => (ts ? paris.format(new Date(ts * 1000)) : '—');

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
    res = await fetch(`${siteUrl()}/webservice/upload.php`, { method: 'POST', body: form, signal: timeoutSignal(300000) });
  } catch (e) { throw new Error(`envoi de « ${filename} » : réseau (${e.name})`); }
  const out = await res.json().catch(() => null);
  if (!res.ok || !Array.isArray(out) || !out[0]?.itemid) {
    throw new Error(`envoi de « ${filename} » refusé : ${out?.error || out?.message || `HTTP ${res.status}`}`);
  }
  return out[0].itemid;
}
