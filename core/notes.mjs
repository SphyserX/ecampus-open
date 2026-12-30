// Notes personnelles, noms de matières choisis et tâches personnelles : export et import en JSON, au même format sur le web et sur Android. Le fichier
// garde le nom du devoir et du cours pour rester lisible, mais l'import se fait sur les identifiants. Pour un même devoir, la note
// la plus récente l'emporte ; un nom de matière déjà choisi ici reste (il n'a pas de date). Une tâche est reconnue à son `uid` :
// la version la plus récente l'emporte, « fait » compris. Versions du fichier : 1 (notes), 2 (noms de matières), 3 (tâches).
// Le fichier vient de l'extérieur : chaque entrée est vérifiée, une entrée invalide est ignorée.
import { rt } from './runtime.mjs';
import { cleanAlias } from './names.mjs';
import { cleanTitle, isUid, validDue } from './personal.mjs';

export const NOTES_FORMAT = 'ecampus-notes';
const MAX_NOTES = 5000;
const MAX_ALIASES = 500;
const MAX_TASKS = 5000;

export async function exportNotes() {
  const rows = await rt.db.all(`SELECT n.assign_id, n.body, n.updated_at, a.name, c.fullname AS course FROM notes n
    LEFT JOIN assignments a ON a.id = n.assign_id LEFT JOIN courses c ON c.id = a.course_id WHERE n.body != '' ORDER BY n.updated_at DESC`);
  const aliases = await rt.db.all('SELECT x.course_id, x.alias, c.fullname AS course FROM course_alias x LEFT JOIN courses c ON c.id = x.course_id ORDER BY x.course_id');
  const tasks = await rt.db.all(`SELECT p.uid, p.title, p.due, p.course_id, p.updated_at, m.done_at, c.fullname AS course FROM personal_tasks p
    LEFT JOIN courses c ON c.id = p.course_id LEFT JOIN done_marks m ON m.kind = 'perso' AND m.ref = p.id ORDER BY p.id`);
  return {
    format: NOTES_FORMAT, version: 3, exported_at: new Date().toISOString(),
    notes: rows.map((r) => ({ assign_id: r.assign_id, devoir: r.name ?? null, cours: r.course ?? null, body: r.body, updated_at: r.updated_at })),
    aliases: aliases.map((r) => ({ course_id: r.course_id, cours: r.course ?? null, alias: r.alias })),
    tasks: tasks.map((r) => ({ uid: r.uid, title: r.title, due: r.due, course_id: r.course_id, cours: r.course ?? null, updated_at: r.updated_at, done_at: r.done_at ?? null })),
  };
}

const isId = (v) => Number.isSafeInteger(v) && v > 0;

export async function importNotes(data) {
  if (data?.format !== NOTES_FORMAT || !Array.isArray(data.notes)) throw new Error('Ce fichier n\'est pas un export de notes de l\'appli.');
  const aliases = Array.isArray(data.aliases) ? data.aliases : []; // absent des exports d'avant la version 2
  const tasks = Array.isArray(data.tasks) ? data.tasks : []; // absent des exports d'avant la version 3
  if (data.notes.length > MAX_NOTES || aliases.length > MAX_ALIASES || tasks.length > MAX_TASKS) throw new Error('Ce fichier contient trop d\'entrées pour un export de l\'appli.');
  // Une date dans le futur l'emporterait sur toutes les notes écrites ensuite.
  const latest = Math.floor(Date.now() / 1000) + 86400;
  const stamp = (v) => (Number.isFinite(v) ? Math.min(Math.max(0, Math.trunc(v)), latest) : 0);
  let added = 0, replaced = 0, kept = 0, renamed = 0, taken = 0;
  await rt.db.tx(function* (t) {
    for (const n of data.notes) {
      if (!isId(n?.assign_id) || typeof n.body !== 'string' || !n.body) continue;
      const id = n.assign_id, body = n.body.slice(0, 20000), at = stamp(n.updated_at);
      const cur = yield t.get('SELECT body, updated_at FROM notes WHERE assign_id = ?', id);
      if (cur && (cur.updated_at >= at || cur.body === body)) { kept++; continue; }
      yield t.run('INSERT INTO notes(assign_id, body, updated_at) VALUES(?,?,?) ON CONFLICT(assign_id) DO UPDATE SET body=excluded.body, updated_at=excluded.updated_at', id, body, at);
      if (cur) replaced++; else added++;
    }
    for (const a of aliases) {
      const alias = typeof a?.alias === 'string' ? cleanAlias(a.alias) : '';
      if (!isId(a?.course_id) || !alias) continue;
      renamed += (yield t.run('INSERT OR IGNORE INTO course_alias(course_id, alias) VALUES(?,?)', a.course_id, alias)).changes;
    }
    for (const x of tasks) {
      const title = cleanTitle(x?.title);
      if (!title || !isUid(x.uid)) continue;
      const at = stamp(x.updated_at);
      const cur = yield t.get('SELECT updated_at FROM personal_tasks WHERE uid = ?', x.uid);
      if (cur && cur.updated_at >= at) continue;
      yield t.run(`INSERT INTO personal_tasks(uid,title,due,course_id,updated_at) VALUES(?,?,?,?,?)
        ON CONFLICT(uid) DO UPDATE SET title=excluded.title, due=excluded.due, course_id=excluded.course_id, updated_at=excluded.updated_at`,
      x.uid, title, validDue(x.due) ? x.due : null, isId(x.course_id) ? x.course_id : null, at);
      const { id } = yield t.get('SELECT id FROM personal_tasks WHERE uid = ?', x.uid);
      yield t.run("DELETE FROM done_marks WHERE kind = 'perso' AND ref = ?", id);
      if (isId(x.done_at)) yield t.run("INSERT INTO done_marks(kind, ref, done_at) VALUES('perso', ?, ?)", id, stamp(x.done_at));
      taken++;
    }
  });
  return { added, replaced, kept, aliases: renamed, tasks: taken };
}
