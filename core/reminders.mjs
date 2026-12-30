// Rappels et nouveautés, d'après la base : seuils choisis, textes, devoirs et épreuves concernés, nouveautés jamais signalées
// deux fois. Le serveur envoie une notification quand un seuil est franchi (server/notify.mjs) ; l'appli Android programme des
// alarmes à l'avance (mobile/local/reminders.mjs).
import { rt } from './runtime.mjs';
import { getMeta, setMeta } from './db.mjs';
import { isMine, myGroups } from './groups.mjs';
import { courseLabels } from './names.mjs';
import { upcomingExams } from './ical.mjs';
import { bulletinNotices, absenceNotices } from './scodoc.mjs';

const nowSec = () => Math.floor(Date.now() / 1000);

// Seuils de rappel, du plus lointain au plus proche : jours (d), heures (h) ou minutes (m).
const UNIT = { d: [86400, 'j'], h: [3600, 'h'], m: [60, 'm'] };
export function parseReminders(spec) {
  const out = [];
  for (const part of String(spec ?? '').split(',')) {
    const m = part.trim().match(/^(\d+)([dhm])$/i);
    if (!m) continue;
    const n = Number(m[1]), [sec, letter] = UNIT[m[2].toLowerCase()];
    if (n <= 0) continue;
    const label = letter === 'j' ? (n === 1 ? 'demain' : `dans ${n} jours`) : letter === 'h' ? `dans ${n} heure${n > 1 ? 's' : ''}` : `dans ${n} minutes`;
    out.push({ tag: `${letter}${n}`, token: `${n}${m[2].toLowerCase()}`, before: n * sec, label });
  }
  return out.sort((a, b) => b.before - a.before);
}

// Réglages de rappels, modifiables dans l'appli (meta « notif_prefs », lue aussi par le natif Android). Sans réglage enregistré :
// REMINDERS (serveur) ou 3d,1d,3h pour les devoirs, 2d pour les épreuves, nouveaux devoirs, notes, absences, annonces et messages activés.
export const PRESETS = { assign: ['7d', '3d', '2d', '1d', '12h', '6h', '3h', '1h'], exam: ['7d', '3d', '2d', '1d', '12h', '3h', '1h'] };
const MAX_LEAD = 60 * 86400;
const DEFAULT = '3d,1d,3h';
export async function getPrefs() {
  let saved = {};
  try { saved = JSON.parse((await getMeta('notif_prefs')) || '{}') ?? {}; } catch { saved = {}; }
  const tokens = (list) => list.map((t) => t.token);
  const chosen = (v, dflt) => tokens(Array.isArray(v) ? parseReminders(v.join(',')) : dflt);
  const fromEnv = parseReminders(rt.env.REMINDERS ?? DEFAULT);
  return {
    assign: chosen(saved.assign, fromEnv.length ? fromEnv : parseReminders(DEFAULT)),
    exam: chosen(saved.exam, parseReminders('2d')),
    news: saved.news !== false, grades: saved.grades !== false, absences: saved.absences !== false, ann: saved.ann !== false, msg: saved.msg !== false,
  };
}
export async function setPrefs(p) {
  const cur = await getPrefs();
  const norm = (v, key) => {
    if (v === undefined) return cur[key];
    if (!Array.isArray(v) || v.length > 12) throw new Error('liste de rappels invalide');
    const parsed = parseReminders(v.join(','));
    if (parsed.length !== v.length || parsed.some((t) => t.before > MAX_LEAD)) throw new Error('rappel invalide (exemples : 3d, 12h, 30m ; 60 jours au plus)');
    return [...new Set(parsed.map((t) => t.token))];
  };
  const flag = (key) => (typeof p[key] === 'boolean' ? p[key] : cur[key]);
  const next = { assign: norm(p.assign, 'assign'), exam: norm(p.exam, 'exam'), news: flag('news'), grades: flag('grades'), absences: flag('absences'), ann: flag('ann'), msg: flag('msg') };
  await setMeta('notif_prefs', JSON.stringify(next));
  return next;
}

const when = new Intl.DateTimeFormat('fr-FR', { timeZone: 'Europe/Paris', weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
export const fmtWhen = (ts) => when.format(new Date(ts * 1000)).replace(':', 'h');
// « dans 2 jours », « demain » ou « aujourd'hui », en jours calendaires à Paris.
const dayKey = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris' });
export function relativeDay(ts, from) {
  const d = Math.round((Date.parse(dayKey.format(new Date(ts * 1000))) - Date.parse(dayKey.format(new Date(from * 1000)))) / 86400000);
  return d <= 0 ? "aujourd'hui" : d === 1 ? 'demain' : `dans ${d} jours`;
}

// Devoirs pas encore rendus et épreuves à venir, avec leurs seuils : { kind, id, at (échéance ou début), thresholds, title(seuil,
// moment où le rappel est lu), body, route }.
export async function upcoming(now = nowSec()) {
  const prefs = await getPrefs();
  const label = await courseLabels();
  const out = [];
  const assignThr = parseReminders(prefs.assign.join(','));
  for (const a of await rt.db.all(`SELECT a.id, a.name, a.duedate, a.course_id, c.fullname, s.status FROM assignments a
    JOIN courses c ON c.id = a.course_id LEFT JOIN submissions s ON s.assign_id = a.id WHERE a.mine = 1 AND a.duedate > ?`, now)) {
    if (a.status === 'submitted') continue; // rendu : plus de rappel
    out.push({ kind: 'assign', id: a.id, at: a.duedate, thresholds: assignThr, title: (t) => `À rendre ${t.label} : ${a.name}`, body: `${label(a.course_id, a.fullname)} · ${fmtWhen(a.duedate)}`, route: `#/a/${a.id}` });
  }
  const examThr = parseReminders(prefs.exam.join(','));
  for (const e of await upcomingExams(now)) {
    if (e.start <= now) continue;
    const name = e.courseId ? label(e.courseId, e.courseFull) : e.title;
    out.push({ kind: 'exam', id: e.uid, at: e.start, thresholds: examThr, title: (t, from) => `${e.kind} ${t.tag.startsWith('j') ? relativeDay(e.start, from) : t.label} : ${name}`, body: [fmtWhen(e.start), e.location].filter(Boolean).join(' · '), route: '#/calendar' });
  }
  return out;
}

// Une alerte « Devoir noté » par note : une nouvelle tentative notée en est une autre (clé aussi écrite par SyncWorker.kt).
export const gradeKey = (assignId, feedback) => `grade:${assignId}:${feedback.attempt}`;

// Annonces, devoirs et notes apparus depuis la dernière fois : { key, title, body, route }. Chacun est réservé (table notif_log) juste avant
// d'être rendu, donc jamais signalé deux fois, même si une autre synchro (Android, appli fermée) tourne en même temps. La première
// fois, tout ce qui existe déjà est noté comme connu, sans alerte.
export async function* freshNotices(now = nowSec()) {
  const prefs = await getPrefs();
  const label = await courseLabels();
  const known = new Set((await rt.db.all('SELECT key FROM notif_log')).map((r) => r.key));
  const claim = async (key) => !known.has(key) && (await rt.db.run('INSERT OR IGNORE INTO notif_log(key, sent_at) VALUES(?,?)', key, now)).changes > 0;
  const baseline = await getMeta('notif_baseline');
  const baselineAnn = (await getMeta('notif_baseline_ann')) ?? (rt.options.oneBaseline ? baseline : null);

  for (const a of await rt.db.all('SELECT a.id, a.name, a.course_id, c.fullname FROM assignments a JOIN courses c ON c.id = a.course_id WHERE a.mine = 1')) {
    if (await claim(`new:${a.id}`) && baseline && prefs.news) yield { key: `new:${a.id}`, title: 'Nouveau devoir', body: `${a.name} · ${label(a.course_id, a.fullname)}`, route: `#/a/${a.id}` };
  }
  if (!baseline) await setMeta('notif_baseline', now);
  const groups = await myGroups(rt.db);
  for (const a of (await rt.db.all('SELECT a.id, a.subject, a.course_id, c.fullname FROM announcements a LEFT JOIN courses c ON c.id = a.course_id')).filter((x) => isMine(x.subject, groups))) {
    if (await claim(`ann:${a.id}`) && baselineAnn && prefs.ann) yield { key: `ann:${a.id}`, title: `Annonce : ${a.subject}`, body: label(a.course_id, a.fullname), route: '#/news' };
  }
  if (!baselineAnn) await setMeta('notif_baseline_ann', now);
  // Le texte ne donne jamais la note : il se lirait sur un écran verrouillé.
  for (const a of await rt.db.all(`SELECT a.id, a.name, a.course_id, c.fullname, s.feedback_json FROM assignments a JOIN courses c ON c.id = a.course_id
    JOIN submissions s ON s.assign_id = a.id WHERE a.mine = 1 AND s.feedback_json IS NOT NULL`)) {
    const f = JSON.parse(a.feedback_json);
    if (!f?.grade) continue;
    const key = gradeKey(a.id, f);
    if (await claim(key) && baseline && prefs.grades) yield { key, title: 'Devoir noté', body: `${a.name} · ${label(a.course_id, a.fullname)}`, route: `#/a/${a.id}` };
  }
  if (rt.options.bulletinAlerts) yield* bulletinNotices(claim, prefs.grades);
  // Absences : sur Android aussi appli ouverte (Grades.kt fait de même appli fermée, avec le même journal).
  yield* absenceNotices(claim, baseline && prefs.absences);
}
