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
const deposit = async (id, names, { keep = [], base = [] } = {}) => {
  const form = new FormData();
  form.set('keep', JSON.stringify(keep)); form.set('base', JSON.stringify(base));
  for (const n of names) form.append('file', new Blob(['mon travail']), n);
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
