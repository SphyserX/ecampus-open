// Fichiers d'eCampus disponibles hors ligne. Le téléchargement est fait par la plateforme, en flux, vers le dossier privé
// de l'appli (rt.net.download) ; ici on tient l'index : quels fichiers existent, lesquels sont téléchargés, lesquels ont
// changé sur eCampus depuis (date ou taille différente).
import { rt } from '../../core/runtime.mjs';
import { getMeta, setMeta } from '../../core/db.mjs';
import { isEcampusFile } from '../../core/files.mjs';
import { isMine, myGroups } from '../../core/groups.mjs';

const nowSec = () => Math.floor(Date.now() / 1000);

// Tous les fichiers connus par la synchro : contenus des cours (modules visibles pour mes groupes), pièces jointes,
// fichiers déposés et retours annotés des devoirs. url -> { url, name, size, time, course_id, assign_id }
export async function knownFiles() {
  const out = new Map();
  const add = (f, course_id, assign_id = null) => { if (f?.url && isEcampusFile(f.url)) out.set(f.url, { url: f.url, name: f.name, size: f.size ?? null, time: f.time ?? null, course_id, assign_id }); };
  const g = await myGroups(rt.db);
  for (const r of await rt.db.all('SELECT course_id, json FROM course_contents')) {
    for (const s of JSON.parse(r.json || '[]')) for (const m of s.modules) if (isMine(m.name, g)) for (const f of m.files) add(f, r.course_id);
  }
  for (const a of await rt.db.all('SELECT a.id, a.course_id, a.attachments_json, s.files_json, s.feedback_json FROM assignments a LEFT JOIN submissions s ON s.assign_id = a.id WHERE a.mine = 1')) {
    for (const f of JSON.parse(a.attachments_json || '[]')) add(f, a.course_id, a.id);
    for (const f of JSON.parse(a.files_json || '[]')) add(f, a.course_id, a.id);
    for (const f of JSON.parse(a.feedback_json || 'null')?.files ?? []) add(f, a.course_id, a.id);
  }
  return out;
}

// État hors ligne d'un fichier : null (pas téléchargé), 'ok', ou 'modified' (changé sur eCampus depuis le téléchargement).
export function offlineState(row, known) {
  if (!row) return null;
  if (!known) return 'ok';
  const changedTime = known.time && row.remote_time && known.time > row.remote_time;
  const changedSize = known.size != null && row.remote_size != null && known.size !== row.remote_size;
  return changedTime || changedSize ? 'modified' : 'ok';
}

export const offlineRows = async () => new Map((await rt.db.all('SELECT * FROM offline_files')).map((r) => [r.url, r]));

// Ajoute à des fichiers prêts pour l'écran (`shown`, format de withProxy) leur état hors ligne et, pour les images téléchargées, une
// adresse locale affichable (miniature). `files` : les mêmes, avec leur adresse d'origine.
export function annotate(shown, files, rows, known) {
  return shown.map((f, i) => {
    const raw = f.url ? files[i].url : null;
    const row = raw ? rows.get(raw) : null;
    return { ...f, offline: offlineState(row, known?.get(raw)), local: row && rt.net.localUrl ? rt.net.localUrl(row.path) : null };
  });
}

export const wifiOnly = async () => (await getMeta('files_wifi_only')) !== '0';
export const setWifiOnly = (on) => setMeta('files_wifi_only', on ? '1' : '0');

// Chemin local : un dossier par cours (ou « divers »), nom du fichier préfixé d'une empreinte de l'adresse (deux fichiers
// de même nom ne se marchent pas dessus). Seuls lettres, chiffres, points, tirets et soulignés sont gardés.
function pathFor(url, name, courseId) {
  let h = 0;
  for (const ch of url) h = (Math.imul(h, 31) + ch.charCodeAt(0)) >>> 0;
  const safe = String(name || 'fichier').normalize('NFKD').replace(/[^\w.-]+/g, '_').replace(/^\.+/, '').slice(-120) || 'fichier';
  return `fichiers/${courseId ?? 'divers'}/${h.toString(16).padStart(8, '0')}-${safe}`;
}

export class OfflineError extends Error {
  constructor(message, code) { super(message); this.code = code; }
}

// Télécharge un fichier connu (ou le retélécharge s'il a changé). `force` passe outre « Wi-Fi seulement ».
export async function fetchFile(url, { force = false } = {}) {
  if (!isEcampusFile(url)) throw new OfflineError('Adresse refusée.', 'site');
  const known = (await knownFiles()).get(url);
  const row = (await offlineRows()).get(url);
  if (row && offlineState(row, known) === 'ok' && await rt.net.fileExists(row.path)) return { path: row.path, name: row.name, cached: true };
  const net = await rt.net.network();
  if (!net.connected) {
    if (row) return { path: row.path, name: row.name, cached: true, stale: true };
    throw new OfflineError('Pas de réseau, et ce fichier n\'a pas encore été téléchargé.', 'offline');
  }
  if (net.metered && !force && await wifiOnly()) throw new OfflineError('Téléchargement en Wi-Fi seulement (réglable dans Réglages).', 'metered');
  const name = known?.name ?? new URL(url).pathname.split('/').pop();
  const path = row?.path ?? pathFor(url, name, known?.course_id);
  const res = await rt.net.download(url, path);
  await rt.db.run(`INSERT INTO offline_files(url,name,path,size,remote_time,remote_size,course_id,assign_id,downloaded_at) VALUES(?,?,?,?,?,?,?,?,?)
    ON CONFLICT(url) DO UPDATE SET name=excluded.name, path=excluded.path, size=excluded.size, remote_time=excluded.remote_time,
      remote_size=excluded.remote_size, course_id=excluded.course_id, assign_id=excluded.assign_id, downloaded_at=excluded.downloaded_at`,
  url, name, path, res.size, known?.time ?? null, known?.size ?? res.size, known?.course_id ?? null, known?.assign_id ?? null, nowSec());
  return { path, name, cached: false };
}

// Téléchargement de tout un cours, fichier par fichier, en tâche de fond. Un seul à la fois ; l'état se lit avec courseState.
const runs = new Map();
export async function courseFiles(courseId) {
  return [...(await knownFiles()).values()].filter((f) => f.course_id === courseId);
}
export async function courseState(courseId) {
  const files = await courseFiles(courseId);
  const rows = await offlineRows();
  const known = await knownFiles();
  let downloaded = 0, modified = 0, bytes = 0;
  for (const f of files) {
    const st = offlineState(rows.get(f.url), known.get(f.url));
    if (st) { downloaded++; bytes += rows.get(f.url).size; }
    if (st === 'modified') modified++;
  }
  const run = runs.get(courseId);
  return { total: files.length, downloaded, modified, bytes, running: !!run?.running, done: run?.done ?? 0, error: run?.error ?? null };
}
export function startCourse(courseId, { force = false } = {}) {
  if (runs.get(courseId)?.running) return false;
  const run = { running: true, done: 0, error: null };
  runs.set(courseId, run);
  (async () => {
    for (const f of await courseFiles(courseId)) {
      try { await fetchFile(f.url, { force }); run.done++; } catch (e) {
        run.error = e.message;
        if (['offline', 'metered', 'notoken'].includes(e.code)) break;
      }
    }
  })().finally(() => { run.running = false; rt.onSync?.('fichiers'); });
  return true;
}

export async function deleteFiles(courseId = null) {
  const rows = courseId == null ? await rt.db.all('SELECT path FROM offline_files') : await rt.db.all('SELECT path FROM offline_files WHERE course_id = ?', courseId);
  for (const r of rows) await rt.net.deleteFile(r.path).catch(() => {});
  if (courseId == null) await rt.db.exec('DELETE FROM offline_files'); else await rt.db.run('DELETE FROM offline_files WHERE course_id = ?', courseId);
  return rows.length;
}

export async function usage() {
  const r = await rt.db.get('SELECT COUNT(*) n, COALESCE(SUM(size), 0) bytes FROM offline_files');
  return { count: r.n, bytes: r.bytes, wifiOnly: await wifiOnly() };
}
