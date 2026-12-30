// Tests (quiz) qui ferment et que l'étudiant n'a pas terminés. Source : les évènements « à action » du calendrier de Moodle
// (core_calendar_get_action_events_by_timesort, offerte au service mobile), un seul appel pour tous les cours. Le module quiz n'y laisse
// un test que tant qu'il est ouvert, sans tentative terminée ni achèvement (mod_quiz_core_calendar_provide_event_action), avec les
// dates propres à l'étudiant ou à son groupe. Le natif Android fait la même lecture appli fermée (Deadlines.kt).
import { rt } from './runtime.mjs';
import { call } from './moodle.mjs';
import { isMine, myGroups } from './groups.mjs';

const AHEAD = 60 * 86400; // aussi loin que le rappel le plus lointain
const PAGE = 50; // maximum accepté par Moodle
const MAX_PAGES = 4;
const KEEP = 30 * 86400;

export const cmidOf = (url) => Number(url?.match(/[?&]id=(\d+)/)?.[1]) || null;

// Lit une page et l'ajoute à `found` (noms tels que Moodle les donne, entités comprises). Rend { after } s'il en reste, sinon { complete } : faux quand la lecture s'arrête avant la fin.
export async function readQuizzes(found, now, after = 0, page = 1) {
  const r = await call('core_calendar_get_action_events_by_timesort', { timesortfrom: now, timesortto: now + AHEAD, limitnum: PAGE, ...(after ? { aftereventid: after } : {}) });
  for (const e of r.events) {
    if (e.modulename !== 'quiz' || e.eventtype !== 'close') continue;
    const cmid = cmidOf(e.url) ?? e.instance;
    if (cmid) found.push({ cmid, course: e.course?.id ?? null, name: e.activityname || e.name, closes: e.timestart, url: e.url || null });
  }
  if (r.events.length < PAGE) return { complete: true };
  return page < MAX_PAGES ? { after: r.lastid ?? r.events.at(-1).id } : { complete: false };
}

// Un test absent d'une lecture complète est terminé ou retiré : il n'est plus à faire. Sa ligne reste s'il a été marqué fait.
export async function saveQuizzes(found, now, complete) {
  await rt.db.tx(function* (t) {
    if (complete) yield t.run('UPDATE quizzes SET todo = 0');
    for (const q of found) {
      yield t.run(`INSERT INTO quizzes(cmid,course_id,name,closes,url,todo,synced_at) VALUES(?,?,?,?,?,1,?)
        ON CONFLICT(cmid) DO UPDATE SET course_id=excluded.course_id, name=excluded.name, closes=excluded.closes, url=excluded.url, todo=1, synced_at=excluded.synced_at`,
      q.cmid, q.course, q.name, q.closes, q.url, now);
    }
    yield t.run("DELETE FROM quizzes WHERE todo = 0 AND (closes < ? OR cmid NOT IN (SELECT ref FROM done_marks WHERE kind = 'quiz'))", now - KEEP);
  });
}

// Tests à montrer : ceux qui restent à faire, et ceux que l'utilisateur a marqués faits (`state` : « non_rendu » ou « fait »).
export async function myQuizzes(now) {
  const g = await myGroups(rt.db);
  const rows = await rt.db.all("SELECT q.*, c.fullname AS course_full, m.done_at FROM quizzes q LEFT JOIN courses c ON c.id = q.course_id LEFT JOIN done_marks m ON m.kind = 'quiz' AND m.ref = q.cmid ORDER BY q.closes");
  return rows.filter((q) => isMine(q.name, g) && (q.done_at ? q.closes > now - KEEP : q.todo && q.closes > now))
    .map((q) => ({ ...q, state: q.done_at ? 'fait' : 'non_rendu' }));
}
