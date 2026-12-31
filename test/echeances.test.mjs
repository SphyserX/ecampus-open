// Ce qu'il reste à rendre et pour quand : prolongation, devoir retiré, cours terminé, tests, échéance déplacée, « fait ».
import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { freshRuntime } from './helpers.mjs';
import { startMock } from './mock-server.mjs';
import { MOCK_TOKEN } from '../scripts/mock-moodle.mjs';
import { createApp } from '../server/app.mjs';
import { syncAll } from '../server/planner.mjs';
import { startSync, stepSync } from '../core/sync.mjs';
import { upcoming } from '../core/reminders.mjs';
import { addSubscription, runNotifications, setTransport } from '../server/notify.mjs';

const H = 3600, D = 86400;
const now = () => Math.floor(Date.now() / 1000);
let mock, rt, app, sent;
const subscribe = () => addSubscription({ endpoint: 'https://push.example/1', keys: { p256dh: 'a', auth: 'b' } });
beforeEach(async () => {
  mock = await startMock({ courses: 3, assignmentsPerCourse: 2 });
  rt = freshRuntime({ ECAMPUS_URL: mock.url, ECAMPUS_TOKEN: MOCK_TOKEN, ALLOW_LOCAL_HTTP: '1' });
  app = createApp();
  sent = [];
  setTransport(async (_, payload) => { sent.push(JSON.parse(payload)); });
});
afterEach(() => mock.close());

const get = async (path) => (await app.request(`http://localhost${path}`)).json();
const send = async (method, path, body) => { const r = await app.request(`http://localhost${path}`, { method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }); return { status: r.status, ...(await r.json()) }; };
const sync = async () => { const r = await syncAll(); assert.equal(r.errors, 0, JSON.stringify(r)); return r; };
const listed = async (id) => (await get('/api/overview')).assignments.find((a) => a.id === id);
const reminded = async (id, kind = 'assign') => (await upcoming()).find((u) => u.kind === kind && u.id === id);
// Alertes d'échéance déplacée parties depuis le dernier appel (la fin de chaque synchro les envoie).
const notices = async () => { await runNotifications(); return sent.splice(0).filter((m) => /^Échéance/.test(m.title)); };
const prof = (id, v) => mock.state.assign.set(id, { ...mock.state.assign.get(id), ...v });
const submit = (id) => mock.state.saved.push({ assign: id, files: ['a.pdf'] });

// ---- 1. Prolongation ----
test('prolongation : l’échéance effective est la plus tardive, partout', async () => {
  const before = now() - D, ext = now() + 5 * D;
  prof(1030, { duedate: before, extension: ext });
  await sync();
  const row = await listed(1030);
  assert.equal(row.state, 'non_rendu');
  assert.equal(row.duedate, ext);
  assert.equal((await reminded(1030)).at, ext);
  const d = await get('/api/assignments/1030');
  assert.deepEqual([d.state, d.duedate, d.dueBefore], ['non_rendu', ext, before]);
  const due = (await get('/api/calendar')).filter((e) => e.assignmentId === 1030);
  assert.deepEqual(due.map((e) => [e.start, e.kind, e.overdue]), [[ext, 'due', false]], 'une seule ligne dans l’agenda, à la bonne date');
  // La liste suit l’échéance effective, pas la date d’origine.
  const order = (await get('/api/overview')).assignments.map((a) => a.duedate);
  assert.deepEqual(order, [...order].sort((a, b) => a - b));
});

test('prolongation : plus courte que l’échéance, ou retirée, elle ne compte pas', async () => {
  const due = now() + 6 * D;
  prof(1030, { duedate: due, extension: now() + D });
  await sync();
  assert.equal((await listed(1030)).duedate, due);
  assert.equal((await get('/api/assignments/1030')).dueBefore, null);
  prof(1030, { extension: due + D });
  await sync();
  assert.equal((await listed(1030)).duedate, due + D);
  prof(1030, { extension: 0 });
  await sync();
  assert.equal((await listed(1030)).duedate, due);
});

// ---- 2. Devoir retiré ----
test('devoir retiré : masqué partout, note gardée, il revient s’il réapparaît', async () => {
  await sync();
  await send('PUT', '/api/assignments/1010/note', { body: 'ma note' });
  prof(1010, { removed: true });
  await sync();
  assert.equal(await listed(1010), undefined);
  assert.equal(await reminded(1010), undefined);
  assert.ok(!(await get('/api/calendar')).some((e) => e.assignmentId === 1010 || /Devoir 1\.0/.test(e.name)), 'plus dans l’agenda, même si le calendrier d’eCampus le cite encore');
  const d = await get('/api/assignments/1010');
  assert.deepEqual([d.note, d.gone], ['ma note', true]);
  prof(1010, { removed: false });
  await sync();
  assert.equal((await listed(1010)).state, 'non_rendu');
  assert.equal((await get('/api/assignments/1010')).note, 'ma note');
});

test('devoir retiré : une réponse partielle ou en erreur ne masque rien', async () => {
  await sync();
  mock.state.course.set(101, { warning: true });
  mock.state.course.set(102, { empty: true });
  await sync();
  for (const id of [1010, 1011, 1020, 1021, 1030]) assert.ok(await listed(id), String(id));
  // Avertissement sur un cours pourtant présent dans la réponse : pas lu en entier, rien n’est masqué.
  mock.state.course.clear();
  prof(1010, { removed: true });
  const net = rt.net;
  rt.net = { ...net, ws: async (site, fn, ...rest) => {
    const r = await net.ws(site, fn, ...rest);
    if (fn !== 'mod_assign_get_assignments') return r;
    return { ...r, body: JSON.stringify({ ...JSON.parse(r.body), warnings: [{ item: 'course', itemid: 101, warningcode: '1', message: 'x' }] }) };
  } };
  await sync();
  assert.ok(await listed(1010));
  // Panne de la lecture des devoirs.
  rt.net = { ...net, ws: async (site, fn, ...rest) => (fn === 'mod_assign_get_assignments' ? { status: 500, body: '' } : net.ws(site, fn, ...rest)) };
  await syncAll();
  assert.ok(await listed(1010));
});

test('devoir refusé par eCampus (avertissement « module ») : masqué s’il est caché, gardé si son accès est restreint', async () => {
  await sync();
  prof(1010, { access: 'restricted' });
  prof(1020, { access: 'hidden' });
  prof(1011, { removed: true });
  await sync();
  assert.equal((await listed(1010)).state, 'non_rendu', 'encore annoncé sur la page du cours');
  assert.ok(await reminded(1010));
  assert.equal(await listed(1020), undefined);
  assert.equal(await listed(1011), undefined, 'l’avertissement sur un devoir n’empêche pas de masquer les autres du même cours');
  // Page du cours illisible : pas de raison sûre, rien ne change.
  prof(1020, { access: undefined });
  await sync();
  assert.ok(await listed(1020));
  prof(1020, { access: 'hidden' });
  const net = rt.net;
  rt.net = { ...net, ws: async (site, fn, ...rest) => (fn === 'core_course_get_contents' ? { status: 500, body: '' } : net.ws(site, fn, ...rest)) };
  await syncAll();
  assert.ok(await listed(1020));
});

// ---- 3. Cours terminé, vieux retards ----
test('retard de plus de 30 jours, cours sans date de fin : « Anciens », ni compté ni en retard dans l’agenda', async () => {
  mock.state.course.set(101, { enddate: 0 });
  prof(1010, { duedate: now() - 31 * D });
  prof(1011, { duedate: now() - 29 * D });
  await sync();
  assert.deepEqual([(await listed(1010)).state, (await listed(1010)).old], ['retard', true]);
  assert.deepEqual([(await listed(1011)).state, (await listed(1011)).old], ['retard', false]);
  const due = (await get('/api/calendar')).filter((e) => e.assignmentId === 1010);
  assert.deepEqual(due.map((e) => e.overdue), [false]);
  assert.equal((await get('/api/assignments/1010')).state, 'retard', 'la fiche dit toujours ce qu’il en est');
  await send('PUT', '/api/done/assign/1010', { done: true });
  assert.ok(!(await listed(1010))?.old);
  // Prolongé : il redevient à rendre.
  await send('PUT', '/api/done/assign/1010', { done: false });
  prof(1010, { extension: now() + D });
  rt.sql.exec('UPDATE submissions SET synced_at = 0'); // un vieux devoir est relu une fois par jour
  await sync();
  assert.deepEqual([(await listed(1010)).state, (await listed(1010)).old], ['non_rendu', false]);
});

test('cours terminé : un devoir échu sort de la liste, sans être effacé', async () => {
  await sync();
  prof(1020, { duedate: now() - 60 * D });
  await sync();
  assert.equal((await listed(1020)).state, 'retard', 'cours en cours : le retard reste');
  mock.state.course.set(102, { enddate: now() - D });
  prof(1021, { duedate: now() - 2 * D });
  await sync();
  assert.equal(await listed(1020), undefined);
  assert.equal(await listed(1021), undefined, 'échéance relue alors que le cours est terminé');
  assert.equal((await get('/api/assignments/1020')).name, 'Devoir 2.0');
  assert.ok(!(await get('/api/calendar')).some((e) => e.overdue && [1020, 1021].includes(e.assignmentId)));
  assert.ok((await get('/api/courses')).some((c) => c.id === 102), 'le cours reste consultable');
});

test('cours terminé, échéance à venir : visible, avec ses rappels, et son état relu', async () => {
  await sync();
  mock.state.course.set(102, { enddate: now() - D });
  await sync();
  assert.equal((await listed(1020)).state, 'non_rendu');
  assert.ok(await reminded(1020));
  submit(1020);
  await sync();
  assert.equal((await listed(1020)).state, 'rendu');
  assert.equal(await reminded(1020), undefined);
  // Prolongation accordée après la fin du cours, sur un devoir déjà en retard.
  prof(1021, { duedate: now() - 2 * D });
  await sync();
  assert.equal(await listed(1021), undefined);
  prof(1021, { extension: now() + 3 * D });
  await sync();
  assert.equal((await listed(1021)).state, 'non_rendu');
});

test('cours terminé avant la première synchro : son devoir à venir apparaît, pas ses vieux devoirs', async () => {
  mock.state.course.set(102, { enddate: now() - D });
  prof(1020, { duedate: now() - 90 * D });
  await sync();
  assert.equal((await listed(1021))?.state, 'non_rendu');
  assert.equal(rt.sql.prepare('SELECT COUNT(*) n FROM assignments WHERE id = 1020').get().n, 0);
  assert.ok((await get('/api/overview')).courses.some((c) => c.id === 102));
  const calls = mock.state.byFunction.mod_assign_get_assignments;
  await sync();
  assert.equal(mock.state.byFunction.mod_assign_get_assignments - calls, 1, 'une seule lecture une fois le cours connu');
});

// ---- 4. Tests ----
test('test qui ferme bientôt : dans « À rendre », avec les rappels des devoirs, retiré une fois terminé', async () => {
  const closes = now() + 20 * H;
  mock.state.quizzes = [{ cmid: 7001, course: 101, name: 'QCM réseaux', closes }, { cmid: 7002, course: 102, name: 'QCM fait', closes, done: true }, { cmid: 7003, course: 102, name: 'QCM groupe A2', closes }];
  await sync();
  const o = await get('/api/overview');
  assert.deepEqual(o.quizzes.map((q) => [q.name, q.courseId, q.duedate, q.state, q.url]), [['QCM réseaux', 101, closes, 'non_rendu', `${mock.url}/mod/quiz/view.php?id=7001`]]);
  const r = await reminded(7001, 'quiz');
  assert.equal(r.at, closes);
  assert.deepEqual(r.thresholds.map((t) => t.token), ['3d', '1d', '3h']);
  assert.match(r.title(r.thresholds[1], closes - D), /^Test qui ferme demain : QCM réseaux$/);
  assert.equal((await get('/api/calendar')).filter((e) => /QCM réseaux/.test(e.name)).length, 1, 'une seule ligne dans l’agenda');
  mock.state.quizzes[0].done = true;
  await sync();
  assert.deepEqual((await get('/api/overview')).quizzes, []);
  assert.equal(await reminded(7001, 'quiz'), undefined);
});

test('tests : plus de 50 évènements lus par pages, un appel de plus par synchro seulement en temps normal', async () => {
  mock.state.quizzes = Array.from({ length: 70 }, (_, i) => ({ cmid: 7000 + i, course: 101, name: `QCM ${i}`, closes: now() + D + i * 600 }));
  await sync();
  assert.equal((await get('/api/overview')).quizzes.length, 70);
  assert.equal(mock.state.byFunction.core_calendar_get_action_events_by_timesort, 2);
  mock.state.quizzes = mock.state.quizzes.slice(0, 10);
  await sync();
  assert.equal(mock.state.byFunction.core_calendar_get_action_events_by_timesort, 3);
  // Lecture en panne : ce qui est connu reste.
  const net = rt.net;
  rt.net = { ...net, ws: async (site, fn, ...rest) => (fn === 'core_calendar_get_action_events_by_timesort' ? { status: 500, body: '' } : net.ws(site, fn, ...rest)) };
  await syncAll();
  assert.equal((await get('/api/overview')).quizzes.length, 10);
});

test('test fermé : il sort de la liste même sans nouvelle synchro', async () => {
  mock.state.quizzes = [{ cmid: 7001, course: 101, name: 'QCM', closes: now() + H }];
  await sync();
  rt.sql.prepare('UPDATE quizzes SET closes = ?').run(now() - 1);
  assert.deepEqual((await get('/api/overview')).quizzes, []);
});

// ---- 5. Échéance déplacée ----
test('échéance déplacée : une notification par changement, avec les deux dates', async () => {
  subscribe();
  const due = now() + 10 * D;
  prof(1011, { duedate: due });
  await sync(); await notices();
  prof(1011, { duedate: due - 3 * D });
  await sync();
  const [n, ...rest] = await notices();
  assert.equal(rest.length, 0);
  assert.equal(n.title, 'Échéance avancée');
  assert.match(n.body, /^Devoir 1\.1 : .+ au lieu de .+ · Cours fictif 1$/);
  assert.deepEqual([n.url, n.tag], ['/#/a/1011', 'date-1011']);
  assert.deepEqual(await notices(), []);
  await sync();
  assert.deepEqual(await notices(), []);
  // Une prolongation déplace l’échéance effective.
  prof(1011, { extension: due + D });
  await sync();
  assert.deepEqual((await notices()).map((x) => x.title), ['Échéance repoussée']);
});

test('échéance déplacée : rien pour un devoir rendu, masqué, marqué fait ou avec le réglage coupé', async () => {
  subscribe();
  await sync(); await notices();
  submit(1010);
  await send('PUT', '/api/done/assign/1020', { done: true });
  for (const id of [1010, 1020]) prof(id, { duedate: now() + 20 * D });
  await sync();
  assert.deepEqual(await notices(), []);
  prof(1030, { removed: true, duedate: now() + 20 * D });
  await sync();
  assert.deepEqual(await notices(), []);
  // Il revient avec une autre date que celle qu'on lui connaissait : c'est à dire.
  prof(1030, { removed: false });
  await sync();
  assert.deepEqual((await notices()).map((m) => m.title), ['Échéance repoussée']);
  await send('PUT', '/api/notif-prefs', { news: false });
  prof(1011, { duedate: now() + 20 * D });
  await sync();
  assert.deepEqual(await notices(), []);
  await send('PUT', '/api/notif-prefs', { news: true });
  assert.deepEqual(await notices(), [], 'le changement passé sous silence ne ressort pas');
});

test('échéance déplacée : aucune alerte à la première synchro après la mise à jour, même si une prolongation est découverte', async () => {
  subscribe();
  await sync(); await notices();
  // Base telle que la version précédente la laisse : ni prolongation lue, ni date connue.
  rt.sql.exec('UPDATE assignments SET extension = NULL, due_known = NULL');
  prof(1010, { extension: now() + 9 * D });
  prof(1011, { duedate: now() + 9 * D });
  assert.deepEqual(await notices(), [], 'avant la synchro');
  await sync();
  assert.deepEqual(await notices(), [], 'première synchro');
  prof(1010, { extension: now() + 12 * D });
  await sync();
  assert.equal((await notices()).length, 1);
});

test('échéance déplacée : sans appareil abonné, un ancien changement ne ressort pas à l’abonnement', async () => {
  await sync();
  prof(1011, { duedate: now() + 20 * D });
  await sync();
  subscribe();
  assert.deepEqual(await notices(), []);
  prof(1011, { duedate: now() + 25 * D });
  await sync();
  assert.deepEqual((await notices()).map((m) => m.title), ['Échéance repoussée']);
});

test('rappel : le délai annoncé est celui qui reste, pas celui du seuil franchi', async () => {
  await sync();
  const u = await reminded(1010);
  const [j3, j1, h3] = u.thresholds;
  assert.match(u.title(j3, u.at - 3 * D), /^À rendre dans 3 jours : /);
  assert.match(u.title(j1, u.at - D), /^À rendre demain : /);
  assert.match(u.title(h3, u.at - 3 * H), /^À rendre dans 3 heures : /);
  assert.match(u.title(h3, u.at - 3 * H + 240), /^À rendre dans 3 heures : /);
  assert.match(u.title(h3, u.at - 2 * H), /^À rendre dans 2 heures : /);
  assert.match(u.title(h3, u.at - 90 * 60), /^À rendre dans 1 h 30 : /);
  assert.match(u.title(h3, u.at - H), /^À rendre dans 1 heure : /);
  assert.match(u.title(h3, u.at - 20 * 60), /^À rendre dans 20 minutes : /);
});

// ---- 6. Fait ----
test('« Fait » : devoir et test rangés avec les rendus, sans rappel, annulable, jamais touché par la synchro', async () => {
  mock.state.quizzes = [{ cmid: 7001, course: 101, name: 'QCM', closes: now() + 2 * D }];
  await sync();
  assert.equal((await send('PUT', '/api/done/assign/1010', { done: true })).done, true);
  assert.equal((await send('PUT', '/api/done/quiz/7001', { done: true })).done, true);
  await sync();
  assert.equal((await listed(1010)).state, 'fait');
  assert.equal((await get('/api/overview')).quizzes[0].state, 'fait');
  assert.equal(await reminded(1010), undefined);
  assert.equal(await reminded(7001, 'quiz'), undefined);
  const d = await get('/api/assignments/1010');
  assert.deepEqual([d.state, d.submission.status], ['fait', 'new'], 'l’état sur eCampus reste dit tel quel');
  const cal = await get('/api/calendar');
  assert.equal(cal.find((e) => e.assignmentId === 1010).state, 'fait');
  assert.equal(cal.find((e) => e.module === 'quiz').state, 'fait');
  await send('PUT', '/api/done/assign/1010', { done: false });
  await send('PUT', '/api/done/quiz/7001', { done: false });
  assert.equal((await listed(1010)).state, 'non_rendu');
  assert.equal((await get('/api/overview')).quizzes[0].state, 'non_rendu');
  assert.ok(await reminded(1010));
});

test('« Fait » : un devoir ensuite rendu sur eCampus est « rendu » ; un devoir échu marqué fait n’est plus en retard', async () => {
  prof(1010, { duedate: now() - D });
  prof(1011, { duedate: now() - D });
  await sync();
  for (const id of [1010, 1011]) await send('PUT', `/api/done/assign/${id}`, { done: true });
  submit(1010);
  await sync();
  assert.equal((await listed(1010)).state, 'rendu');
  assert.equal((await listed(1011)).state, 'fait');
});

test('« Fait » : demande invalide refusée', async () => {
  await sync();
  assert.equal((await send('PUT', '/api/done/assign/999999', { done: true })).status, 404);
  assert.equal((await send('PUT', '/api/done/quiz/999999', { done: true })).status, 404);
  assert.equal((await send('PUT', '/api/done/autre/1010', { done: true })).status, 400);
  assert.equal((await send('PUT', '/api/done/assign/1010', { done: 'oui' })).status, 400);
});

// ---- Budget d’appels ----
test('synchro en tranches : le plafond d’appels tient avec un cours terminé à reprendre', async () => {
  mock.close();
  mock = await startMock({ courses: 15, assignmentsPerCourse: 3 });
  rt = freshRuntime({ ECAMPUS_URL: mock.url, ECAMPUS_TOKEN: MOCK_TOKEN });
  mock.state.course.set(102, { enddate: now() - D });
  mock.state.quizzes = Array.from({ length: 120 }, (_, i) => ({ cmid: 7000 + i, course: 101, name: `QCM ${i}`, closes: now() + D + i }));
  await startSync('test');
  for (let worst = 0, i = 0; ; i++) {
    const before = mock.state.calls;
    const r = await stepSync({ budget: 40 });
    worst = Math.max(worst, mock.state.calls - before);
    assert.ok(worst <= 40, `${worst} appels`);
    if (r.done) break;
    assert.ok(i < 40);
  }
  assert.equal(rt.sql.prepare('SELECT COUNT(*) n FROM quizzes').get().n, 120);
  assert.equal(rt.sql.prepare('SELECT COUNT(*) n FROM courses').get().n, 15);
});
