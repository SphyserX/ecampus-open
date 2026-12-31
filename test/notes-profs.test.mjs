// Note et commentaire du professeur sur un devoir, alertes « Devoir noté » et « Nouvelle note » (web).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { freshRuntime } from './helpers.mjs';
import { startMock } from './mock-server.mjs';
import { MOCK_TOKEN } from '../scripts/mock-moodle.mjs';

const mock = await startMock({ courses: 2, assignmentsPerCourse: 3 });
after(() => mock.close());
const rt = freshRuntime({
  ECAMPUS_URL: mock.url, ECAMPUS_TOKEN: MOCK_TOKEN, SCODOC_URL: `${mock.url}/scodoc`,
  UVSQ_USER: 'etudiant', UVSQ_PASSWORD_B64: Buffer.from('mot-de-passe-fictif').toString('base64'),
});
const db = rt.sql;
const { syncAll } = await import('../server/planner.mjs');
const { createApp } = await import('../server/app.mjs');
const { setMeta } = await import('../server/db.mjs');
const n = await import('../server/notify.mjs');
const { setPrefs, upcoming } = await import('../core/reminders.mjs');
const { markSeen, syncScodoc } = await import('../core/scodoc.mjs');

const sent = [];
n.setTransport(async (sub, payload) => { sent.push(JSON.parse(payload)); });
n.addSubscription({ endpoint: 'https://push.example/1', keys: { p256dh: 'a', auth: 'b' } });
const app = createApp();
const get = async (path) => (await app.request(`http://localhost${path}`)).json();

const full = { grade: '14,00 / 20,00', comment: '<p>Bon travail<script>x()</script></p>', files: true };
const rate = (id, f = full) => mock.state.feedback.set(id, f);
const graded = () => sent.filter((m) => m.title === 'Devoir noté');
const bulletin = () => sent.filter((m) => /nouvelles? notes?$/i.test(m.title));
const run = async () => { sent.length = 0; await syncAll(); };

test('fiche et liste : note, date, commentaire nettoyé, fichiers de retour et PDF annoté', async () => {
  mock.state.saved.push({ assign: 1010, files: ['rapport.pdf'] });
  rate(1010, { ...full, date: 1_790_000_000 });
  await run();
  const d = await get('/api/assignments/1010');
  assert.equal(d.feedback.grade, '14,00 / 20,00');
  assert.equal(d.feedback.date, 1_790_000_000);
  assert.equal(d.feedback.comment, '<p>Bon travail</p>');
  assert.deepEqual(d.feedback.files.map((f) => f.name), ['corrige.pdf', 'annote.pdf'], 'pas les images de pages');
  assert.match(d.feedback.files[0].url, /^\/api\/file\?u=/);
  assert.equal((await get('/api/assignments/1011')).feedback, null);
  const list = (await get('/api/overview')).assignments;
  assert.equal(list.find((a) => a.id === 1010).grade, '14,00 / 20,00');
  assert.equal(list.find((a) => a.id === 1011).grade, null);
});

test('Moodle 5.1 : l’indicateur de pénalité placé devant la note ne reste pas dans le texte', async () => {
  rate(1020, { grade: '<span class="penalty-indicator-icon" title="Pénalité"><i class="icon fa fa-exclamation" role="img" aria-label="Pénalité"></i></span> 12,00 / 20,00' });
  await run();
  assert.equal((await get('/api/assignments/1020')).feedback.grade, '12,00 / 20,00');
  mock.state.feedback.delete(1020);
  db.exec("DELETE FROM notif_log WHERE key LIKE 'grade:1020:%'");
});

test('devoir non noté : ni « - », ni commentaire vide', async () => {
  rate(1011, { grade: '-', comment: '<p><br></p>' });
  await run();
  assert.equal((await get('/api/assignments/1011')).feedback, null);
});

test('commentaire sans note : gardé, sans alerte « Devoir noté »', async () => {
  rate(1020, { grade: null, comment: '<p>Vu en séance.</p>' });
  await run();
  const d = await get('/api/assignments/1020');
  assert.equal(d.feedback.grade, null);
  assert.equal(d.feedback.comment, '<p>Vu en séance.</p>');
  assert.equal(graded().length, 0);
});

test('note mise tard sur un vieux devoir : lue à la relecture du lendemain', async () => {
  mock.state.assign.set(1021, { duedate: Math.floor(Date.now() / 1000) - 40 * 86400 });
  await run();
  rate(1021);
  await run();
  assert.equal((await get('/api/assignments/1021')).feedback, null, 'vieux devoir relu il y a moins d’un jour : pas encore');
  db.prepare('UPDATE submissions SET synced_at = synced_at - 90000 WHERE assign_id = 1021').run();
  await run();
  assert.equal((await get('/api/assignments/1021')).feedback.grade, '14,00 / 20,00');
});

test('« Devoir noté » : rien pour les notes déjà là à la mise à jour, puis une seule alerte, sans la note', async () => {
  // Base d'avant la mise à jour : les retours n'y ont jamais été lus, les devoirs sont déjà connus.
  db.exec("UPDATE submissions SET feedback_json = NULL; DELETE FROM notif_log WHERE key LIKE 'grade:%'");
  await run();
  assert.deepEqual(graded(), []);
  mock.state.feedback.delete(1011);
  await run();
  rate(1011, { grade: '07,25 / 20,00' });
  await run();
  assert.equal(graded().length, 1, JSON.stringify(sent));
  assert.match(graded()[0].body, /^Devoir 1\.1 · /);
  assert.equal(graded()[0].url, '/#/a/1011');
  assert.doesNotMatch(JSON.stringify(graded()), /07|7,25|20,00/);
  await run();
  assert.deepEqual(graded(), [], 'une fois par note');
});

test('réglage « Nouvelles notes » coupé : aucune alerte, ni rattrapage quand on le remet', async () => {
  await setPrefs({ grades: false });
  mock.state.feedback.delete(1010);
  db.exec("DELETE FROM notif_log WHERE key LIKE 'grade:1010:%'");
  await run();
  rate(1010);
  mock.state.extraGrade = true;
  await run();
  assert.deepEqual([...graded(), ...bulletin()], []);
  await setPrefs({ grades: true });
  await run();
  assert.deepEqual([...graded(), ...bulletin()], []);
});

test('bulletin : « Nouvelle note » une fois par note, sans la note', async () => {
  mock.state.extraGrade = false;
  await run();
  db.exec("DELETE FROM notif_log WHERE key LIKE 'note:%'; DELETE FROM meta WHERE key IN ('grades_seen', 'notif_baseline_scodoc')");
  await run();
  assert.deepEqual(bulletin(), [], 'première lecture : rien');
  mock.state.extraGrade = true;
  await run();
  assert.equal(bulletin().length, 1, JSON.stringify(sent));
  assert.equal(bulletin()[0].title, 'Nouvelle note');
  assert.equal(bulletin()[0].body, 'R101 · Partiel fictif');
  assert.equal(bulletin()[0].url, '/#/grades');
  await run();
  assert.deepEqual(bulletin(), []);
});

test('bulletin : à la mise à jour, les notes pas encore vues ne sont pas signalées', async () => {
  db.exec("DELETE FROM notif_log WHERE key LIKE 'note:%'; DELETE FROM meta WHERE key = 'notif_baseline_scodoc'");
  setMeta('grades_seen', '[]');
  await run();
  assert.deepEqual(bulletin(), []);
});

test('bulletin : plus de trois notes d’un coup, une seule alerte ; une note déjà vue à l’écran n’alerte pas', async () => {
  const evals = (ids) => ids.map((id) => ({ id, description: `Contrôle ${id}`, coef: '1', note: { value: '11.00' } }));
  const store = (ids) => db.prepare('INSERT OR REPLACE INTO scodoc(semestre, json, synced_at) VALUES(?,?,0)')
    .run('999', JSON.stringify({ semestre: {}, releve: { ressources: { RT1R02: { evaluations: evals(ids) } } } }));
  sent.length = 0;
  store([21, 22, 23, 24]);
  await n.runNotifications();
  assert.deepEqual(bulletin().map((m) => m.title), ['4 nouvelles notes']);
  assert.equal(bulletin()[0].body, 'R1.02 · Contrôle 21 · R1.02 · Contrôle 22 · R1.02 · Contrôle 23');
  sent.length = 0;
  store([21, 22, 23, 24, 25]);
  await markSeen();
  await n.runNotifications();
  assert.deepEqual(bulletin(), []);
  await syncScodoc();
});

test('noté sans dépôt (oral, papier) : rendu avec sa note, ni en retard ni rappelé ; un commentaire seul ne suffit pas', async () => {
  const past = Math.floor(Date.now() / 1000) - 86400;
  mock.state.assign.set(1011, { duedate: past });
  mock.state.assign.set(1020, { duedate: Math.floor(Date.now() / 1000) + 7200 });
  mock.state.assign.set(1021, { duedate: past });
  mock.state.saved.length = 0;
  rate(1011, { grade: '15,00 / 20,00' });
  rate(1020, { grade: '12,00 / 20,00' });
  rate(1021, { grade: null, comment: '<p>Refais-le.</p>' });
  db.prepare('UPDATE submissions SET synced_at = 0').run();
  await run();
  const list = new Map((await get('/api/overview')).assignments.map((a) => [a.id, a]));
  assert.deepEqual([list.get(1011).state, list.get(1011).grade], ['rendu', '15,00 / 20,00']);
  assert.equal(list.get(1020).state, 'rendu');
  assert.equal(list.get(1021).state, 'retard');
  assert.equal((await get('/api/assignments/1011')).state, 'rendu');
  const planned = (await upcoming()).filter((u) => u.kind === 'assign').map((u) => u.id);
  assert.ok(!planned.includes(1020), 'à venir mais noté : pas de rappel');
  assert.ok(!sent.some((m) => /^À rendre/.test(m.title) && /2\.0/.test(m.title)), JSON.stringify(sent));
});

test('synchro : les notes Moodle, lues par aucun écran, ne sont plus demandées', async () => {
  await run();
  assert.equal(mock.state.byFunction.gradereport_user_get_grade_items, undefined);
});
