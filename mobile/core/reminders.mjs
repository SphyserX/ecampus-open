// Rappels locaux : calculés ici à partir de la base, programmés par la plateforme (alarmes Android, qui survivent au
// redémarrage du téléphone). Après chaque synchro, toute la programmation est refaite : un devoir rendu, déplacé ou
// supprimé perd ses anciens rappels. Les nouveautés (nouveau devoir, annonce) sont montrées tout de suite.
import { rt } from './runtime.mjs';
import { getMeta, setMeta } from './db.mjs';
import { isMine, myGroups } from './groups.mjs';
import { courseLabels } from './names.mjs';
import { upcomingExams } from './ical.mjs';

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

export const PRESETS = { assign: ['7d', '3d', '2d', '1d', '12h', '6h', '3h', '1h'], exam: ['7d', '3d', '2d', '1d', '12h', '3h', '1h'] };
const MAX_LEAD = 60 * 86400;
// Au plus tant de rappels programmés à la fois (Android limite le nombre d'alarmes d'une appli) : les plus proches.
export const MAX_SCHEDULED = 64;

export async function getPrefs() {
  let saved = {};
  try { saved = JSON.parse((await getMeta('notif_prefs')) || '{}') ?? {}; } catch { saved = {}; }
  const tokens = (v, dflt) => (Array.isArray(v) ? parseReminders(v.join(',')).map((t) => t.token) : dflt);
  return { assign: tokens(saved.assign, ['3d', '1d', '3h']), exam: tokens(saved.exam, ['2d']), news: saved.news !== false, ann: saved.ann !== false, msg: saved.msg !== false };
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
  const next = { assign: norm(p.assign, 'assign'), exam: norm(p.exam, 'exam'), news: typeof p.news === 'boolean' ? p.news : cur.news, ann: typeof p.ann === 'boolean' ? p.ann : cur.ann, msg: typeof p.msg === 'boolean' ? p.msg : cur.msg };
  await setMeta('notif_prefs', JSON.stringify(next));
  return next;
}

// Identifiant numérique stable d'une notification (Android en veut un entier positif sur 31 bits).
export function notifId(key) {
  let h = 2166136261;
  for (const ch of key) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
  return (h >>> 1) || 1;
}

const when = new Intl.DateTimeFormat('fr-FR', { timeZone: 'Europe/Paris', weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
const fmt = (ts) => when.format(new Date(ts * 1000)).replace(':', 'h');
const dayKey = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris' });
export function relativeDay(ts, from) {
  const d = Math.round((Date.parse(dayKey.format(new Date(ts * 1000))) - Date.parse(dayKey.format(new Date(from * 1000)))) / 86400000);
  return d <= 0 ? "aujourd'hui" : d === 1 ? 'demain' : `dans ${d} jours`;
}

// Tous les rappels à venir : { id, at (s), title, body, route }. Devoirs non rendus et DS / soutenances, chaque seuil choisi.
export async function planReminders(now = Math.floor(Date.now() / 1000)) {
  const prefs = await getPrefs();
  const out = [];
  const rows = await rt.db.all(`SELECT a.id, a.name, a.duedate, a.course_id, c.fullname, s.status FROM assignments a
    JOIN courses c ON c.id = a.course_id LEFT JOIN submissions s ON s.assign_id = a.id WHERE a.mine = 1 AND a.duedate > ?`, now);
  const assignThr = parseReminders(prefs.assign.join(','));
  const label = await courseLabels();
  for (const a of rows) {
    if (a.status === 'submitted') continue;
    const course = label(a.course_id, a.fullname);
    for (const t of assignThr) {
      const at = a.duedate - t.before;
      if (at <= now) continue;
      out.push({ id: notifId(`due:${a.id}:${a.duedate}:${t.tag}`), at, title: `À rendre ${t.label} : ${a.name}`, body: `${course} · ${fmt(a.duedate)}`, route: `#/a/${a.id}`, assignId: a.id });
    }
  }
  const examThr = parseReminders(prefs.exam.join(','));
  for (const e of await upcomingExams(now)) {
    if (e.start <= now) continue;
    const name = e.courseId ? label(e.courseId, e.courseFull) : e.title;
    for (const t of examThr) {
      const at = e.start - t.before;
      if (at <= now) continue;
      const lead = t.tag.startsWith('j') ? relativeDay(e.start, at) : t.label;
      out.push({ id: notifId(`exam:${e.uid}:${e.start}:${t.tag}`), at, title: `${e.kind} ${lead} : ${name}`, body: [fmt(e.start), e.location].filter(Boolean).join(' · '), route: '#/calendar' });
    }
  }
  // Dépôt préparé mais pas envoyé : rappels fixes la veille, 3 h et 1 h avant l'échéance, quels que soient les réglages.
  for (const a of await rt.db.all('SELECT a.id, a.name, a.duedate FROM pending_deposits p JOIN assignments a ON a.id = p.assign_id WHERE a.duedate > ?', now)) {
    for (const t of parseReminders('1d,3h,1h')) {
      const at = a.duedate - t.before;
      if (at > now) out.push({ id: notifId(`pending:${a.id}:${a.duedate}:${t.tag}`), at, title: `PAS ENCORE RENDU : ${a.name}`, body: `Ton dépôt est préparé sur le téléphone mais n'est pas envoyé. Échéance ${fmt(a.duedate)}.`, route: `#/a/${a.id}`, assignId: a.id, pending: true });
    }
  }
  return out.sort((x, y) => x.at - y.at).slice(0, MAX_SCHEDULED);
}

// Nouveautés depuis la dernière synchro (nouveau devoir, annonce) : à montrer tout de suite. La première fois, tout ce
// qui existe déjà est marqué connu sans alerte. Chaque nouveauté n'est montrée qu'une fois (table notif_log).
export async function freshNotices(now = Math.floor(Date.now() / 1000)) {
  const prefs = await getPrefs();
  const first = !(await getMeta('notif_baseline'));
  const out = [];
  const label = await courseLabels();
  // Les nouveautés déjà connues sont écartées d'après une seule lecture ; les autres sont réservées une à une (INSERT OR
  // IGNORE), la synchro appli fermée pouvant réserver la même en même temps.
  const known = new Set((await rt.db.all('SELECT key FROM notif_log')).map((r) => r.key));
  const claim = async (key) => !known.has(key) && (await rt.db.run('INSERT OR IGNORE INTO notif_log(key, sent_at) VALUES(?,?)', key, now)).changes > 0;
  for (const a of await rt.db.all('SELECT a.id, a.name, a.course_id, c.fullname FROM assignments a JOIN courses c ON c.id = a.course_id WHERE a.mine = 1')) {
    if (await claim(`new:${a.id}`) && !first && prefs.news) out.push({ id: notifId(`new:${a.id}`), title: 'Nouveau devoir', body: `${a.name} · ${label(a.course_id, a.fullname)}`, route: `#/a/${a.id}` });
  }
  const g = await myGroups(rt.db);
  for (const a of (await rt.db.all('SELECT a.id, a.subject, a.course_id, c.fullname FROM announcements a LEFT JOIN courses c ON c.id = a.course_id')).filter((x) => isMine(x.subject, g))) {
    if (await claim(`ann:${a.id}`) && !first && prefs.ann) out.push({ id: notifId(`ann:${a.id}`), title: `Annonce : ${a.subject}`, body: label(a.course_id, a.fullname), route: '#/news' });
  }
  if (first) await setMeta('notif_baseline', now);
  return out;
}

// Refait toute la programmation et montre les nouveautés. Sans plateforme de notifications (tests), rend le plan seulement.
export async function refreshReminders(now = Math.floor(Date.now() / 1000)) {
  const plan = await planReminders(now);
  const notices = await freshNotices(now);
  if (rt.notify) {
    const before = JSON.parse((await getMeta('reminder_ids')) || '[]');
    await rt.notify.cancel(before);
    await rt.notify.schedule(plan);
    await rt.notify.show(notices);
    await setMeta('reminder_ids', JSON.stringify(plan.map((r) => r.id)));
  }
  return { scheduled: plan.length, notices: notices.length, plan, shown: notices };
}

// Jeton refusé : une seule alerte par épisode, remise à zéro quand une synchro réussit.
export async function tokenExpiredNotice() {
  if ((await getMeta('token_alert')) === '1') return;
  await setMeta('token_alert', '1');
  await rt.notify?.show([{ id: notifId('token'), title: 'Session eCampus expirée', body: 'Tes données restent lisibles. Ouvre l\'appli pour te reconnecter.', route: '#/' }]);
}
export const clearTokenNotice = () => setMeta('token_alert', '0');
