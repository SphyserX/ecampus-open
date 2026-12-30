// Savoir si une version plus récente est publiée : une requête par jour vers github.com/<dépôt>/releases/latest,
// dont la redirection donne l'étiquette (UPDATE_URL : une adresse qui répond comme l'API des releases).
// Sur le canal dev (Réglages), version.json de la release fixe « web-dev » donne en plus la dernière version de développement,
// et la plus haute des deux est annoncée. Le canal stable ne lit pas ce fichier et n'annonce jamais une version dev.
// Rien de l'utilisateur n'est envoyé (ni cookie, ni identifiant) ; un échec ne gêne jamais l'appli.
import { rt } from '../core/runtime.mjs';
import { parseVersion } from '../core/version.mjs';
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

// « 1.7.0-dev.2 » vient avant « 1.7.0 » : le quatrième nombre d'une stable dépasse celui de toutes ses versions dev.
const STABLE = parseVersion('0.0.0').parts[3];
const parts = (v) => parseVersion(v)?.parts ?? (parseTag(v) && [...parseTag(v), STABLE]);
export function isNewer(latest, current) {
  const a = parts(latest), b = parts(current);
  if (!a || !b) return false;
  for (let i = 0; i < 4; i++) if (a[i] !== b[i]) return a[i] > b[i];
  return false;
}

// ---- Canal ----
// Sans adresse dev à côté de UPDATE_URL (fork), ou recherche coupée : canal stable, sans choix.
export const channelAvailable = () => enabled() && (!rt.env.UPDATE_URL || !!rt.env.UPDATE_DEV_URL);
export const getChannel = () => (channelAvailable() && getMeta('update_channel') === 'dev' ? 'dev' : 'stable');

// Change de canal, oublie ce que l'ancien annonçait et cherche tout de suite.
export async function setChannel(value, now = nowSec()) {
  if (value !== 'stable' && value !== 'dev') throw new Error('Canal de mise à jour inconnu.');
  if (!channelAvailable()) throw new Error('Le choix du canal n\'est pas disponible sur cette installation.');
  setMeta('update_channel', value);
  for (const k of ['update_latest', 'update_url', 'update_checked', 'update_manual', 'update_notes', 'update_notes_for']) rt.sql.prepare('DELETE FROM meta WHERE key = ?').run(k);
  const result = await checkUpdate(now, true);
  return { channel: value, result, update: updateInfo() };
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

// { "version": "X.Y.Z-dev.N" } : le lien est construit ici, jamais lu dans le fichier. GitHub redirige vers le fichier lui-même.
async function fromDev() {
  const from = rt.env.UPDATE_DEV_URL || `https://github.com/${REPO}/releases/download/web-dev/version.json`;
  const res = await fetch(from, { headers: HEADERS, signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (!res.ok) await res.body?.cancel();
  if (res.status === 404) return { none: true }; // aucune version dev publiée
  if (rateLimited(res.status)) return { limited: res.status };
  if (!res.ok) throw new Error(`version.json ${res.status}`);
  const text = await res.text();
  const v = text.length <= 1000 ? parseVersion(JSON.parse(text)?.version) : null;
  if (!v?.dev) throw new Error('version.json inattendu');
  const version = `${v.base}-dev.${v.dev}`;
  const repo = from.match(/^https:\/\/github\.com\/([A-Za-z0-9._-]+\/[A-Za-z0-9._-]+)\//)?.[1] ?? REPO;
  return { version, url: `https://github.com/${repo}/releases/tag/v${version}` };
}

// Rend ok, off, skipped, limited, error, ou busy si le canal a changé entre-temps (le résultat est alors jeté).
async function runCheck(now, force) {
  if (!enabled()) return 'off';
  const last = getMeta('update_checked');
  if (!force && last !== null && Number(last) <= now && now - Number(last) < DAY) return 'skipped'; // une date future (horloge déréglée) ne bloque pas
  const channel = getChannel();
  try {
    const [r, dev] = await Promise.all([rt.env.UPDATE_URL ? fromApi(rt.env.UPDATE_URL) : fromRedirect(), channel === 'dev' ? fromDev() : null]);
    if (getChannel() !== channel) return 'busy';
    const limited = r.limited ?? dev?.limited;
    if (limited) { // quota par adresse IP, partagée sur un Worker : l'essai suivant sort souvent par une autre adresse
      console.warn(`mise à jour : GitHub répond ${limited} (limite de débit), nouvel essai dans une heure`);
      setMeta('update_checked', now - DAY + RETRY);
      return 'limited';
    }
    // version.json est retiré un instant quand une nouvelle version dev le remplace : s'il manque alors qu'une version dev était
    // annoncée, nouvel essai dans l'heure.
    const at = dev?.none && parseVersion(getMeta('update_latest'))?.dev ? now - DAY + RETRY : now;
    if (dev?.version && (!parseTag(r.tag) || isNewer(dev.version, r.tag))) return await announce(dev.version, dev.url, now);
    if (r.none) { // aucune release publiée
      setMeta('update_latest', '');
      setMeta('update_url', '');
      setMeta('update_checked', at);
      return 'ok';
    }
    const v = parseTag(r.tag);
    if (typeof r.tag === 'string' && !v) { // étiquette qui n'est pas une version (préversion, nom libre) : on garde ce qui était annoncé
      console.warn(`mise à jour : étiquette ${JSON.stringify(r.tag.slice(0, 40))} ignorée (seules les étiquettes vX.Y.Z sont annoncées)`);
      setMeta('update_checked', now);
      return 'ok';
    }
    if (!v || typeof r.url !== 'string' || r.url.length > 300 || !RELEASE_URL.test(r.url)) throw new Error('réponse inattendue');
    // GitHub désigne « latest » : l'annonce suit cette release, qui est la dernière créée (publier dans l'ordre croissant).
    return await announce(v.join('.'), r.url, at);
  } catch (e) {
    if (getChannel() !== channel) return 'busy';
    console.warn(`mise à jour : contrôle échoué (${String(e?.message ?? e).slice(0, 80)}), nouvel essai dans une heure`);
    setMeta('update_checked', now - DAY + RETRY);
    return 'error';
  }
}

async function announce(version, url, checked) {
  setMeta('update_latest', version);
  setMeta('update_url', url);
  setMeta('update_checked', checked);
  if (isNewer(version, VERSION)) await fetchNotes(version, url);
  return 'ok';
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

// { latest, url } de la version à installer, sinon null. Une version dev restée en base ne passe pas sur le canal stable.
export function pendingUpdate() {
  const latest = getMeta('update_latest');
  const url = getMeta('update_url');
  if (!(latest && url && isNewer(latest, VERSION))) return null;
  return parseVersion(latest)?.dev && getChannel() !== 'dev' ? null : { latest, url };
}

// { current, latest, url, notes? } quand une version plus récente que la nôtre est publiée, sinon null.
export function updateInfo() {
  const p = enabled() ? pendingUpdate() : null;
  if (!p) return null;
  const { latest, url } = p;
  const notes = getMeta('update_notes_for') === latest ? getMeta('update_notes') : null;
  return notes ? { current: VERSION, latest, url, notes } : { current: VERSION, latest, url };
}
