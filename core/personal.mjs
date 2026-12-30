// Tâches personnelles : ajoutées par l'utilisateur à côté des devoirs d'eCampus, gardées dans l'appli (table personal_tasks).
// Rien n'est envoyé à eCampus et la synchro n'y touche jamais. « Fait » passe par core/done.mjs (genre « perso »). Le natif
// Android les lit appli fermée avec les mêmes règles (Deadlines.kt, ReminderPlan.kt).
import { rt } from './runtime.mjs';
import { stateOf, OLD } from './assignments.mjs';
import { parisToEpoch } from './ical.mjs';
import { newUid } from './uid.mjs';

export const MAX_TITLE = 200;
const MAX_DUE = 4102444800; // 2100-01-01
const END_OF_DAY = [23, 59];

export const cleanTitle = (s) => (typeof s === 'string' ? s.replace(/\s+/g, ' ').trim().slice(0, MAX_TITLE) : '');
export const isUid = (s) => typeof s === 'string' && /^[\w-]{8,64}$/.test(s);
export const validDue = (v) => Number.isSafeInteger(v) && v > 0 && v < MAX_DUE;

// Échéance d'après les champs saisis, à l'heure de Paris. Sans date : null ; sans heure : la fin de la journée.
export function dueOf(date, time) {
  if (!date) {
    if (time) throw new Error('Ajoute une date, ou efface l\'heure.');
    return null;
  }
  const d = String(date).match(/^(20\d\d)-(\d\d)-(\d\d)$/);
  const day = d && new Date(Date.UTC(+d[1], +d[2] - 1, +d[3]));
  if (!day || day.getUTCMonth() !== +d[2] - 1 || day.getUTCDate() !== +d[3]) throw new Error('Date impossible.');
  const t = time ? String(time).match(/^([01]\d|2[0-3]):([0-5]\d)$/) : ['', ...END_OF_DAY];
  if (!t) throw new Error('Heure impossible.');
  return parisToEpoch(+d[1], +d[2], +d[3], +t[1], +t[2], 0);
}

// Saisie de la feuille : { title, date, time, courseId }. Lève une erreur avec un message montrable tel quel.
function read(input) {
  const title = cleanTitle(input?.title);
  if (!title) throw new Error('Écris un titre.');
  const courseId = Number.isSafeInteger(input.courseId) && input.courseId > 0 ? input.courseId : null;
  return { title, due: dueOf(input.date, input.time), courseId };
}

// Ajoute une tâche et rend son numéro. `uid` vient de l'écran : un envoi répété (réponse perdue) ne la crée pas deux fois.
export async function addPersonal(input, now = Math.floor(Date.now() / 1000)) {
  const t = read(input);
  const uid = isUid(input.uid) ? input.uid : newUid();
  await rt.db.run(`INSERT INTO personal_tasks(uid,title,due,course_id,updated_at) VALUES(?,?,?,?,?)
    ON CONFLICT(uid) DO UPDATE SET title=excluded.title, due=excluded.due, course_id=excluded.course_id, updated_at=excluded.updated_at`, uid, t.title, t.due, t.courseId, now);
  return (await rt.db.get('SELECT id FROM personal_tasks WHERE uid = ?', uid)).id;
}

// Rend false si la tâche n'existe plus.
export async function editPersonal(id, input, now = Math.floor(Date.now() / 1000)) {
  const t = read(input);
  return (await rt.db.run('UPDATE personal_tasks SET title = ?, due = ?, course_id = ?, updated_at = ? WHERE id = ?', t.title, t.due, t.courseId, now, id)).changes > 0;
}

export async function deletePersonal(id) {
  return rt.db.tx(function* (t) {
    yield t.run("DELETE FROM done_marks WHERE kind = 'perso' AND ref = ?", id);
    return (yield t.run('DELETE FROM personal_tasks WHERE id = ?', id)).changes > 0;
  });
}

// Toutes les tâches, avec `duedate`, `state` (« non_rendu », « retard » ou « fait ») et `old`, comme les devoirs.
export async function myPersonal(now) {
  const rows = await rt.db.all(`SELECT p.id, p.uid, p.title, p.due, p.course_id, p.updated_at, c.fullname AS course_full, m.done_at
    FROM personal_tasks p LEFT JOIN courses c ON c.id = p.course_id LEFT JOIN done_marks m ON m.kind = 'perso' AND m.ref = p.id
    ORDER BY p.due, p.id`);
  return rows.map((r) => {
    const state = stateOf({ done_at: r.done_at, duedate: r.due }, now);
    return { ...r, duedate: r.due, state, old: state === 'retard' && r.due < now - OLD };
  });
}

// Dans « À rendre » : tout ce qui reste à faire, et ce qui a été fait ou devait l'être dans les 30 derniers jours.
export const isShown = (t, now) => t.state !== 'fait' || Math.max(t.done_at, t.due ?? 0) > now - OLD;
