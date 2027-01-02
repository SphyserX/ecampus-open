// Corrections trouvées sur l'appli Android, valables aussi pour le web depuis que le cœur est commun. Le faux eCampus est ici celui
// du mobile, plus fidèle à Moodle : noms de fichiers nettoyés, types par groupes, devoirs d'équipe, texte en ligne.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { mockMoodle, MOCK_TOKEN } from '../mobile/mock/mock-moodle.mjs';
import { freshRuntime } from './helpers.mjs';
import { createApp } from '../server/app.mjs';
import { syncAll } from '../server/planner.mjs';
import { setMeta } from '../server/db.mjs';

const SITE = 'https://ecampus.test';
const real = globalThis.fetch;
let mock, app, rt;
beforeEach(async () => {
  mock = mockMoodle();
  globalThis.fetch = (url, init) => (String(url).startsWith(SITE) ? mock.handle(new Request(url, { ...init, signal: undefined })) : real(url, init));
  rt = freshRuntime({ ECAMPUS_URL: SITE, ICAL_RETRY_MS: '0' });
  app = createApp();
  setMeta('ecampus_token', MOCK_TOKEN);
});
const hit = (path) => mock.handle(new Request(`${SITE}${path}`));
const get = async (path) => (await app.request(`http://127.0.0.1${path}`)).json();
const deposit = async (id, names, { keep = [], base = [], withdraw = '' } = {}) => {
  const form = new FormData();
  form.set('keep', JSON.stringify(keep)); if (base) form.set('base', JSON.stringify(base));
  for (const n of names) form.append('file', new Blob(['mon travail']), n);
  if (withdraw) form.set('withdraw', withdraw);
  const r = await app.request(`http://127.0.0.1/api/assignments/${id}/deposit`, { method: 'POST', body: form });
  return { http: r.status, ...(await r.json()) };
};

test('nom avec apostrophe ou deux-points : envoyé tel qu’eCampus l’enregistre, vérifié sans écart', async () => {
  await syncAll();
  const r = await deposit(1010, ["Capture d'écran.pdf", 'TP:1.pdf']);
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.deepEqual(r.actual.map((f) => f.name).sort(), ['Capture décran.pdf', 'TP1.pdf']);
});

test('types autorisés par groupe (« image ») : capture acceptée, PDF refusé avant l’envoi', async () => {
  await syncAll();
  assert.equal((await deposit(1031, ['Capture.png'])).ok, true);
  const r = await deposit(1031, ['rapport.pdf'], { base: ['Capture.png'], keep: ['Capture.png'] });
  assert.equal(r.http, 400);
  assert.match(r.error, /type refusé/);
});

test('devoir d’équipe rendu par un camarade : rendu, avec les fichiers du groupe', async () => {
  await hit('/__assignopts?assign=1010&team=1'); await hit('/__setsub?assign=1010&files=compte-rendu.pdf');
  await syncAll();
  const a = await get('/api/assignments/1010');
  assert.equal(a.state, 'rendu');
  assert.deepEqual(a.submission.files.map((f) => f.name), ['compte-rendu.pdf']);
});

test('texte en ligne activé : dépôt accepté, texte déjà rendu conservé', async () => {
  await hit('/__assignopts?assign=1021&text=1'); await hit(`/__setsub?assign=1021&files=ancien.pdf&text=${encodeURIComponent('<p>Ma réponse</p>')}`);
  await syncAll();
  const r = await deposit(1021, ['nouveau.pdf'], { base: ['ancien.pdf'], keep: ['ancien.pdf'] });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(mock.state.saved.at(-1).text, '<p>Ma réponse</p>');
  assert.deepEqual(mock.state.saved.at(-1).files.map((f) => f.name).sort(), ['ancien.pdf', 'nouveau.pdf']);
});

const onServer = (id) => mock.state.saved.filter((s) => s.assign === id).at(-1);

test('retirer tous les fichiers : remise effacée, devoir « non rendu »', async () => {
  await hit('/__setsub?assign=1010&files=a.pdf,b.pdf');
  await syncAll();
  const r = await deposit(1010, [], { base: ['a.pdf', 'b.pdf'], withdraw: 'tout' });
  assert.deepEqual([r.http, r.ok, r.actual], [200, true, []], JSON.stringify(r));
  assert.equal(onServer(1010).removed, true);
  assert.equal((await get('/api/assignments/1010')).state, 'non_rendu');
});

test('envoi vide sans demande de retrait, ou dépôt changé entre-temps : rien d’effacé', async () => {
  await hit('/__setsub?assign=1010&files=a.pdf,b.pdf');
  await syncAll();
  assert.equal((await deposit(1010, [], { base: ['a.pdf', 'b.pdf'] })).http, 400);
  assert.equal((await deposit(1010, [], { base: ['a.pdf'], withdraw: 'tout' })).http, 409);
  assert.equal((await deposit(1010, ['c.pdf'], { base: ['a.pdf', 'b.pdf'], withdraw: 'tout' })).http, 400, 'retrait demandé avec des fichiers');
  assert.equal((await deposit(1010, [], { base: null, withdraw: 'tout' })).http, 400, 'sans la liste affichée');
  assert.equal((await deposit(1010, [], { base: ['a.pdf', 'b.pdf'], withdraw: 'fichiers' })).http, 409, 'un texte gardé était annoncé, il n’y en a pas');
  assert.equal(onServer(1010).files.length, 2);
});

test('confirmation d’un retrait : eCampus relu, texte gardé, note et équipe dits avant', async () => {
  const check = async (id) => (await app.request(`http://127.0.0.1/api/assignments/${id}/withdraw/check`, { method: 'POST' })).json();
  await hit('/__setsub?assign=1010&files=a.pdf');
  await hit('/__assignopts?assign=1021&text=1'); await hit(`/__setsub?assign=1021&files=a.pdf&text=${encodeURIComponent('<p>Ma réponse</p>')}`);
  await hit('/__assignopts?assign=1011&team=1'); await hit('/__setsub?assign=1011&files=a.pdf');
  await syncAll();
  await hit('/__setsub?assign=1010&files=a.pdf,b.pdf');
  mock.state.feedback.set(1010, { grade: '14,00 / 20,00' });
  assert.deepEqual(await check(1010), { server: ['a.pdf', 'b.pdf'], keepsText: false, graded: true, problems: [] });
  assert.deepEqual(await check(1021), { server: ['a.pdf'], keepsText: true, graded: false, problems: [] });
  assert.match((await check(1011)).problems.join(' '), /équipe/);
});

test('fichier ajouté sur le site juste avant le retrait : refusé, rien d’effacé', async () => {
  await hit('/__setsub?assign=1010&files=a.pdf');
  await syncAll();
  const before = globalThis.fetch;
  globalThis.fetch = async (url, init) => { const out = await before(url, init); if (/wsfunction=core_webservice_get_site_info/.test(String(init?.body))) await hit('/__setsub?assign=1010&files=a.pdf,nouveau.pdf'); return out; };
  const r = await deposit(1010, [], { base: ['a.pdf'], withdraw: 'tout' });
  assert.equal(r.http, 409, JSON.stringify(r));
  assert.deepEqual(onServer(1010).files.map((f) => f.name), ['a.pdf', 'nouveau.pdf']);
});

test('retirer tous les fichiers : le texte en ligne reste, un dépôt d’équipe est refusé', async () => {
  await hit('/__assignopts?assign=1021&text=1'); await hit(`/__setsub?assign=1021&files=a.pdf&text=${encodeURIComponent('<p>Ma réponse</p>')}`);
  await hit('/__assignopts?assign=1011&team=1'); await hit('/__setsub?assign=1011&files=a.pdf');
  await syncAll();
  const r = await deposit(1021, [], { base: ['a.pdf'], withdraw: 'fichiers' });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.deepEqual([onServer(1021).files, onServer(1021).text], [[], '<p>Ma réponse</p>']);
  const team = await deposit(1011, [], { base: ['a.pdf'], withdraw: 'tout' });
  assert.equal(team.http, 400);
  assert.match(team.error, /équipe/);
  assert.equal(onServer(1011).files.length, 1);
});

test('session expirée pendant un dépôt : dit en français, sans code technique', async () => {
  await syncAll();
  await hit('/__rotate');
  const r = await deposit(1010, ['tp.pdf']);
  assert.equal(r.http, 502);
  assert.match(r.error, /session eCampus a expiré.*reconnecte-toi/);
});

test('échéance dont le devoir est inconnu : jamais « en retard »', async () => {
  await syncAll();
  rt.sql.prepare("INSERT INTO calendar_events(id, name, timestart, course_id, kind, module, url) VALUES(990001, 'TP doit être rendu', ?, 999, 'due', 'assign', ?)").run(Math.floor(Date.now() / 1000) - 864000, `${SITE}/mod/assign/view.php?id=777001`);
  assert.equal((await get('/api/calendar')).find((e) => e.id === 990001).overdue, false);
});
