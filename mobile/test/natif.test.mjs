// Le natif Android applique appli fermée les règles du cœur (Deadlines.kt, ReminderPlan.kt). Ici, sans appareil : ses requêtes, lues dans
// le fichier Kotlin, sont jouées sur la vraie base et comparées au cœur ; et les rappels attendus sont écrits dans
// natif-rappels.tsv, que le test JUnit (ReminderPlanTest.kt) relit. Après un changement voulu : UPDATE_NATIF=1 npm test.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { initRuntime, rt } from '../local/runtime.mjs';
import { createDb } from '../../core/db.mjs';
import { ensureSchema } from '../local/schema.mjs';
import { nodeDriver } from '../platform/node.mjs';
import { myAssignments } from '../../core/assignments.mjs';
import { myQuizzes } from '../../core/quizzes.mjs';
import { courseLabels } from '../../core/names.mjs';
import { movedDeadlines, setPrefs } from '../../core/reminders.mjs';
import { planReminders, notifId } from '../local/reminders.mjs';

const kt = readFileSync(new URL('../android/app/src/main/java/io/github/sphyserx/ecampus/Deadlines.kt', import.meta.url), 'utf8');
const FIXTURE = new URL('./natif-rappels.tsv', import.meta.url);
const sqlOf = (name) => { const m = kt.match(new RegExp(`const val ${name} = (?:"""([\\s\\S]*?)"""|"([^"]*)")`)); assert.ok(m, `${name} absent de Deadlines.kt`); return m[1] ?? m[2]; };
const now = 1_800_000_000, D = 86400, H = 3600;

before(async () => {
  const db = createDb(nodeDriver());
  await ensureSchema(db);
  initRuntime({ env: {}, db, net: {} });
  await db.exec(`INSERT INTO courses(id,fullname,enddate) VALUES (1,'2026_Réseaux locaux_(RT1R03)',NULL), (2,'2026_Électronique_(RT1R04)',${now - D}), (3,'2026_Maths_(RT1R05)',${now + D})`);
  await db.exec("INSERT INTO course_alias(course_id,alias) VALUES (3,'Algèbre')");
  const add = (id, course, due, o = {}) => db.run('INSERT INTO assignments(id,cmid,course_id,name,duedate,mine,first_seen,synced_at,extension,gone_at,due_known) VALUES(?,?,?,?,?,?,0,0,?,?,?)',
    id, id + 1000, course, `Devoir ${id}`, due, o.other ? 0 : 1, o.ext ?? 0, o.gone ?? null, 'known' in o ? o.known : due ?? 0);
  await add(1, 1, now + 6 * D);
  await add(2, 1, now - D, { ext: now + 5 * D, known: now - D }); // prolongé
  await add(3, 1, now + 4 * D, { gone: now }); // retiré
  await add(4, 1, now + 4 * D, { gone: now }); // retiré, dépôt préparé
  await add(5, 2, now - 2 * D); // cours terminé, échu
  await add(6, 2, now + 3 * D + H); // cours terminé, à venir
  await add(7, 3, now + 5 * D); // rendu
  await add(8, 3, now + 5 * D); // fait
  await add(9, 3, null, { known: now + D }); // échéance retirée
  await add(10, 3, now + 7 * D, { known: now + 9 * D }); // avancé
  await add(11, 1, now + 7 * D, { other: true });
  await add(12, 3, now + 8 * D, { known: 0 }); // échéance fixée
  await add(13, 3, now + 9 * D, { known: null }); // jamais notée
  await add(14, 3, now + 8 * D + 20, { known: now + 8 * D }); // même minute
  for (const [id, status] of [[1, 'draft'], [7, 'submitted'], [5, 'new']]) await db.run('INSERT INTO submissions(assign_id,status,synced_at) VALUES(?,?,0)', id, status);
  await db.exec("INSERT INTO done_marks(kind,ref,done_at) VALUES ('assign',8,1), ('quiz',72,1), ('quiz',9,1)");
  await db.exec('INSERT INTO pending_deposits(assign_id,created_at,updated_at) VALUES (4,1,1)');
  await db.exec(`INSERT INTO quizzes(cmid,course_id,name,closes,url,todo,synced_at) VALUES (71,1,'QCM',${now + 4 * D},NULL,1,0), (72,1,'Fait',${now + 4 * D},NULL,1,0), (73,1,'Terminé',${now + 4 * D},NULL,0,0), (74,NULL,'Sans cours',${now + 2 * D},NULL,1,0)`);
  await setPrefs({ assign: ['3d', '1d', '3h', '30m'] });
});

test('natif : la requête des devoirs donne ce que donne le cœur', async () => {
  const label = await courseLabels();
  const native = (await rt.db.all(sqlOf('TASKS_SQL'))).map((r) => ({
    id: r.id, name: r.name, due: r.due ?? 0, known: r.due_known, gone: r.gone === 1, end: r.enddate ?? 0, submitted: r.submitted === 1, done: r.done === 1, pending: r.pending === 1, course: r.alias ?? label(null, r.fullname),
  }));
  const core = (await myAssignments(now)).map((a) => ({
    id: a.id, name: a.name, due: a.duedate ?? 0, known: a.due_known, gone: !!a.gone_at, end: a.course_end ?? 0, submitted: a.status === 'submitted', done: !!a.done_at, pending: a.pending, course: label(a.course_id, a.course_full),
  }));
  assert.equal(native.length, 13);
  assert.deepEqual(native, core);
});

test('natif : les requêtes des tests et le journal des échéances valent celles du cœur', async () => {
  const open = (await myQuizzes(now)).filter((q) => q.state !== 'fait').map((q) => q.cmid);
  assert.deepEqual((await rt.db.all(sqlOf('QUIZZES_SQL'))).map((q) => q.cmid).sort(), open.sort());
  await rt.db.tx(function* (t) {
    assert.equal((yield t.run(sqlOf('CLAIM_SQL'), 5, 13, 4)).changes, 0);
    assert.equal((yield t.run(sqlOf('CLAIM_SQL'), 5, 13, null)).changes, 1);
    yield t.run('UPDATE assignments SET due_known = NULL WHERE id = 13');
    yield t.exec("INSERT INTO quizzes(cmid,name,closes,todo,synced_at) VALUES (80,'Vieux',1,0,0), (81,'Vieux fait',1,0,0), (82,'Marqué',1900000000,0,0)");
    yield t.exec("INSERT INTO done_marks VALUES ('quiz',81,1), ('quiz',82,1)");
    yield t.run(sqlOf('DROP_QUIZZES_SQL'), now - 30 * D);
    assert.deepEqual((yield t.all('SELECT cmid FROM quizzes ORDER BY cmid')).map((r) => r.cmid), [71, 72, 74, 82]);
    yield t.exec("DELETE FROM done_marks WHERE ref IN (81, 82)");
    yield t.exec("DELETE FROM quizzes WHERE cmid = 82");
  });
});

// Une ligne par devoir et par test (ce que lit le natif), par rappel et par alerte attendus.
test('natif : rappels et alertes attendus, relus par ReminderPlanTest.kt', async () => {
  const label = await courseLabels();
  const lines = [['now', now], ['seuils', '3d,1d,3h,30m']];
  for (const a of await myAssignments(now)) lines.push(['devoir', a.id, a.name, label(a.course_id, a.course_full), a.duedate ?? 0, a.due_known ?? '', a.extension == null ? 0 : 1, a.gone_at ? 1 : 0, a.course_end ?? 0, a.status === 'submitted' ? 1 : 0, a.done_at ? 1 : 0, a.pending ? 1 : 0]);
  for (const q of (await myQuizzes(now)).filter((x) => x.state !== 'fait')) lines.push(['test', q.cmid, q.name, label(q.course_id, q.course_full), q.closes]);
  for (const r of await planReminders(now)) lines.push(['rappel', r.id, r.at, r.title, r.body, r.route, r.assignId ? 'assignId' : 'quizId', r.assignId ?? r.quizId, r.due, r.pending ? 1 : 0]);
  for await (const n of movedDeadlines(now)) lines.push(['alerte', notifId(n.key), n.title, n.body, n.route]);
  const text = `${lines.map((l) => l.join('\t')).join('\n')}\n`;
  if (process.env.UPDATE_NATIF === '1') writeFileSync(FIXTURE, text);
  assert.equal(text, readFileSync(FIXTURE, 'utf8'));
});
