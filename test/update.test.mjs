import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { freshRuntime } from './helpers.mjs';
import { startMock } from './mock-server.mjs';

// Faux GitHub : une réponse programmable, un compteur de requêtes et les en-têtes reçus.
let reply = { status: 200, body: {} };
const hits = [];
const gh = createServer((req, res) => {
  hits.push({ url: req.url, headers: req.headers });
  if (reply.hang) return; // ne répond jamais
  res.writeHead(reply.status, { 'content-type': 'application/json' });
  res.end(typeof reply.body === 'string' ? reply.body : JSON.stringify(reply.body));
});
await new Promise((ok) => gh.listen(0, '127.0.0.1', ok));
const UPDATE_URL = `http://127.0.0.1:${gh.address().port}/repos/x/y/releases/latest`;
const mock = await startMock({ courses: 1, assignmentsPerCourse: 1 });
after(() => { gh.closeAllConnections(); gh.close(); mock.close(); });

const { VERSION } = await import('../src/version.mjs');
const { isNewer, parseTag, checkUpdate, updateInfo } = await import('../src/update.mjs');
const { getMeta, setMeta } = await import('../src/db.mjs');
const { createApp } = await import('../src/app.mjs');
const { tick } = await import('../src/sync.mjs');

const release = (tag, url = `https://github.com/SphyserX/ecampus-open/releases/tag/${tag}`) => ({ tag_name: tag, html_url: url, body: 'notes', name: tag });
const setup = (env = {}) => { hits.length = 0; reply = { status: 200, body: release('v9.9.9') }; return freshRuntime({ UPDATE_CHECK: 'on', UPDATE_URL, ECAMPUS_URL: mock.url, ...env }); };
const DAY = 86400;

test('VERSION est celle de package.json', () => {
  assert.equal(VERSION, JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version);
  assert.match(VERSION, /^\d+\.\d+\.\d+$/);
});

test('parseTag : accepte v1.2.3, 1.2, 2 ; refuse le reste', () => {
  assert.deepEqual(parseTag('v1.2.3'), [1, 2, 3]);
  assert.deepEqual(parseTag('1.2'), [1, 2, 0]);
  assert.deepEqual(parseTag('2'), [2, 0, 0]);
  for (const bad of ['', 'latest', 'v1.2.3-beta', '1.2.3.4', 'v1..2', '<script>', null, undefined, 12, 'v1.2.3\n', '9'.repeat(40)]) assert.equal(parseTag(bad), null, String(bad));
});

test('isNewer : comparaison numérique, pas alphabétique', () => {
  assert.equal(isNewer('v1.0.1', '1.0.0'), true);
  assert.equal(isNewer('v1.10.0', '1.9.0'), true, '10 > 9');
  assert.equal(isNewer('2.0.0', '1.99.99'), true);
  assert.equal(isNewer('v1.0.0', '1.0.0'), false);
  assert.equal(isNewer('v0.9.0', '1.0.0'), false);
  assert.equal(isNewer('n-importe-quoi', '1.0.0'), false);
});

test('nouvelle release : mémorisée, et updateInfo la décrit', async () => {
  const rt = setup();
  const now = 1_000_000;
  await checkUpdate(now);
  assert.equal(hits.length, 1);
  assert.equal(hits[0].headers['user-agent'], 'ecampus-open');
  assert.ok(!hits[0].headers.cookie && !hits[0].headers.authorization, 'aucun identifiant n\'est envoyé');
  assert.deepEqual(updateInfo(), { current: VERSION, latest: '9.9.9', url: 'https://github.com/SphyserX/ecampus-open/releases/tag/v9.9.9' });
  assert.equal(Number(getMeta('update_checked')), now);
  void rt;
});

test('au plus un contrôle par 24 h ; le suivant part après 24 h', async () => {
  setup();
  await checkUpdate(5_000_000);
  await checkUpdate(5_000_000 + 60);
  await checkUpdate(5_000_000 + DAY - 1);
  assert.equal(hits.length, 1);
  await checkUpdate(5_000_000 + DAY);
  assert.equal(hits.length, 2);
});

test('déjà à jour ou en avance : pas de mise à jour proposée', async () => {
  setup();
  reply.body = release(`v${VERSION}`);
  await checkUpdate(1);
  assert.equal(updateInfo(), null);
  setup();
  reply.body = release('v0.0.1');
  await checkUpdate(1);
  assert.equal(updateInfo(), null);
});

test('aucune release publiée (404) : pas d\'erreur, pas de bandeau', async () => {
  setup();
  reply = { status: 404, body: { message: 'Not Found' } };
  await checkUpdate(1);
  assert.equal(updateInfo(), null);
  assert.equal(Number(getMeta('update_checked')), 1);
});

test('une release retirée ensuite efface la proposition', async () => {
  setup();
  await checkUpdate(1);
  assert.ok(updateInfo());
  reply = { status: 404, body: {} };
  await checkUpdate(1 + DAY);
  assert.equal(updateInfo(), null);
});

test('échec réseau, 500, JSON cassé, délai dépassé : silencieux, la proposition précédente reste, nouvel essai dans l\'heure', async () => {
  setup();
  await checkUpdate(10);
  const before = updateInfo();
  assert.ok(before);
  for (const bad of [{ status: 500, body: 'oops' }, { status: 200, body: '{pas du json' }, { status: 200, body: '"une chaîne"' }, { status: 502, body: 'bad gateway' }]) {
    reply = bad;
    const t = 10 + DAY;
    await assert.doesNotReject(checkUpdate(t));
    assert.deepEqual(updateInfo(), before, `proposition conservée après ${bad.status} ${String(bad.body).slice(0, 12)}`);
    // L'échec ne bloque pas 24 h : le prochain essai est permis une heure plus tard.
    const n = hits.length;
    await checkUpdate(t + 60);
    assert.equal(hits.length, n, 'pas de rafale d\'essais');
    await checkUpdate(t + 3600);
    assert.equal(hits.length, n + 1, 'nouvel essai après une heure');
    setMeta('update_checked', '0');
  }
});

test('serveur qui ne répond pas : le contrôle abandonne vite et ne lève pas', { timeout: 20000 }, async () => {
  setup();
  reply = { hang: true };
  const t0 = Date.now();
  await assert.doesNotReject(checkUpdate(1));
  assert.ok(Date.now() - t0 < 6000, `abandon en ${Date.now() - t0} ms`);
  assert.equal(updateInfo(), null);
});

test('réponse hostile : tag ou lien invalide refusé, rien n\'est mémorisé', async () => {
  for (const body of [
    release('v9.9.9', 'javascript:alert(1)'),
    release('v9.9.9', 'https://evil.example/phish'),
    release('v9.9.9', 'https://github.com.evil.example/x'),
    release('v9.9.9', 'http://github.com/SphyserX/ecampus-open'),
    release('<img src=x onerror=alert(1)>'),
    release('v9.9.9-rc1'),
    { tag_name: 'v9.9.9' },
    { html_url: 'https://github.com/a/b' },
    {},
  ]) {
    setup();
    reply.body = body;
    await checkUpdate(1);
    assert.equal(updateInfo(), null, JSON.stringify(body));
  }
});

test('UPDATE_CHECK=off : aucune requête, aucune proposition, même si une ancienne est en base', async () => {
  const rt = setup();
  await checkUpdate(1);
  assert.ok(updateInfo());
  rt.env.UPDATE_CHECK = 'off'; // même base : la proposition est toujours stockée
  assert.equal(getMeta('update_latest'), '9.9.9');
  hits.length = 0;
  await checkUpdate(1 + 10 * DAY);
  assert.equal(hits.length, 0);
  assert.equal(updateInfo(), null, 'une proposition déjà stockée n\'est plus montrée');
  rt.env.UPDATE_CHECK = 'on';
  assert.ok(updateInfo(), 'et revient dès que le contrôle est réactivé');
});

test('par défaut (variable absente), le contrôle vise l\'API des releases du dépôt officiel', async () => {
  const rt = freshRuntime({});
  rt.env.UPDATE_CHECK = undefined;
  const realFetch = globalThis.fetch;
  const seen = [];
  globalThis.fetch = async (url) => { seen.push(String(url)); return new Response('{}', { status: 404 }); };
  try { await checkUpdate(1); } finally { globalThis.fetch = realFetch; }
  assert.deepEqual(seen, ['https://api.github.com/repos/SphyserX/ecampus-open/releases/latest']);
});

test('étiquette qui n\'est pas une version (v2.0.0-fr, release-2, v1.2.3.4) : ce qui était annoncé est conservé, pas de rafale horaire', async () => {
  setup();
  await checkUpdate(100);
  assert.ok(updateInfo());
  for (const tag of ['v2.0.0-fr', 'release-2', 'v1.2.3.4']) {
    reply.body = release(tag);
    const t = 100 + DAY;
    setMeta('update_checked', '0');
    await checkUpdate(t);
    assert.equal(updateInfo()?.latest, '9.9.9', `${tag} : la proposition connue reste`);
    const n = hits.length;
    await checkUpdate(t + 3600);
    assert.equal(hits.length, n, `${tag} : contrôle réussi, prochain dans 24 h et non dans l'heure`);
  }
});

test('passages qui se chevauchent : une seule requête', async () => {
  setup();
  await Promise.all([checkUpdate(1), checkUpdate(1), checkUpdate(2), tick({ minutes: 45 })]);
  assert.equal(hits.length, 1);
  assert.equal(updateInfo()?.latest, '9.9.9');
});

test('UPDATE_CHECK vide (.env.example) ou « on » : le contrôle reste actif ; off, 0, false, OFF : coupé', async () => {
  for (const [v, active] of [['', true], ['on', true], ['oui', true], ['off', false], ['OFF', false], [' off ', false], ['0', false], ['false', false]]) {
    setup({ UPDATE_CHECK: v });
    await checkUpdate(1);
    assert.equal(hits.length, active ? 1 : 0, `UPDATE_CHECK=${JSON.stringify(v)}`);
  }
});

test('tick() lance le contrôle, une seule fois dans la journée', async () => {
  setup();
  await tick({ minutes: 45 });
  await tick({ minutes: 45 });
  await tick({ minutes: 45 });
  assert.equal(hits.length, 1);
  assert.equal(updateInfo()?.latest, '9.9.9');
});

test('/api/overview : version et update, derrière le mot de passe', async () => {
  setup({ APP_PASSWORD: 'un-mot-de-passe-test' });
  await checkUpdate(Math.floor(Date.now() / 1000));
  const app = createApp();
  assert.equal((await app.request('/api/overview')).status, 401, 'sans session, rien n\'est révélé');
  const login = await app.request('/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ password: 'un-mot-de-passe-test' }) });
  const cookie = login.headers.get('set-cookie').split(';')[0];
  const ov = await (await app.request('/api/overview', { headers: { cookie } })).json();
  assert.equal(ov.version, VERSION);
  assert.deepEqual(ov.update, { current: VERSION, latest: '9.9.9', url: 'https://github.com/SphyserX/ecampus-open/releases/tag/v9.9.9' });
  // À jour : le champ reste présent mais vide.
  reply.body = release(`v${VERSION}`);
  setMeta('update_latest', ''); setMeta('update_url', ''); // installation qui n'avait rien annoncé avant
  setMeta('update_checked', '0');
  await checkUpdate(Math.floor(Date.now() / 1000));
  const ov2 = await (await app.request('/api/overview', { headers: { cookie } })).json();
  assert.equal(ov2.update, null);
  assert.equal(ov2.version, VERSION);
});

test('date de dernier contrôle dans le futur (horloge déréglée) : ne bloque pas le contrôle', async () => {
  setup();
  setMeta('update_checked', String(5 * DAY));
  await checkUpdate(1000);
  assert.equal(hits.length, 1);
  assert.equal(Number(getMeta('update_checked')), 1000);
});

test('tick() : le contrôle part même si la tranche de synchro lève une erreur', async () => {
  setup();
  const boom = { get budget() { throw new Error('boom'); }, minutes: 45 };
  await assert.rejects(tick(boom), /boom/);
  assert.equal(hits.length, 1);
  assert.equal(updateInfo()?.latest, '9.9.9');
});

const captureWarn = async (fn) => { const seen = []; const w = console.warn; console.warn = (...a) => seen.push(a.join(' ')); try { await fn(); } finally { console.warn = w; } return seen; };

test('UPDATE_URL qui répond 404 : une ligne dans les journaux ; étiquette ignorée : une ligne aussi', async () => {
  setup();
  reply = { status: 404, body: {} };
  const a = await captureWarn(() => checkUpdate(1));
  assert.equal(a.length, 1); assert.match(a[0], /répond 404/);
  setup();
  reply.body = release('v1.2.0-rc1');
  const b = await captureWarn(() => checkUpdate(1));
  assert.equal(b.length, 1); assert.match(b[0], /étiquette "v1\.2\.0-rc1" ignorée/);
  setup();
  reply.body = release('x'.repeat(500));
  const c = await captureWarn(() => checkUpdate(1));
  assert.ok(c[0].length < 200, 'étiquette tronquée dans le journal');
});

test('tick() : pas de contrôle sur une tranche qui a épuisé son budget, il part à la tranche qui termine', async () => {
  const { MOCK_TOKEN } = await import('../scripts/mock-moodle.mjs');
  setup();
  setMeta('ecampus_token', MOCK_TOKEN);
  const first = await tick({ budget: 2, minutes: 45 });
  assert.equal(first.done, false, 'la synchro a encore des tâches');
  assert.equal(hits.length, 0, 'pas de contrôle pendant que le budget est épuisé');
  for (let i = 0; i < 60 && !(await tick({ minutes: 45 })).done; i++);
  assert.equal(hits.length, 1);
});

test('échec du contrôle (500, réseau) : une ligne dans les journaux avec le statut, nouvel essai dans l\'heure', async () => {
  setup();
  reply = { status: 500, body: 'oops' };
  const seen = await captureWarn(() => checkUpdate(1));
  assert.equal(seen.length, 1);
  assert.match(seen[0], /contrôle échoué \(GitHub 500\)/);
});

test('limite de débit GitHub (403, 429) : une ligne dans les journaux, pas de nouvel essai avant 24 h', async () => {
  for (const status of [403, 429]) {
    setup();
    reply = { status, body: { message: 'rate limit' } };
    const seen = await captureWarn(() => checkUpdate(1));
    assert.equal(seen.length, 1); assert.match(seen[0], new RegExp(`GitHub répond ${status}`));
    await checkUpdate(1 + 3600); await checkUpdate(DAY - 1);
    assert.equal(hits.length, 1, `${status} : pas de réessai horaire`);
    await checkUpdate(1 + DAY);
    assert.equal(hits.length, 2, `${status} : réessai après 24 h`);
  }
});

test('l\'annonce suit « latest » : une release publiée par erreur puis retirée ne reste pas, une version plus basse la remplace', async () => {
  setup();
  reply.body = release('v9.0.0');
  await checkUpdate(1);
  assert.equal(updateInfo().latest, '9.0.0');
  reply.body = release('v1.9.5'); // 9.0.0 supprimée : GitHub désigne maintenant 1.9.5
  await checkUpdate(1 + DAY);
  assert.deepEqual([updateInfo().latest, updateInfo().url.slice(-6)], ['1.9.5', 'v1.9.5']);
});
