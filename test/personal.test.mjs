// Tâches personnelles (core/personal.mjs), par les routes du web : ajout, modification, suppression, « fait », retard, rappels,
// agenda, export et import.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { freshRuntime } from './helpers.mjs';
import { createApp } from '../server/app.mjs';
import { upcoming } from '../core/reminders.mjs';
import { addSubscription, runNotifications, setTransport } from '../server/notify.mjs';

const D = 86400;
const now = () => Math.floor(Date.now() / 1000);
let rt, app;
beforeEach(() => {
  rt = freshRuntime();
  rt.sql.prepare("INSERT INTO courses(id,fullname) VALUES(1,'2026_Réseaux_(RT1R03)')").run();
  app = createApp();
});

const call = async (method, path, body) => {
  const r = await app.request(`http://localhost${path}`, { method, headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: r.status, ...(await r.json()) };
};
const get = async (path) => (await app.request(`http://localhost${path}`)).json();
const add = async (task) => { const r = await call('POST', '/api/tasks', task); assert.equal(r.status, 200, JSON.stringify(r)); return r.id; };
const listed = async () => (await get('/api/overview')).personal;
const rows = () => rt.sql.prepare('SELECT uid, title, due, course_id FROM personal_tasks ORDER BY title').all().map((r) => ({ ...r }));
const count = (table) => rt.sql.prepare(`SELECT COUNT(*) n FROM ${table}`).get().n;
// Date et heure de Paris d'un instant, comme les champs de la feuille.
const paris = (ts) => {
  const s = new Intl.DateTimeFormat('fr-CA', { timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(ts * 1000));
  const g = Object.fromEntries(s.map((p) => [p.type, p.value]));
  return { date: `${g.year}-${g.month}-${g.day}`, time: `${g.hour}:${g.minute}` };
};
// Tâche dont l'échéance tombe à `ts`, à la minute près.
const at = (title, ts, more = {}) => ({ title, ...paris(ts), ...more });

test('ajout : titre nettoyé, matière et date facultatives, sans heure l’échéance est la fin de la journée à Paris', async () => {
  await add({ title: '  Relire   le chapitre 3 ', date: '2027-01-15', courseId: 1 });
  await add({ title: 'Été', date: '2027-07-14', time: '' });
  await add({ title: 'Avec heure', date: '2027-03-28', time: '14:30' });
  await add({ title: 'Acheter un câble' });
  const got = Object.fromEntries((await listed()).map((t) => [t.name, t]));
  assert.equal(got['Relire le chapitre 3'].duedate, Date.parse('2027-01-15T23:59:00+01:00') / 1000);
  assert.equal(got['Relire le chapitre 3'].courseId, 1);
  assert.equal(got['Été'].duedate, Date.parse('2027-07-14T23:59:00+02:00') / 1000);
  assert.equal(got['Avec heure'].duedate, Date.parse('2027-03-28T14:30:00+02:00') / 1000, 'jour du changement d’heure');
  assert.equal(got['Acheter un câble'].duedate, null);
  assert.equal(got['Acheter un câble'].courseId, null);
  assert.equal(got['Acheter un câble'].state, 'non_rendu');
  assert.match(got['Été'].id, /^p-\d+$/);
});

test('saisie refusée : message en français, rien n’est enregistré', async () => {
  for (const [task, message] of [
    [{ title: '' }, /titre/], [{ title: '   ' }, /titre/], [{}, /titre/], [{ title: { toString: 1 } }, /titre/],
    [{ title: 'x', date: '2027-02-30' }, /Date/], [{ title: 'x', date: '15/01/2027' }, /Date/], [{ title: 'x', date: '0002-01-01' }, /Date/],
    [{ title: 'x', date: '2027-01-15', time: '25:00' }, /Heure/], [{ title: 'x', time: '10:00' }, /date/],
  ]) {
    const r = await call('POST', '/api/tasks', task);
    assert.equal(r.status, 400, JSON.stringify(task));
    assert.match(r.error, message);
  }
  assert.equal(count('personal_tasks'), 0);
  await add({ title: 'y'.repeat(500), courseId: 'abc' });
  assert.equal(rows()[0].title.length, 200);
  assert.equal(rows()[0].course_id, null);
});

test('même identifiant envoyé deux fois (réponse perdue puis nouvel essai) : une seule tâche', async () => {
  const uid = 'a1b2c3d4e5f60718';
  const first = await add({ uid, title: 'Une fois' });
  const second = await add({ uid, title: 'Une fois, corrigée' });
  assert.equal(first, second);
  assert.deepEqual(rows(), [{ uid, title: 'Une fois, corrigée', due: null, course_id: null }]);
});

test('modification et suppression ; la suppression emporte la marque « fait »', async () => {
  const id = await add({ title: 'Avant', date: '2027-01-15', courseId: 1 });
  assert.equal((await call('PUT', `/api/tasks/${id}`, { title: 'Après', date: '2027-01-20', time: '08:00' })).status, 200);
  assert.deepEqual(rows().map((r) => [r.title, r.due, r.course_id]), [['Après', Date.parse('2027-01-20T08:00:00+01:00') / 1000, null]]);
  assert.equal((await call('PUT', `/api/tasks/${id}`, { title: '' })).status, 400);
  await call('PUT', `/api/done/perso/${id}`, { done: true });
  assert.equal(count('done_marks'), 1);
  assert.equal((await call('DELETE', `/api/tasks/${id}`)).status, 200);
  assert.equal(count('personal_tasks'), 0);
  assert.equal(count('done_marks'), 0);
  assert.equal((await call('PUT', `/api/tasks/${id}`, { title: 'revenue' })).status, 404);
  assert.equal((await call('DELETE', `/api/tasks/${id}`)).status, 404);
  const next = await add({ title: 'Suivante' });
  assert.notEqual(next, id, 'un numéro supprimé n’est pas repris (rappels et « fait » s’y rattachent)');
});

test('retard, « ancien », « fait » et annulation', async () => {
  const late = await add(at('En retard', now() - 2 * D));
  await add(at('Très vieille', now() - 40 * D));
  let got = Object.fromEntries((await listed()).map((t) => [t.name, t]));
  assert.deepEqual([got['En retard'].state, got['En retard'].old], ['retard', false]);
  assert.deepEqual([got['Très vieille'].state, got['Très vieille'].old], ['retard', true]);
  assert.equal((await call('PUT', `/api/done/perso/${late}`, { done: true })).status, 200);
  got = Object.fromEntries((await listed()).map((t) => [t.name, t]));
  assert.equal(got['En retard'].state, 'fait');
  await call('PUT', `/api/done/perso/${late}`, { done: false });
  assert.equal((await listed()).find((t) => t.ref === late).state, 'retard');
  assert.equal((await call('PUT', '/api/done/perso/999', { done: true })).status, 404);
});

test('une tâche faite depuis plus de 30 jours, échéance comprise, sort de la liste (sans être effacée)', async () => {
  const old = await add(at('Faite il y a longtemps', now() - 40 * D));
  const undated = await add({ title: 'Sans date, faite il y a longtemps' });
  await add({ title: 'Sans date, faite à l’instant' });
  for (const id of [old, undated, (await listed()).find((t) => t.name.endsWith('instant')).ref]) await call('PUT', `/api/done/perso/${id}`, { done: true });
  rt.sql.prepare("UPDATE done_marks SET done_at = ? WHERE ref IN (?, ?)").run(now() - 31 * D, old, undated);
  assert.deepEqual((await listed()).map((t) => t.name), ['Sans date, faite à l’instant']);
  assert.equal(count('personal_tasks'), 3);
});

test('rappels : mêmes seuils que les devoirs ; aucun sans date, une fois faite ou supprimée', async () => {
  const due = now() + 6 * D;
  const id = await add(at('Réviser', due, { courseId: 1 }));
  await add({ title: 'Sans date' });
  const mine = async () => (await upcoming()).filter((u) => u.kind === 'perso');
  let u = await mine();
  assert.equal(u.length, 1);
  const [r] = u;
  assert.equal(r.id, id);
  assert.equal(r.route, `#/p/${id}`);
  assert.deepEqual(r.thresholds.map((t) => t.tag), ['j3', 'j1', 'h3']);
  assert.equal(r.title(r.thresholds[0], r.at - 3 * D), 'À faire dans 3 jours : Réviser');
  assert.match(r.body, /^Réseaux · /);
  await call('PUT', `/api/done/perso/${id}`, { done: true });
  assert.deepEqual(await mine(), []);
  await call('PUT', `/api/done/perso/${id}`, { done: false });
  assert.equal((await mine()).length, 1);
  await call('DELETE', `/api/tasks/${id}`);
  assert.deepEqual(await mine(), []);
});

test('Web Push : un seuil franchi part une fois, et de nouveau si l’échéance change', async () => {
  const sent = [];
  setTransport(async (_, payload) => { sent.push(JSON.parse(payload)); });
  addSubscription({ endpoint: 'https://push.example/1', keys: { p256dh: 'a', auth: 'b' } });
  const id = await add(at('Rendre le badge', now() + 2 * D, { courseId: 1 }));
  await runNotifications();
  await runNotifications();
  assert.deepEqual(sent.splice(0).map((m) => [m.title, m.url, m.tag]), [['À faire dans 2 jours : Rendre le badge', `/#/p/${id}`, `perso-${id}`]]);
  await call('PUT', `/api/tasks/${id}`, at('Rendre le badge', now() + 2 * D + 3600));
  await runNotifications();
  assert.equal(sent.length, 1);
});

test('agenda : les tâches datées y sont, avec leur état', async () => {
  const id = await add(at('Dans l’agenda', now() + D, { courseId: 1 }));
  const late = await add(at('En retard', now() - D));
  await add({ title: 'Sans date' });
  const gone = await add(at('Faite il y a longtemps', now() - 40 * D));
  await call('PUT', `/api/done/perso/${gone}`, { done: true });
  rt.sql.prepare('UPDATE done_marks SET done_at = ? WHERE ref = ?').run(now() - 31 * D, gone);
  const events = (await get('/api/calendar')).filter((e) => e.kind === 'perso');
  assert.deepEqual(events.map((e) => [e.taskId, e.name, e.course, e.done, e.overdue, e.state]), [
    [late, 'En retard', '', false, true, 'retard'], [id, 'Dans l’agenda', 'Réseaux', false, false, null],
  ]);
});

test('export puis import : tâches retrouvées, sans doublon à la seconde lecture, la plus récente l’emporte', async () => {
  const id = await add({ title: 'Relire', date: '2027-01-15', courseId: 1 });
  const done = await add({ title: 'Déjà faite' });
  await call('PUT', `/api/done/perso/${done}`, { done: true });
  const out = await get('/api/notes/export');
  assert.equal(out.version, 3);
  assert.equal(out.tasks.length, 2);
  assert.equal(out.tasks.find((t) => t.title === 'Relire').cours, '2026_Réseaux_(RT1R03)');
  rt.sql.exec('DELETE FROM personal_tasks'); rt.sql.exec('DELETE FROM done_marks');
  assert.equal((await call('POST', '/api/notes/import', out)).tasks, 2);
  assert.equal((await call('POST', '/api/notes/import', out)).tasks, 0);
  assert.equal(count('personal_tasks'), 2);
  const got = Object.fromEntries((await listed()).map((t) => [t.name, t]));
  assert.equal(got['Déjà faite'].state, 'fait');
  assert.equal(got.Relire.duedate, Date.parse('2027-01-15T23:59:00+01:00') / 1000);
  // Modifiée ici après l'export : le fichier ne l'écrase pas. Un fichier plus récent, lui, l'emporte, « fait » compris.
  rt.sql.prepare("UPDATE personal_tasks SET title = 'Ici', updated_at = updated_at + 100 WHERE title = 'Relire'").run();
  assert.equal((await call('POST', '/api/notes/import', out)).tasks, 0);
  const newer = { ...out, tasks: out.tasks.map((t) => (t.title === 'Relire' ? { ...t, title: 'Du fichier', updated_at: now() + 1000, done_at: now() } : t)) };
  assert.equal((await call('POST', '/api/notes/import', newer)).tasks, 1);
  assert.deepEqual((await listed()).map((t) => [t.name, t.state]).sort(), [['Du fichier', 'fait'], ['Déjà faite', 'fait']]);
  assert.ok(id);
});

test('import : entrées invalides ignorées, fichiers des versions 1 et 2 toujours lus, trop de tâches refusé', async () => {
  const task = (uid, title, more = {}) => ({ uid, title, due: null, course_id: null, updated_at: 5, done_at: null, ...more });
  const r = await call('POST', '/api/notes/import', { format: 'ecampus-notes', version: 3, notes: [], tasks: [
    null, 4, 'x', {}, task('', 'sans identifiant'), task('<script>0001', 'identifiant douteux'), task('abcdef0123456701', ''), task('abcdef0123456702', { toString: 1 }),
    task('abcdef0123456703', 'date immense', { due: 1e300 }), task('abcdef0123456704', 'z'.repeat(900), { course_id: 'a', updated_at: 1e308, done_at: 'oui' }),
  ] });
  assert.equal(r.status, 200);
  assert.equal(r.tasks, 2);
  assert.deepEqual(rows().map((x) => [x.title.length, x.due, x.course_id]), [[12, null, null], [200, null, null]]);
  assert.equal(count('done_marks'), 0);
  assert.ok(rt.sql.prepare('SELECT MAX(updated_at) m FROM personal_tasks').get().m <= now() + D + 5);
  for (const version of [1, 2]) assert.equal((await call('POST', '/api/notes/import', { format: 'ecampus-notes', version, notes: [{ assign_id: version, body: 'ok', updated_at: 1 }] })).added, 1);
  const many = Array.from({ length: 5001 }, (_, i) => task(`abcdef01${String(i).padStart(8, '0')}`, 'x'));
  assert.equal((await call('POST', '/api/notes/import', { format: 'ecampus-notes', version: 3, notes: [], tasks: many })).status, 400);
});
