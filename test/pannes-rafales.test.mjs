// Pannes passagères et rafales d'alertes : ce qui est affiché reste, ce qui est ancien n'alerte pas, et un passage n'envoie pas plus de
// messages qu'un Worker ne peut en envoyer.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { freshRuntime } from './helpers.mjs';
import { startMock } from './mock-server.mjs';
import { MOCK_TOKEN } from '../scripts/mock-moodle.mjs';

const mock = await startMock({ courses: 4, assignmentsPerCourse: 2 });
after(() => mock.close());
const rt = freshRuntime({
  ECAMPUS_URL: mock.url, ECAMPUS_TOKEN: MOCK_TOKEN, SCODOC_URL: `${mock.url}/scodoc`,
  UVSQ_USER: 'etudiant', UVSQ_PASSWORD_B64: Buffer.from('mot-de-passe-fictif').toString('base64'),
});
// Panne simulée de la seule lecture du réglage des absences.
let broken = null;
rt.fetchExtra = async (url, o) => (broken && decodeURIComponent(String(url)).includes('donnéesAuthentification') ? broken() : fetch(url, o));
const { syncAll } = await import('../server/planner.mjs');
const { createApp } = await import('../server/app.mjs');
const { getMeta, setMeta } = await import('../server/db.mjs');
const { upcoming } = await import('../core/reminders.mjs');
const n = await import('../server/notify.mjs');

const sent = [];
n.setTransport(async (sub, payload) => { sent.push(JSON.parse(payload)); });
const subscribe = (k) => n.addSubscription({ endpoint: `https://push.example/${k}`, keys: { p256dh: 'a', auth: 'b' } });
subscribe(1);
const app = createApp();
const get = async (path) => (await app.request(`http://localhost${path}`)).json();
const feedback = (id, f) => { if (f) mock.state.feedback.set(id, f); else mock.state.feedback.delete(id); };

test('absences : une panne du site garde la liste affichée, et le réglage est redemandé à la synchro suivante', async () => {
  await syncAll();
  const shown = async () => (await get('/api/grades')).bulletin.absences?.list.length ?? null;
  const before = await shown();
  assert.ok(before > 0);
  for (const fault of [() => { throw Object.assign(new Error('x'), { code: 'ECONNRESET' }); }, () => new Response('<h1>Maintenance</h1>', { status: 503 })]) {
    const kept = JSON.parse(getMeta('absences_config'));
    setMeta('absences_config', JSON.stringify({ ...kept, at: kept.at - 2 * 86400 }));
    broken = fault;
    await syncAll();
    assert.equal(await shown(), before);
    assert.equal(JSON.parse(getMeta('absences_config')).at, kept.at - 2 * 86400, 'pas redaté');
    broken = null;
    await syncAll();
    assert.ok(JSON.parse(getMeta('absences_config')).at >= kept.at, 'redemandé');
  }
});

test('absences : un site qui refuse seulement ce réglage ne bloque pas les notes', async () => {
  setMeta('absences_config', '');
  broken = () => Response.json({ redirect: 'login' });
  await syncAll();
  broken = null;
  assert.equal(getMeta('scodoc_error'), '');
  const { bulletin } = await get('/api/grades');
  assert.ok(bulletin.modules.length && !bulletin.absences);
  setMeta('absences_config', '');
  await syncAll();
});

test('absences : après une désactivation, celles déjà connues de l’IUT n’alertent pas', async () => {
  setMeta('absences_read', '');
  mock.state.extraAbsence = 2;
  sent.length = 0;
  await syncAll();
  assert.deepEqual(sent.filter((m) => /absence/i.test(m.title)), []);
  assert.equal(getMeta('absences_read'), '1');
});

test('devoir noté puis rouvert : de nouveau à rendre, avec ses rappels', async () => {
  const at = Math.floor(Date.now() / 1000) + 2 * 86400;
  mock.state.assign?.set(1010, { duedate: at });
  feedback(1010, { grade: '6,00 / 20,00' });
  await syncAll();
  const ws = rt.net.ws;
  for (const [status, state] of [['reopened', 'non_rendu'], ['draft', 'brouillon']]) {
    // La note du carnet reste celle de la tentative précédente ; la nouvelle n'en a pas.
    rt.net = { ...rt.net, ws: async (site, fn, ...r) => {
      const res = await ws(site, fn, ...r);
      if (fn !== 'mod_assign_get_submission_status') return res;
      const b = JSON.parse(res.body);
      if (b.feedback) { b.lastattempt.submission.status = status; b.lastattempt.submission.attemptnumber = 1; delete b.feedback.grade; }
      return { ...res, body: JSON.stringify(b) };
    } };
    await syncAll();
    assert.equal((await get('/api/overview')).assignments.find((a) => a.id === 1010).state, state);
    assert.equal((await upcoming()).filter((u) => u.id === 1010).length, 1);
  }
  rt.net = { ...rt.net, ws };
  feedback(1010, null);
});

test('réabonnement : ce qui est arrivé sans appareil abonné ne sort pas en rafale', async () => {
  await syncAll();
  n.removeSubscription('https://push.example/1');
  for (const id of [1011, 1020, 1021, 1030]) feedback(id, { grade: '12 / 20' });
  await syncAll();
  sent.length = 0;
  subscribe(2);
  await n.runNotifications();
  assert.deepEqual(sent.filter((m) => m.title === 'Devoir noté'), []);
});

test('beaucoup d’alertes et d’appareils : 20 envois au plus par passage, le reste au suivant, rien deux fois', async () => {
  for (const k of [3, 4, 5]) subscribe(k); // 4 appareils
  for (const id of [1011, 1020, 1021, 1030]) feedback(id, null);
  await syncAll();
  rt.sql.exec("DELETE FROM notif_log WHERE key LIKE 'new:%' OR key LIKE 'ann:%'");
  const total = rt.sql.prepare('SELECT COUNT(*) n FROM assignments WHERE mine = 1 AND gone_at IS NULL').get().n;
  assert.ok(total > 5);
  sent.length = 0;
  const passes = [];
  for (let i = 0; i < 10; i++) { const before = sent.length; await n.runNotifications(); passes.push(sent.length - before); }
  assert.ok(Math.max(...passes) <= 20, passes.join());
  const fresh = sent.filter((m) => m.title === 'Nouveau devoir').map((m) => m.url);
  assert.equal(fresh.length, total * 4);
  assert.equal(new Set(fresh).size, total);
});
