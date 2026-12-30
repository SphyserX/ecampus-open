// Absences et retards du bulletin ScoDoc : ce qui est gardé, la publication par l'IUT, l'alerte « Nouvelle absence à justifier ».
// Les cas d'absences-cas.json sont aussi ceux du code natif Android (AbsencesTest).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { freshRuntime } from './helpers.mjs';
import { startMock } from './mock-server.mjs';
import { MOCK_TOKEN } from '../scripts/mock-moodle.mjs';

const CAS = JSON.parse(readFileSync(new URL('./absences-cas.json', import.meta.url), 'utf8'));
const mock = await startMock({ courses: 2, assignmentsPerCourse: 3 });
after(() => mock.close());
const rt = freshRuntime({
  ECAMPUS_URL: mock.url, ECAMPUS_TOKEN: MOCK_TOKEN, SCODOC_URL: `${mock.url}/scodoc`,
  UVSQ_USER: 'etudiant', UVSQ_PASSWORD_B64: Buffer.from('mot-de-passe-fictif').toString('base64'),
});
const db = rt.sql;
const { syncAll } = await import('../server/planner.mjs');
const { createApp } = await import('../server/app.mjs');
const { getMeta } = await import('../server/db.mjs');
const n = await import('../server/notify.mjs');
const { setPrefs, getPrefs } = await import('../core/reminders.mjs');
const { keepAbsences, publicationSetting, published, amount } = await import('../core/absences.mjs');

const sent = [];
n.setTransport(async (sub, payload) => { sent.push(JSON.parse(payload)); });
n.addSubscription({ endpoint: 'https://push.example/1', keys: { p256dh: 'a', auth: 'b' } });
const app = createApp();
const bulletin = async () => (await (await app.request('http://localhost/api/grades')).json()).bulletin;
const stored = () => db.prepare('SELECT json FROM scodoc').all().map((r) => r.json).join();
const alerts = () => sent.filter((m) => /absences? à justifier$/i.test(m.title));
const run = async () => { sent.length = 0; await syncAll(); };
// Le réglage de publication n'est relu qu'une fois par jour : on avance au lendemain.
const nextDay = () => db.prepare("DELETE FROM meta WHERE key = 'absences_config'").run();

for (const c of CAS.absences) test(`gardé : ${c.nom}`, () => assert.deepEqual(keepAbsences(c.reponse), c.attendu));
for (const c of CAS.publication) test(`publication : ${c.nom}`, () => assert.equal(published(publicationSetting(c.config), c.releve), c.attendu));

test('total : unité écrite en clair', () => {
  assert.deepEqual([amount(1, 'demi'), amount(3, 'demi'), amount(1.5, 'journee'), amount(2, 'compte'), amount(0, 'compte'), amount(1.5, 'heure')],
    ['1 demi-journée', '3 demi-journées', '1,5 journée', '2 absences', '0 absence', '1h30']);
});

test('synchro : liste et totaux rendus avec le bulletin, sans enseignant ni justificatif en base', async () => {
  await run();
  const { list, totaux } = (await bulletin()).absences;
  assert.deepEqual(list.map((a) => [a.date, a.statut, a.justifie, a.matiere]), [
    ['2026-12-16', 'absent', false, 'R101 · Cours fictif 1'], ['2026-12-09', 'retard', false, null], ['2026-11-24', 'absent', true, null],
  ], 'numéro sans correspondance : pas de matière');
  assert.deepEqual(totaux, { unit: 'demi', justifie: 2, injustifie: 1 });
  for (const secret of ['PROF-FICTIF', 'idJustif', 'idAbs', 'enseignant', 'INE-FICTIF', 'dept_acronym', 'Étudiant Fictif']) assert.ok(!stored().includes(secret), secret);
  assert.deepEqual(alerts(), [], 'première lecture : rien');
});

test('matière : le nom du cours eCampus de même code', async () => {
  db.prepare("INSERT OR REPLACE INTO courses(id, fullname) VALUES (900, '2026_Réseaux_(R101)')").run();
  assert.equal((await bulletin()).absences.list[0].matiere, 'Réseaux');
  db.prepare('DELETE FROM courses WHERE id = 900').run();
});

test('nouvelle absence à justifier : une alerte avec la date et l’heure, une seule fois, sans délai annoncé', async () => {
  mock.state.extraAbsence = 1;
  await run();
  assert.deepEqual(alerts().map((m) => [m.title, m.body, m.url]), [['Nouvelle absence à justifier', 'ven. 18 déc., 14h – 16h', '/#/grades']]);
  await run();
  assert.deepEqual(alerts(), []);
});

test('plus de trois d’un coup : une seule alerte', async () => {
  mock.state.extraAbsence = 5;
  await run();
  assert.deepEqual(alerts().map((m) => m.title), ['4 absences à justifier']);
  assert.equal(alerts()[0].body, 'sam. 19 déc., 14h – 16h · dim. 20 déc., 14h – 16h · lun. 21 déc., 14h – 16h');
});

test('réglage des absences coupé : aucune alerte, ni rattrapage ; les autres réglages ne bougent pas', async () => {
  assert.equal((await getPrefs()).absences, true, 'activé par défaut');
  const p = await setPrefs({ absences: false });
  assert.deepEqual([p.absences, p.grades], [false, true]);
  mock.state.extraAbsence = 6;
  await run();
  await setPrefs({ absences: true });
  await run();
  assert.deepEqual(alerts(), []);
});

test('format de la passerelle : mêmes absences, pas signalées une seconde fois', async () => {
  mock.state.absFormat = 'passerelle';
  mock.state.extraAbsence = 0;
  await run();
  const { list } = (await bulletin()).absences;
  assert.deepEqual(list.map((a) => [a.date, a.statut, a.justifie]), [['2026-12-16', 'absent', false], ['2026-12-09', 'retard', false], ['2026-11-24', 'absent', true]]);
  assert.equal(list[0].matiere, 'R101 - Cours fictif 1');
  assert.deepEqual(alerts(), [], 'les mêmes créneaux ne sont pas signalés de nouveau');
  mock.state.absFormat = 'scodoc';
});

test('IUT ou département qui ne publie pas : rien en base ni à l’écran, même si la réponse contient les données', async () => {
  mock.state.absSetting = { liste_dep_publi_absences: 'GEA,MMI' };
  nextDay();
  await run();
  assert.equal((await bulletin()).absences, null);
  assert.ok(!stored().includes('retard'));
  mock.state.absSetting = { afficher_absences: false };
  nextDay();
  mock.state.extraAbsence = 9;
  await run();
  assert.equal((await bulletin()).absences, null);
  assert.deepEqual(alerts(), []);
  mock.state.extraAbsence = 0;
});

test('réglage illisible : rien', async () => {
  mock.state.absSetting = { afficher_absences: undefined };
  nextDay();
  await run();
  assert.equal((await bulletin()).absences, null);
  mock.state.absSetting = {};
  nextDay();
  await run();
  assert.equal((await bulletin()).absences.list.length, 3);
});

test('publication : un seul appel de plus par jour', async () => {
  nextDay();
  mock.state.configReads = 0;
  await run(); await run(); await run();
  assert.equal(mock.state.configReads, 1);
});

test('« Désactiver les notes » efface les absences et ce qui va avec', async () => {
  assert.ok(stored().includes('retard'));
  const r = await app.request('http://localhost/api/settings/scodoc', { method: 'DELETE' });
  assert.equal(r.status, 200);
  assert.equal(stored(), '');
  for (const key of ['absences_read', 'absences_config']) assert.ok(!getMeta(key), key);
});
