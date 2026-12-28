// Savoir si une version plus récente est publiée : une requête par jour vers github.com/<dépôt>/releases/latest,
// dont la redirection donne l'étiquette (UPDATE_URL : une adresse qui répond comme l'API des releases).
// Rien de l'utilisateur n'est envoyé (ni cookie, ni identifiant) ; un échec ne gêne jamais l'appli.
import { rt } from '../core/runtime.mjs';
import { getMeta, setMeta } from './db.mjs';
import { VERSION, REPO } from './version.mjs';
import { notesFor } from './changelog.mjs';

const DAY = 86400;
const RETRY = 3600; // après un échec, nouvel essai dans l'heure
const TIMEOUT_MS = 3000;
const nowSec = () => Math.floor(Date.now() / 1000);
const enabled = () => !['off', '0', 'false'].includes(String(rt.env.UPDATE_CHECK ?? '').trim().toLowerCase());

// « v1.2.3 », « 1.2 » ou « 2 » : trois nombres, rien d'autre (les préversions sont refusées).
export function parseTag(tag) {
  const m = typeof tag === 'string' && tag.match(/^v?(\d{1,6})(?:\.(\d{1,6}))?(?:\.(\d{1,6}))?$/);
  return m ? [Number(m[1]), Number(m[2] ?? 0), Number(m[3] ?? 0)] : null;
}

export function isNewer(latest, current) {
  const a = parseTag(latest), b = parseTag(current);
  if (!a || !b) return false;
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] > b[i];
  return false;
}

// Le lien de la release doit rester sur github.com : il est affiché tel quel dans l'interface.
const RELEASE_URL = /^https:\/\/github\.com\/[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+(\/[A-Za-z0-9._~%/-]*)?$/;

let checking = false;
// Deux passages du planificateur qui se chevauchent (cron et alarme) ne font qu'une requête : le second ne fait rien
// (il n'attend pas la requête de l'autre, qui appartient à une autre invocation du Worker).
export async function checkUpdate(now = nowSec(), force = false) {
  if (checking) return 'busy';
  checking = true;
  try { return await runCheck(now, force); } finally { checking = false; }
}

// Recherche demandée dans les Réglages : sans attendre le contrôle quotidien, une requête par minute au plus.
const MANUAL_EVERY = 60;
export async function searchUpdate(now = nowSec()) {
  if (!enabled()) return { result: 'off', update: null };
  const last = Number(getMeta('update_manual')) || 0;
  let result = 'ok';
  if (last > now || now - last >= MANUAL_EVERY) {
    result = await checkUpdate(now, true);
    if (result === 'ok') setMeta('update_manual', now);
  }
  return { result, update: updateInfo() };
}

const HEADERS = { 'user-agent': 'ecampus-open' };
const rateLimited = (status) => status === 403 || status === 429;
const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// github.com/<dépôt>/releases/latest redirige vers …/releases/tag/<étiquette>, ou vers …/releases sans release publiée.
// Pas de quota par adresse IP comme sur api.github.com, où les adresses de sortie partagées des Workers l'épuisent.
async function fromRedirect() {
  const base = `https://github.com/${REPO}/releases`;
  const res = await fetch(`${base}/latest`, { redirect: 'manual', headers: HEADERS, signal: AbortSignal.timeout(TIMEOUT_MS) });
  await res.body?.cancel();
  if (res.status === 404) return { none: true };
  if (rateLimited(res.status)) return { limited: res.status };
  const location = res.headers.get('location');
  if (res.status < 300 || res.status > 399 || !location) throw new Error(`GitHub ${res.status}`);
  if (location === base) return { none: true };
  const m = location.match(new RegExp(`^${escapeRe(base)}/tag/([^/?#]+)$`));
  if (!m) throw new Error('redirection inattendue');
  return { tag: decodeURIComponent(m[1]), url: location };
}

async function fromApi(url) {
  const res = await fetch(url, { headers: { accept: 'application/vnd.github+json', ...HEADERS }, signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (res.status === 404) {
    console.warn(`mise à jour : ${url} répond 404 (adresse fausse, ou aucune release publiée)`);
    return { none: true };
  }
  if (rateLimited(res.status)) return { limited: res.status };
  if (!res.ok) throw new Error(`GitHub ${res.status}`);
  const j = await res.json();
  return { tag: j?.tag_name, url: j?.html_url };
}

// Rend ok, off, skipped, limited ou error.
async function runCheck(now, force) {
  if (!enabled()) return 'off';
  const last = getMeta('update_checked');
  if (!force && last !== null && Number(last) <= now && now - Number(last) < DAY) return 'skipped'; // une date future (horloge déréglée) ne bloque pas
  try {
    const r = rt.env.UPDATE_URL ? await fromApi(rt.env.UPDATE_URL) : await fromRedirect();
    if (r.none) { // aucune release publiée
      setMeta('update_latest', '');
      setMeta('update_url', '');
      setMeta('update_checked', now);
      return 'ok';
    }
    if (r.limited) { // quota par adresse IP, partagée sur un Worker : l'essai suivant sort souvent par une autre adresse
      console.warn(`mise à jour : GitHub répond ${r.limited} (limite de débit), nouvel essai dans une heure`);
      setMeta('update_checked', now - DAY + RETRY);
      return 'limited';
    }
    const v = parseTag(r.tag);
    if (typeof r.tag === 'string' && !v) { // étiquette qui n'est pas une version (préversion, nom libre) : on garde ce qui était annoncé
      console.warn(`mise à jour : étiquette ${JSON.stringify(r.tag.slice(0, 40))} ignorée (seules les étiquettes vX.Y.Z sont annoncées)`);
      setMeta('update_checked', now);
      return 'ok';
    }
    if (!v || typeof r.url !== 'string' || r.url.length > 300 || !RELEASE_URL.test(r.url)) throw new Error('réponse inattendue');
    // GitHub désigne « latest » : l'annonce suit cette release, qui est la dernière créée (publier dans l'ordre croissant).
    setMeta('update_latest', v.join('.'));
    setMeta('update_url', r.url);
    setMeta('update_checked', now);
    if (isNewer(v.join('.'), VERSION)) await fetchNotes(v.join('.'), r.url);
    return 'ok';
  } catch (e) {
    console.warn(`mise à jour : contrôle échoué (${String(e?.message ?? e).slice(0, 80)}), nouvel essai dans une heure`);
    setMeta('update_checked', now - DAY + RETRY);
    return 'error';
  }
}

// Notes de la version disponible : section de CHANGELOG.md au tag exact de la release. Un échec laisse le bandeau sans notes.
async function fetchNotes(version, releaseUrl) {
  if (getMeta('update_notes_for') === version) return;
  const repo = releaseUrl.match(/^https:\/\/github\.com\/([A-Za-z0-9._-]+\/[A-Za-z0-9._-]+)\//)?.[1];
  const url = rt.env.UPDATE_NOTES_URL ? rt.env.UPDATE_NOTES_URL.replaceAll('{version}', version) : repo && `https://raw.githubusercontent.com/${repo}/v${version}/CHANGELOG.md`;
  if (!url) return;
  try {
    const res = await fetch(url, { headers: HEADERS, signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (!res.ok) { await res.body?.cancel(); return; }
    const notes = notesFor((await res.text()).slice(0, 200000), version);
    if (!notes) return;
    setMeta('update_notes', notes);
    setMeta('update_notes_for', version);
  } catch { /* notes facultatives */ }
}

// { current, latest, url, notes? } quand une version plus récente que la nôtre est publiée, sinon null.
export function updateInfo() {
  if (!enabled()) return null;
  const latest = getMeta('update_latest');
  const url = getMeta('update_url');
  if (!(latest && url && isNewer(latest, VERSION))) return null;
  const notes = getMeta('update_notes_for') === latest ? getMeta('update_notes') : null;
  return notes ? { current: VERSION, latest, url, notes } : { current: VERSION, latest, url };
}
