// Échéances sur Android : dépôt préparé d'un devoir masqué, rappels programmés (avec l'échéance que le natif relit), déconnexion.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { mockMoodle, MOCK_TOKEN } from '../mock/mock-moodle.mjs';
import { initRuntime, rt } from '../local/runtime.mjs';
import { createDb, getMeta } from '../../core/db.mjs';
import { ensureSchema } from '../local/schema.mjs';
import { nodeDriver, nodeNet } from '../platform/node.mjs';
import { runSync } from '../../core/sync.mjs';
import { createApi } from '../local/routes.mjs';
import { planReminders, refreshReminders } from '../local/reminders.mjs';

const SITE = 'http://ecampus.test', D = 86400;
const now = () => Math.floor(Date.now() / 1000);
let mock, api;
beforeEach(async () => {
  mock = mockMoodle({ courses: 3, assignmentsPerCourse: 2 });
  const db = createDb(nodeDriver());
  await ensureSchema(db);
  const net = nodeNet({ fetchImpl: (url, init) => mock.handle(new Request(url, { ...init, signal: undefined })) });
  initRuntime({ env: { ECAMPUS_URL: SITE, PAUSE_MS: 0 }, db, net: { ...net, hasToken: async () => true, ws: async (site, fn, p) => {
    const r = await mock.handle(new Request(`${site}/webservice/rest/server.php`, { method: 'POST', body: new URLSearchParams({ ...p, wsfunction: fn, wstoken: MOCK_TOKEN, moodlewsrestformat: 'json' }) }));
    return { status: r.status, body: await r.text() };
  } } });
  api = createApi();
});
const req = async (method, path, b) => (await api.fetch(new Request(`http://app${path}`, { method, body: b === undefined ? undefined : JSON.stringify(b) }))).json();
const sync = async () => { await runSync('test'); const last = JSON.parse(await getMeta('sync_last')); assert.equal(last.errors, 0, JSON.stringify(last)); assert.deepEqual(mock.state.invalid, []); };
const listed = async (id) => (await req('GET', '/api/overview')).assignments.find((a) => a.id === id);
const prepare = (id) => rt.db.run('INSERT INTO pending_deposits(assign_id, keep_json, created_at, updated_at) VALUES(?,\'["a.pdf"]\',1,1)', id);

test('devoir retiré avec un dépôt préparé : il reste visible jusqu’à l’abandon du dépôt', async () => {
  await sync();
  await prepare(1010);
  mock.state.assign.set(1010, { removed: true });
  mock.state.assign.set(1011, { removed: true });
  await sync();
  assert.equal((await listed(1010)).pending, true);
  assert.equal(await listed(1011), undefined);
  assert.ok((await planReminders()).some((r) => r.pending && r.assignId === 1010));
  assert.ok(!(await planReminders()).some((r) => r.assignId === 1011));
  await req('DELETE', '/api/assignments/1010/deposit');
  assert.equal(await listed(1010), undefined);
});

test('rappels programmés : échéance effective donnée au natif, prolongation et tests compris', async () => {
  const due = now() + 6 * D, closes = now() + 5 * D;
  mock.state.assign.set(1010, { duedate: now() - D, extension: due });
  mock.state.quizzes = [{ cmid: 7001, course: 101, name: 'QCM', closes }];
  await sync();
  await prepare(1010);
  const plan = await planReminders();
  assert.deepEqual([...new Set(plan.filter((r) => r.assignId === 1010).map((r) => r.due))], [due]);
  assert.equal(plan.filter((r) => r.pending).length, 3);
  assert.deepEqual(plan.filter((r) => r.quizId === 7001).map((r) => [r.at, r.due, r.title, r.route]), [
    [closes - 3 * D, closes, 'Test qui ferme dans 3 jours : QCM', '#/'], [closes - D, closes, 'Test qui ferme demain : QCM', '#/'], [closes - 10800, closes, 'Test qui ferme dans 3 heures : QCM', '#/'],
  ]);
  assert.equal(new Set(plan.map((r) => r.id)).size, plan.length);
  // Marqués faits : plus aucun rappel, dépôt préparé compris.
  await req('PUT', '/api/done/assign/1010', { done: true });
  await req('PUT', '/api/done/quiz/7001', { done: true });
  assert.ok(!(await planReminders()).some((r) => r.assignId === 1010 || r.quizId));
});

test('« Fait » : les rappels programmés sont refaits tout de suite', async () => {
  await sync();
  const plans = [];
  rt.notify = { cancel: async () => {}, schedule: async (l) => plans.push(l), show: async () => {} };
  await req('PUT', '/api/done/assign/1010', { done: true });
  assert.equal(plans.length, 1);
  assert.ok(plans[0].length && !plans[0].some((r) => r.assignId === 1010));
});

test('échéance déplacée : signalée une fois, y compris si le natif l’a déjà notée', async () => {
  await sync(); await refreshReminders();
  mock.state.assign.set(1010, { duedate: now() + 9 * D });
  rt.notify = { cancel: async () => {}, schedule: async () => {}, show: async (l) => shown.push(...l) };
  const shown = [];
  await sync();
  assert.deepEqual(shown.map((n) => n.title), ['Échéance repoussée']);
  assert.deepEqual((await refreshReminders()).shown, []);
  // Appli fermée : SyncWorker.kt écrit la nouvelle date dans due_known quand il prévient.
  mock.state.assign.set(1010, { duedate: now() + 12 * D });
  await rt.db.run('UPDATE assignments SET due_known = ? WHERE id = 1010', mock.state.assign.get(1010).duedate);
  shown.length = 0;
  await sync();
  assert.deepEqual(shown, []);
});

test('déconnexion : « fait » et tests effacés', async () => {
  mock.state.quizzes = [{ cmid: 7001, course: 101, name: 'QCM', closes: now() + D }];
  await sync();
  await req('PUT', '/api/done/assign/1010', { done: true });
  await req('POST', '/api/auth/logout');
  for (const t of ['done_marks', 'quizzes']) assert.equal((await rt.db.get(`SELECT COUNT(*) n FROM ${t}`)).n, 0, t);
});

test('tâches personnelles : rappels programmés pour le natif, refaits à chaque changement, effacés à la déconnexion', async () => {
  await sync();
  const plans = [];
  rt.notify = { cancel: async () => {}, schedule: async (l) => plans.push(l), show: async () => {} };
  const mine = () => plans.at(-1).filter((r) => r.persoId);
  const { id } = await req('POST', '/api/tasks', { title: 'Acheter un câble', date: '2099-01-15', time: '12:00' });
  const due = Date.parse('2099-01-15T12:00:00+01:00') / 1000;
  assert.deepEqual(mine().map((r) => [r.persoId, r.due, r.at, r.title, r.route]), [
    [id, due, due - 3 * D, 'À faire dans 3 jours : Acheter un câble', `#/p/${id}`], [id, due, due - D, 'À faire demain : Acheter un câble', `#/p/${id}`], [id, due, due - 10800, 'À faire dans 3 heures : Acheter un câble', `#/p/${id}`],
  ]);
  await req('PUT', `/api/tasks/${id}`, { title: 'Acheter un câble', date: '2099-01-16', time: '12:00' });
  assert.deepEqual([...new Set(mine().map((r) => r.due))], [due + D]);
  await req('PUT', `/api/done/perso/${id}`, { done: true });
  assert.deepEqual(mine(), []);
  await req('PUT', `/api/done/perso/${id}`, { done: false });
  assert.equal(mine().length, 3);
  const before = plans.length;
  const file = await req('GET', '/api/notes/export');
  await req('DELETE', `/api/tasks/${id}`);
  assert.deepEqual(mine(), []);
  await req('POST', '/api/notes/import', file);
  assert.equal(plans.length, before + 2, 'un import reprogramme aussi les rappels');
  assert.equal(mine().length, 3);
  await req('POST', '/api/auth/logout');
  for (const t of ['personal_tasks', 'done_marks']) assert.equal((await rt.db.get(`SELECT COUNT(*) n FROM ${t}`)).n, 0, t);
});
