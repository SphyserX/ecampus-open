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
import { myAssignments, gradeOf } from '../../core/assignments.mjs';
import { myQuizzes } from '../../core/quizzes.mjs';
import { courseLabels } from '../../core/names.mjs';
import { movedDeadlines, setPrefs } from '../../core/reminders.mjs';
import { myPersonal } from '../../core/personal.mjs';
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
  // Notés par le prof : 15 sans dépôt (à venir), 16 commenté seulement, 17 avec un dépôt préparé, 18 échu.
  await add(15, 3, now + 2 * D);
  await add(16, 3, now + 2 * D);
  await add(17, 3, now + 2 * D);
  await add(18, 3, now - 2 * D);
  for (const [id, grade] of [[15, '14,00 / 20,00'], [16, null], [17, 'Acquis'], [18, '08,00 / 20,00']]) {
    await db.run('INSERT INTO submissions(assign_id,status,feedback_json,synced_at) VALUES(?,?,?,0)', id, 'new', JSON.stringify({ grade, date: null, attempt: 0, comment: '<p>Vu</p>', files: [] }));
  }
  // Notés puis rouverts : 19 pas encore repris, 20 brouillon de la nouvelle tentative. 21 : marqué fait, rendu, puis nouveau dépôt préparé.
  await add(19, 3, now + 2 * D);
  await add(20, 3, now + 2 * D);
  await add(21, 3, now + 2 * D);
  for (const [id, status, retry] of [[19, 'reopened', {}], [20, 'draft', { retry: true }]]) await db.run('INSERT INTO submissions(assign_id,status,feedback_json,synced_at) VALUES(?,?,?,0)', id, status, JSON.stringify({ grade: '06,00 / 20,00', date: null, attempt: 0, ...retry, comment: null, files: [] }));
  await db.exec("INSERT INTO submissions(assign_id,status,synced_at) VALUES (21,'submitted',0)");
  await db.exec("INSERT INTO done_marks(kind,ref,done_at) VALUES ('assign',21,1)");
  await db.exec('INSERT INTO pending_deposits(assign_id,keep_json,created_at,updated_at) VALUES (17,\'["a.pdf"]\',1,1), (21,\'["a.pdf"]\',1,1)');
  await db.exec("INSERT INTO done_marks(kind,ref,done_at) VALUES ('assign',8,1), ('quiz',72,1), ('quiz',9,1)");
  await db.exec('INSERT INTO pending_deposits(assign_id,created_at,updated_at) VALUES (4,1,1)');
  await db.exec("INSERT INTO pending_files(assign_id,name,path,size,added_at) VALUES (4,'a.pdf','depots/4/a',1,1)");
  // 22 : rendu, retrait de tous ses fichiers préparé mais pas confirmé : toujours rendu, rien à rappeler.
  await add(22, 3, now + 2 * D);
  await db.exec("INSERT INTO submissions(assign_id,status,synced_at) VALUES (22,'submitted',0)");
  await db.exec('INSERT INTO pending_deposits(assign_id,created_at,updated_at) VALUES (22,1,1)');
  await db.exec(`INSERT INTO quizzes(cmid,course_id,name,closes,url,todo,synced_at) VALUES (71,1,'QCM',${now + 4 * D},NULL,1,0), (72,1,'Fait',${now + 4 * D},NULL,1,0), (73,1,'Terminé',${now + 4 * D},NULL,0,0), (74,NULL,'Sans cours',${now + 2 * D},NULL,1,0)`);
  const task = (id, title, due, course) => db.run('INSERT INTO personal_tasks(id,uid,title,due,course_id,updated_at) VALUES(?,?,?,?,?,0)', id, `uid-${id}`, title, due, course);
  await task(1, 'Relire le chapitre 3', now + 5 * D, 3);
  await task(2, 'Acheter un câble', now + 2 * D + H, null);
  await task(3, 'Déjà faite', now + 4 * D, 1);
  await task(4, 'Passée', now - D, 1);
  await task(5, 'Sans date', null, null);
  await db.exec("INSERT INTO done_marks(kind,ref,done_at) VALUES ('perso',3,1)");
  await setPrefs({ assign: ['3d', '1d', '3h', '30m'] });
});

test('natif : la requête des devoirs donne ce que donne le cœur', async () => {
  const label = await courseLabels();
  const native = (await rt.db.all(sqlOf('TASKS_SQL'))).map((r) => ({
    id: r.id, name: r.name, due: r.due ?? 0, known: r.due_known, gone: r.gone === 1, end: r.enddate ?? 0, submitted: r.status === 'submitted', done: r.done === 1, pending: r.pending === 1, course: r.alias ?? label(null, r.fullname), graded: !['submitted', 'reopened'].includes(r.status) && gradeOf(r) != null && !JSON.parse(r.feedback_json).retry,
  }));
  const core = (await myAssignments(now)).map((a) => ({
    id: a.id, name: a.name, due: a.duedate ?? 0, known: a.due_known, gone: !!a.gone_at, end: a.course_end ?? 0, submitted: a.status === 'submitted', done: !!a.done_at, pending: a.pending, course: label(a.course_id, a.course_full), graded: a.gradedOnly,
  }));
  assert.equal(native.length, 21);
  assert.deepEqual(native, core);
});

test('natif : noté sans dépôt, rendu et sans rappel ; dépôt préparé visible ; commentaire seul rappelé', async () => {
  const all = new Map((await myAssignments(now)).map((a) => [a.id, a]));
  assert.deepEqual([15, 16, 17, 18].map((id) => [all.get(id).state, all.get(id).listed]), [['rendu', true], ['non_rendu', true], ['rendu', true], ['rendu', true]]);
  assert.equal(all.get(17).pending, true);
  const reminded = new Set((await planReminders(now)).map((r) => r.assignId));
  assert.deepEqual([15, 16, 17, 18].map((id) => reminded.has(id)), [false, true, false, false]);
  // Rouverts pour une nouvelle tentative : de nouveau à rendre. Fait, puis rendu, puis nouveau dépôt préparé : rappelé.
  assert.deepEqual([19, 20].map((id) => all.get(id).state), ['non_rendu', 'brouillon']);
  assert.deepEqual([19, 20, 21].map((id) => reminded.has(id)), [true, true, true]);
  assert.deepEqual([all.get(22).pending, reminded.has(22)], [false, false]);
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

test('natif : la requête des tâches personnelles donne ce que donne le cœur', async () => {
  const label = await courseLabels();
  const native = (await rt.db.all(sqlOf('PERSO_SQL'))).map((r) => ({ id: r.id, name: r.title, due: r.due ?? 0, done: r.done === 1, course: r.alias ?? label(null, r.fullname) }));
  const core = (await myPersonal(now)).map((p) => ({ id: p.id, name: p.title, due: p.due ?? 0, done: !!p.done_at, course: label(p.course_id, p.course_full) }));
  assert.equal(native.length, 5);
  assert.deepEqual(native, core);
});

// Une ligne par devoir, par test et par tâche personnelle (ce que lit le natif), par rappel et par alerte attendus.
test('natif : rappels et alertes attendus, relus par ReminderPlanTest.kt', async () => {
  const label = await courseLabels();
  const lines = [['now', now], ['seuils', '3d,1d,3h,30m']];
  for (const a of await myAssignments(now)) lines.push(['devoir', a.id, a.name, label(a.course_id, a.course_full), a.duedate ?? 0, a.due_known ?? '', a.extension == null ? 0 : 1, a.gone_at ? 1 : 0, a.course_end ?? 0, a.status === 'submitted' ? 1 : 0, a.done_at ? 1 : 0, a.pending ? 1 : 0, a.gradedOnly ? 1 : 0]);
  for (const q of (await myQuizzes(now)).filter((x) => x.state !== 'fait')) lines.push(['test', q.cmid, q.name, label(q.course_id, q.course_full), q.closes]);
  for (const p of await myPersonal(now)) lines.push(['perso', p.id, p.title, label(p.course_id, p.course_full), p.due ?? 0, p.done_at ? 1 : 0]);
  for (const r of await planReminders(now)) {
    const ref = ['assignId', 'quizId', 'persoId'].find((k) => r[k]);
    lines.push(['rappel', r.id, r.at, r.title, r.body, r.route, ref, r[ref], r.due, r.pending ? 1 : 0]);
  }
  for await (const n of movedDeadlines(now)) lines.push(['alerte', notifId(n.key), n.title, n.body, n.route]);
  const text = `${lines.map((l) => l.join('\t')).join('\n')}\n`;
  if (process.env.UPDATE_NATIF === '1') writeFileSync(FIXTURE, text);
  assert.equal(text, readFileSync(FIXTURE, 'utf8'));
});
