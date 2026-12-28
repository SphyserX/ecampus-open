// Protections des routes : tailles de requête, hôte, cadre, adresse publique, essais comptés, hôte de connexion.
import { test, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { freshRuntime } from './helpers.mjs';
import { startMock } from './mock-server.mjs';
import { MOCK_TOKEN } from '../scripts/mock-moodle.mjs';

const mock = await startMock({ courses: 1, assignmentsPerCourse: 3 });
after(() => mock.close());
const PASS = 'un-mot-de-passe-test';
const rt = freshRuntime({ ECAMPUS_URL: mock.url, SCODOC_URL: `${mock.url}/scodoc`, APP_PASSWORD: PASS, MAX_UPLOAD_MB: '1' });
const { createApp } = await import('../server/app.mjs');
const { getMeta, setMeta } = await import('../server/db.mjs');
const { saveCredentials } = await import('../server/scodoc.mjs');
const sync = { ...await import('../core/sync.mjs'), ...await import('../server/planner.mjs') };
const app = createApp();

const send = (method, body, headers = {}) => ({ method, headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });
const login = await app.request('/api/auth/login', send('POST', { password: PASS }));
const cookie = login.headers.getSetCookie().map((s) => s.split(';')[0]).join('; ');
const req = (path, init = {}) => app.request(path, { ...init, headers: { cookie, ...(init.headers ?? {}) } });
const fails = (key) => JSON.parse(getMeta(key) || 'null')?.n ?? 0;
beforeEach(() => rt.sql.exec("DELETE FROM meta WHERE key LIKE '%_fail%'"));

// Corps envoyé par morceaux, sans content-length ; « read » compte les octets réellement demandés.
function chunked(total) {
  const state = { read: 0 };
  state.body = new ReadableStream({
    pull(ctl) {
      if (state.read >= total) return ctl.close();
      const n = Math.min(1024, total - state.read);
      state.read += n;
      ctl.enqueue(new Uint8Array(n).fill(32));
    },
  }, { highWaterMark: 0 });
  return state;
}
const stream = (body, headers = {}) => ({ method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body, duplex: 'half' });

test('connexion : corps de plus de 4096 octets refusé sans être lu en entier, même verrouillé', async () => {
  const declared = chunked(5_000_000);
  const r = await app.request('/api/auth/login', stream(declared.body, { 'content-length': '5000000' }));
  assert.equal(r.status, 413);
  assert.equal(declared.read, 0, 'taille annoncée trop grosse : rien lu');
  const blind = chunked(5_000_000);
  assert.equal((await app.request('/api/auth/login', stream(blind.body))).status, 413);
  assert.ok(blind.read < 10_000, `lecture arrêtée à la limite (${blind.read} octets lus)`);
  for (let i = 0; i < 5; i++) await app.request('/api/auth/login', send('POST', { password: 'faux' }));
  assert.equal((await app.request('/api/auth/login', send('POST', { password: PASS }))).status, 429);
  const locked = chunked(5_000_000);
  assert.equal((await app.request('/api/auth/login', stream(locked.body))).status, 413);
  assert.ok(locked.read < 10_000);
});

test('sans session, un gros corps sur une autre route : 401 sans lecture', async () => {
  const s = chunked(5_000_000);
  assert.equal((await app.request('/api/push/trace', stream(s.body))).status, 401);
  assert.equal(s.read, 0);
});

test('avec session : 256 Ko au plus hors dépôt, une note de 20 000 caractères passe', async () => {
  const s = chunked(2_000_000);
  assert.equal((await req('/api/push/trace', stream(s.body))).status, 413);
  assert.ok(s.read < 300_000, `${s.read} octets lus`);
  assert.equal((await req('/api/assignments/1/note', send('PUT', { body: 'é'.repeat(20000) }))).status, 200);
});

async function assignmentId() {
  if (!getMeta('ecampus_token')) {
    assert.equal((await req('/api/token', send('POST', { value: MOCK_TOKEN }))).status, 200);
    while (!(await sync.stepSync()).done);
  }
  return (await (await req('/api/overview')).json()).assignments[0].id;
}
// Formulaire de dépôt envoyé par morceaux (sans content-length).
function deposit(id, size, fields = {}) {
  const form = new FormData();
  for (const [k, v] of Object.entries({ keep: '[]', base: '[]', ...fields })) form.set(k, v);
  form.append('file', new Blob([new Uint8Array(size)]), 'rendu.pdf');
  const r = new Response(form);
  return req(`/api/assignments/${id}/deposit`, { method: 'POST', headers: { 'content-type': r.headers.get('content-type') }, body: r.body, duplex: 'half' });
}

test('dépôt par morceaux : au-delà de MAX_UPLOAD_MB refusé avec la limite, un dépôt normal passe', async () => {
  const id = await assignmentId();
  for (const size of [3_000_000, 1024 * 1024 + 1000]) {
    const r = await deposit(id, size);
    assert.equal(r.status, 413, `${size} octets`);
    assert.equal((await r.json()).error, 'Dépôt trop gros (1 Mo au plus sur cette installation).');
  }
  const ok = await deposit(id, 2000);
  assert.equal(ok.status, 200, await ok.clone().text());
  assert.equal((await ok.json()).ok, true);
});

test('dépôt : « keep » ou « base » mal formé, 400', async () => {
  const id = await assignmentId();
  for (const fields of [{ keep: '[oups' }, { base: '{' }, { keep: '5' }]) {
    const r = await deposit(id, 10, fields);
    assert.equal(r.status, 400, JSON.stringify(fields));
    assert.equal((await r.json()).error, 'formulaire illisible');
  }
});

test('sans mot de passe : seuls 127.0.0.1, localhost et [::1] sont servis', async () => {
  const status = async (host, path = '/api/notif-prefs', init) => (await app.request(`http://${host}${path}`, init)).status;
  assert.equal(await status('attaquant.test'), 401, 'avec mot de passe : la session suffit à protéger');
  rt.env.APP_PASSWORD = '';
  try {
    assert.equal(await status('attaquant.test'), 403);
    assert.equal(await status('attaquant.test:3000', '/api/auth/state'), 403);
    for (const path of ['/%61pi/notif-prefs', '/a%70i/overview', '/%61%70%69/auth/state', '/%61pi/file?u=x']) assert.equal(await status('attaquant.test', path), 403, path);
    assert.equal(await status('127.0.0.1', '/%61pi/notif-prefs'), 200, 'le routeur décode bien ce chemin');
    assert.equal(await status('attaquant.test', '/api/assignments/1/note', send('PUT', { body: 'x' }, { origin: 'http://attaquant.test' })), 403);
    for (const host of ['127.0.0.1:3000', 'localhost:3000', '[::1]:3000']) assert.equal(await status(host), 200, host);
    assert.equal(await status('attaquant.test', '/api/health'), 200);
    rt.env.ALLOW_NO_PASSWORD = '1';
    assert.equal(await status('attaquant.test'), 200);
  } finally { rt.env.APP_PASSWORD = PASS; delete rt.env.ALLOW_NO_PASSWORD; }
});

test('adresse publique : apprise après la session seulement, hôte au bon format', async () => {
  setMeta('public_origin', '');
  const h = (host) => ({ 'x-forwarded-proto': 'https', 'x-forwarded-host': host });
  for (const path of ['/api/health', '/api/auth/state', '/api/overview', '/']) await app.request(path, { headers: h('attaquant.invalid') });
  await app.request('/api/auth/login', send('POST', { password: 'faux' }, h('attaquant.invalid')));
  assert.equal(getMeta('public_origin'), '', 'rien appris sans session');
  await req('/api/notif-prefs', { headers: h('mon-appli.example') });
  assert.equal(getMeta('public_origin'), 'https://mon-appli.example');
  for (const host of ['n importe quoi', 'a.test, b.test', 'a'.repeat(9000), 'a.test/chemin']) await req('/api/notif-prefs', { headers: h(host) });
  assert.equal(getMeta('public_origin'), 'https://mon-appli.example');
});

test('cadre interdit sur toutes les réponses sauf le relais de fichiers, qui varie selon le cookie', async () => {
  for (const [path, init] of [['/api/health'], ['/api/overview'], ['/api/inconnu'], ['/page'], ['/api/sync', { method: 'POST', headers: { origin: 'https://autre.test' } }]]) {
    assert.equal((await app.request(path, init)).headers.get('x-frame-options'), 'DENY', path);
  }
  assert.equal((await req('/api/overview')).headers.get('x-frame-options'), 'DENY');
  const file = await req('/api/file?u=' + encodeURIComponent(`${mock.url}/pluginfile.php/1/mod/c/0/doc.pdf`));
  await assignmentId();
  const pdf = await req('/api/file?u=' + encodeURIComponent(`${mock.url}/pluginfile.php/1/mod/c/0/doc.pdf`));
  assert.equal(file.headers.get('x-frame-options'), null);
  assert.equal(pdf.status, 200);
  assert.equal(pdf.headers.get('x-frame-options'), null);
  assert.equal(pdf.headers.get('vary'), 'Cookie');
});

const ROUTES = [
  ['sso_fail', 'connexion automatique', () => req('/api/token/login', send('POST', { username: 'etudiant', password: 'mauvais' }))],
  ['sso_fail', 'renouvellement', () => req('/api/settings/renew', send('PUT', { enabled: true, username: 'etudiant', password: 'mauvais' }))],
  ['scodoc_fail', 'notes', () => req('/api/settings/scodoc', send('PUT', { username: 'etudiant', password: 'mauvais' }))],
];

test('essais simultanés : cinq au plus atteignent le serveur de connexion', async () => {
  for (const [key, label, go] of ROUTES) {
    rt.sql.exec("DELETE FROM meta WHERE key LIKE '%_fail%'");
    const statuses = (await Promise.all(Array.from({ length: 30 }, go))).map((r) => r.status);
    assert.deepEqual([statuses.filter((s) => s === 400).length, statuses.filter((s) => s === 429).length], [5, 25], label);
    assert.equal(fails(key), 5, label);
  }
});

test('panne du serveur de connexion : l’essai est rendu', async () => {
  const saved = { ...rt.env };
  rt.env.ECAMPUS_URL = 'http://127.0.0.1:1'; rt.env.SCODOC_URL = 'http://127.0.0.1:1/scodoc';
  try {
    for (const [key, label, go] of ROUTES) {
      for (let i = 0; i < 7; i++) assert.notEqual((await go()).status, 429, label);
      assert.equal(fails(key), 0, label);
    }
  } finally { Object.assign(rt.env, saved); }
});

test('hôte de connexion eCampus changé : identifiants gardés non envoyés, saisie acceptée', async () => {
  await saveCredentials('etudiant', 'mot-de-passe-fictif');
  setMeta('sso_host', 'autre.example');
  const r = await req('/api/settings/renew', send('PUT', { enabled: true }));
  assert.equal(r.status, 400);
  assert.match((await r.json()).error, /autre\.example/);
  assert.equal(fails('sso_fail'), 0, 'pas compté comme un refus');
  const typed = { username: 'etudiant', password: 'mot-de-passe-fictif' };
  assert.equal((await req('/api/settings/renew', send('PUT', { enabled: true, ...typed }))).status, 200);
  setMeta('sso_host', 'autre.example');
  assert.equal((await req('/api/token/login', send('POST', typed))).status, 200);
});

test('hôte de connexion des bulletins changé : 400 avec le message, saisie acceptée', async () => {
  await saveCredentials('etudiant', 'mot-de-passe-fictif');
  setMeta('scodoc_host', 'autre.example');
  const r = await req('/api/settings/scodoc', send('PUT', { useStored: true }));
  assert.equal(r.status, 400);
  assert.match((await r.json()).error, /autre\.example/);
  assert.equal(fails('scodoc_fail'), 0);
  assert.equal((await req('/api/settings/scodoc', send('PUT', { username: 'etudiant', password: 'mot-de-passe-fictif' }))).status, 200);
});

test('session refusée : son cookie est effacé, celui de l’appareil reste', async () => {
  const cleared = (r) => r.headers.getSetCookie().filter((x) => /Max-Age=0/i.test(x)).map((x) => x.split('=')[0]);
  const old = { headers: { cookie: `ecampus_session=${Math.floor(Date.now() / 1000) + 999}.faux; ecampus_device=1.x` } };
  for (const path of ['/api/overview', '/api/file?u=x', '/api/auth/state']) assert.deepEqual(cleared(await app.request(path, old)), ['ecampus_session'], path);
  for (const path of ['/api/overview', '/api/auth/state']) {
    assert.deepEqual(cleared(await app.request(path)), [], `sans cookie : ${path}`);
    assert.deepEqual(cleared(await req(path)), [], `session valable : ${path}`);
  }
});

test('connexion automatique : token refusé par eCampus, 400 et hôte non retenu', async () => {
  setMeta('sso_host', ''); setMeta('sso_base', '');
  const real = globalThis.fetch;
  globalThis.fetch = async (url, o) => (String(url).includes('/webservice/rest/server.php') ? Response.json({ exception: 'x', errorcode: 'invalidtoken', message: 'non' }) : real(url, o));
  try {
    const r = await req('/api/token/login', send('POST', { username: 'etudiant', password: 'mot-de-passe-fictif' }));
    assert.equal(r.status, 400);
    assert.match((await r.json()).error, /eCampus refuse ce token \(invalidtoken\)/);
  } finally { globalThis.fetch = real; }
  assert.equal(getMeta('sso_host'), '');
  assert.equal((await req('/api/token/login', send('POST', { username: 'etudiant', password: 'mot-de-passe-fictif' }))).status, 200);
  assert.equal(getMeta('sso_host'), new URL(mock.url).host);
});
