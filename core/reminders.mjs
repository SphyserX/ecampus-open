// Rappels et nouveautés, d'après la base : seuils choisis, textes, devoirs et épreuves concernés, nouveautés jamais signalées
// deux fois. Le serveur envoie une notification quand un seuil est franchi (server/notify.mjs) ; l'appli Android programme des
// alarmes à l'avance (mobile/local/reminders.mjs).
import { rt } from './runtime.mjs';
import { getMeta, setMeta, CLAIM } from './db.mjs';
import { isMine, myGroups } from './groups.mjs';
import { courseLabels } from './names.mjs';
import { upcomingExams, matchCourse } from './ical.mjs';
import { bulletinNotices, absenceNotices } from './scodoc.mjs';
import { takeChangeNotices } from './timetable-changes.mjs';
import { myAssignments, isOpen, gradedOnly } from './assignments.mjs';
import { myQuizzes } from './quizzes.mjs';
import { myPersonal } from './personal.mjs';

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
// REMINDERS (serveur) ou 3d,1d,3h pour les devoirs, 2d pour les épreuves ; nouveaux devoirs, notes, absences, annonces, messages et
// changements d'emploi du temps activés.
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
    news: saved.news !== false, grades: saved.grades !== false, absences: saved.absences !== false, ann: saved.ann !== false, msg: saved.msg !== false, edt: saved.edt !== false,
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
  const next = { assign: norm(p.assign, 'assign'), exam: norm(p.exam, 'exam'), news: flag('news'), grades: flag('grades'), absences: flag('absences'), ann: flag('ann'), msg: flag('msg'), edt: flag('edt') };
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

// Délai qui reste vraiment au moment où le rappel est lu : un seuil franchi en retard (devoir publié ou déplacé tard, synchro
// espacée) n'annonce pas « dans 3 jours » pour le lendemain.
function lead(t, at, from) {
  if (t.tag.startsWith('j')) return relativeDay(at, from);
  const m = Math.max(1, Math.round((at - from) / 60)), h = Math.round(m / 60);
  if (m < 55) return `dans ${m} minute${m > 1 ? 's' : ''}`;
  if (m >= 180 || Math.abs(m - h * 60) <= 10) return `dans ${h} heure${h > 1 ? 's' : ''}`;
  return `dans ${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')}`;
}

// Devoirs pas encore rendus, tests pas encore terminés, tâches personnelles pas faites et épreuves à venir, avec leurs seuils : { kind, id, at (échéance, fermeture
// ou début), thresholds, title(seuil, moment où le rappel est lu), body, route }. Le natif Android refait la liste des devoirs,
// des tests et des tâches appli fermée, avec les mêmes textes (ReminderPlan.kt).
export async function upcoming(now = nowSec()) {
  const prefs = await getPrefs();
  const label = await courseLabels();
  const out = [];
  const assignThr = parseReminders(prefs.assign.join(','));
  for (const a of await myAssignments(now)) {
    if (!a.listed || !isOpen(a.state) || !(a.duedate > now)) continue;
    out.push({ kind: 'assign', id: a.id, at: a.duedate, thresholds: assignThr, title: (t, from) => `À rendre ${lead(t, a.duedate, from)} : ${a.name}`, body: `${label(a.course_id, a.course_full)} · ${fmtWhen(a.duedate)}`, route: `#/a/${a.id}` });
  }
  for (const q of await myQuizzes(now)) {
    if (!isOpen(q.state) || q.closes <= now) continue;
    out.push({ kind: 'quiz', id: q.cmid, at: q.closes, thresholds: assignThr, title: (t, from) => `Test qui ferme ${lead(t, q.closes, from)} : ${q.name}`, body: [label(q.course_id, q.course_full), fmtWhen(q.closes)].filter(Boolean).join(' · '), route: '#/' });
  }
  for (const p of await myPersonal(now)) {
    if (!isOpen(p.state) || !(p.due > now)) continue;
    out.push({ kind: 'perso', id: p.id, at: p.due, thresholds: assignThr, title: (t, from) => `À faire ${lead(t, p.due, from)} : ${p.title}`, body: [label(p.course_id, p.course_full), fmtWhen(p.due)].filter(Boolean).join(' · '), route: `#/p/${p.id}` });
  }
  const examThr = parseReminders(prefs.exam.join(','));
  for (const e of await upcomingExams(now)) {
    if (e.start <= now) continue;
    const name = e.courseId ? label(e.courseId, e.courseFull) : e.title;
    out.push({ kind: 'exam', id: e.uid, at: e.start, thresholds: examThr, title: (t, from) => `${e.kind} ${lead(t, e.start, from)} : ${name}`, body: [fmtWhen(e.start), e.location].filter(Boolean).join(' · '), route: '#/calendar' });
  }
  return out;
}

// Une alerte « Devoir noté » par note : une nouvelle tentative notée en est une autre (clé aussi écrite par SyncWorker.kt).
export const gradeKey = (assignId, feedback) => `grade:${assignId}:${feedback.attempt}`;

// Changements d'emploi du temps relevés à la dernière lecture du calendrier.
async function timetableNotices(now, enabled, label) {
  const courses = await rt.db.all('SELECT id, fullname FROM courses');
  const name = (e) => { const c = matchCourse(e, courses); return c ? label(c.id, c.fullname) : e.title; };
  return takeChangeNotices(rt.db, { now, enabled, name, when: fmtWhen });
}

// Échéances effectives déplacées depuis la dernière fois, réservées (due_known) avant d'être rendues : une alerte par changement, même
// si une autre synchro (Android, appli fermée) tourne en même temps. Rien n'est noté tant que la prolongation n'a jamais été lue, et la
// première date notée l'est sans alerte. Un devoir masqué garde sa date connue ; un devoir rendu, fait ou qui n'est plus à montrer change sans bruit.
const CHANGE = (old, due) => (!due ? ['Échéance retirée', `plus d'échéance, au lieu du ${fmtWhen(old)}`] : !old ? ['Échéance fixée', fmtWhen(due)]
  : [due > old ? 'Échéance repoussée' : 'Échéance avancée', `${fmtWhen(due)} au lieu de ${fmtWhen(old)}`]);
export async function* movedDeadlines(now = nowSec(), { quiet = false, room = () => true } = {}) {
  const label = await courseLabels();
  for (const a of await myAssignments(now)) {
    const due = a.duedate ?? 0, old = a.due_known;
    if (a.extension == null || a.gone_at || due === old || !room()) continue;
    if (!(await rt.db.run('UPDATE assignments SET due_known = ? WHERE id = ? AND due_known IS ?', due, a.id, old)).changes) continue;
    if (quiet || old == null || !a.listed || !isOpen(a.state) || (due && old && fmtWhen(due) === fmtWhen(old))) continue;
    const [title, what] = CHANGE(old, due);
    yield { key: `date:${a.id}`, title, body: `${a.name} : ${what} · ${label(a.course_id, a.course_full)}`, route: `#/a/${a.id}` };
  }
}

// Tout ce qui est nouveau depuis la dernière fois : changements d'emploi du temps, échéances déplacées, devoirs, annonces, notes et
// absences, sous la forme { key, title, body, route }. Chacun est réservé en base (retiré de la file, due_known ou notif_log) juste avant
// d'être rendu, donc jamais signalé deux fois, même si une autre synchro (Android, appli fermée) tourne en même temps. La première
// fois, tout ce qui existe déjà est noté comme connu, sans alerte. `room` rend faux quand l'appelant ne peut plus rien envoyer : le
// reste, pas encore réservé, sortira au passage suivant.
export async function* freshNotices(now = nowSec(), { room = () => true } = {}) {
  const prefs = await getPrefs();
  const label = await courseLabels();
  yield* await timetableNotices(now, prefs.edt, label);
  const known = new Set((await rt.db.all('SELECT key FROM notif_log')).map((r) => r.key));
  const claim = async (key) => room() && !known.has(key) && (await rt.db.run(CLAIM, key, now)).changes > 0;
  const baseline = await getMeta('notif_baseline');
  const baselineAnn = (await getMeta('notif_baseline_ann')) ?? (rt.options.oneBaseline ? baseline : null);

  for (const a of await rt.db.all('SELECT a.id, a.name, a.course_id, c.fullname FROM assignments a JOIN courses c ON c.id = a.course_id WHERE a.mine = 1 AND a.gone_at IS NULL')) {
    if (await claim(`new:${a.id}`) && baseline && prefs.news) yield { key: `new:${a.id}`, title: 'Nouveau devoir', body: `${a.name} · ${label(a.course_id, a.fullname)}`, route: `#/a/${a.id}` };
  }
  if (!baseline) await setMeta('notif_baseline', now);
  yield* movedDeadlines(now, { quiet: !prefs.news, room });
  const groups = await myGroups(rt.db);
  for (const a of (await rt.db.all('SELECT a.id, a.subject, a.course_id, c.fullname FROM announcements a LEFT JOIN courses c ON c.id = a.course_id')).filter((x) => isMine(x.subject, groups))) {
    if (await claim(`ann:${a.id}`) && baselineAnn && prefs.ann) yield { key: `ann:${a.id}`, title: `Annonce : ${a.subject}`, body: label(a.course_id, a.fullname), route: '#/news' };
  }
  if (!baselineAnn) await setMeta('notif_baseline_ann', now);
  // Le texte ne donne jamais la note : il se lirait sur un écran verrouillé.
  for (const a of await rt.db.all(`SELECT a.id, a.name, a.course_id, c.fullname, s.feedback_json FROM assignments a JOIN courses c ON c.id = a.course_id
    JOIN submissions s ON s.assign_id = a.id WHERE a.mine = 1 AND a.gone_at IS NULL AND s.feedback_json IS NOT NULL`)) {
    const f = JSON.parse(a.feedback_json);
    if (!f?.grade) continue;
    const key = gradeKey(a.id, f);
    if (await claim(key) && baseline && prefs.grades) yield { key, title: 'Devoir noté', body: `${a.name} · ${label(a.course_id, a.fullname)}`, route: `#/a/${a.id}` };
  }
  if (rt.options.bulletinAlerts) yield* bulletinNotices(claim, prefs.grades);
  // Absences : sur Android aussi appli ouverte (Grades.kt fait de même appli fermée, avec le même journal).
  yield* absenceNotices(claim, baseline && prefs.absences);
}
