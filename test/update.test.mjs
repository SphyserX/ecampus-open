import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { freshRuntime } from './helpers.mjs';
import { startMock } from './mock-server.mjs';

// Faux GitHub : une réponse programmable, un compteur de requêtes et les en-têtes reçus.
let reply = { status: 200, body: {} };
let notesReply = { status: 200, body: '' };
const hits = [];
const notesHits = [];
const gh = createServer((req, res) => {
  if (req.url.endsWith('/CHANGELOG.md')) {
    notesHits.push(req.url);
    res.writeHead(notesReply.status, { 'content-type': 'text/plain' });
    return res.end(notesReply.body);
  }
  hits.push({ url: req.url, headers: req.headers });
  if (reply.hang) return; // ne répond jamais
  res.writeHead(reply.status, { 'content-type': 'application/json' });
  res.end(typeof reply.body === 'string' ? reply.body : JSON.stringify(reply.body));
});
await new Promise((ok) => gh.listen(0, '127.0.0.1', ok));
const UPDATE_URL = `http://127.0.0.1:${gh.address().port}/repos/x/y/releases/latest`;
const UPDATE_NOTES_URL = `http://127.0.0.1:${gh.address().port}/raw/v{version}/CHANGELOG.md`;
const mock = await startMock({ courses: 1, assignmentsPerCourse: 1 });
after(() => { gh.closeAllConnections(); gh.close(); mock.close(); });

const { VERSION } = await import('../server/version.mjs');
const { isNewer, parseTag, checkUpdate, searchUpdate, updateInfo } = await import('../server/update.mjs');
const { getMeta, setMeta } = await import('../server/db.mjs');
const { createApp } = await import('../server/app.mjs');
const { tick } = await import('../server/planner.mjs');

const release = (tag, url = `https://github.com/SphyserX/ecampus-open/releases/tag/${tag}`) => ({ tag_name: tag, html_url: url, body: 'notes', name: tag });
const setup = (env = {}) => { hits.length = 0; notesHits.length = 0; reply = { status: 200, body: release('v9.9.9') }; notesReply = { status: 404, body: '' }; return freshRuntime({ UPDATE_CHECK: 'on', UPDATE_URL, UPDATE_NOTES_URL, ECAMPUS_URL: mock.url, ...env }); };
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

test('recherche à la demande : sans attendre 24 h, une requête par minute au plus, échec dit', async () => {
  setup();
  await checkUpdate(5_000_000);
  assert.equal((await searchUpdate(5_000_100)).update.latest, '9.9.9');
  assert.equal(hits.length, 2);
  assert.equal((await searchUpdate(5_000_130)).result, 'ok');
  assert.equal(hits.length, 2, 'appuis répétés : pas de nouvelle requête');
  reply = { status: 429, body: {} };
  assert.equal((await searchUpdate(5_000_300)).result, 'limited');
  reply = { status: 500, body: {} };
  assert.equal((await searchUpdate(5_000_400)).result, 'error');
  assert.equal(updateInfo().latest, '9.9.9', 'ce qui était connu reste');
  reply = { status: 200, body: release(`v${VERSION}`) };
  assert.deepEqual(await searchUpdate(5_000_500), { result: 'ok', update: null });
  setup({ UPDATE_CHECK: 'off' });
  assert.equal((await searchUpdate(1)).result, 'off');
  assert.equal(hits.length, 0);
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

// Sans UPDATE_URL : github.com/<dépôt>/releases/latest, dont la redirection donne l'étiquette (pas de quota d'API par adresse IP).
const withFetch = async (handler, fn) => {
  const realFetch = globalThis.fetch;
  const seen = [];
  globalThis.fetch = async (url, init = {}) => { seen.push({ url: String(url), init }); return handler(String(url), init); };
  try { await fn(); } finally { globalThis.fetch = realFetch; }
  return seen;
};
const redirectTo = (location) => () => new Response(null, { status: 302, headers: { location } });
const OFFICIAL = 'https://github.com/SphyserX/ecampus-open';
const defaults = () => { const rt = freshRuntime({}); rt.env.UPDATE_CHECK = undefined; return rt; };

test('par défaut (variable absente), le contrôle lit la redirection de github.com/…/releases/latest, sans la suivre', async () => {
  defaults();
  const seen = await withFetch(redirectTo(`${OFFICIAL}/releases/tag/v9.9.9`), () => checkUpdate(1));
  assert.equal(seen.length, 2, 'la release, puis ses notes');
  assert.equal(seen[0].url, `${OFFICIAL}/releases/latest`);
  assert.equal(seen[1].url, 'https://raw.githubusercontent.com/SphyserX/ecampus-open/v9.9.9/CHANGELOG.md', 'notes lues au tag exact de la release');
  assert.equal(seen[0].init.redirect, 'manual');
  assert.equal(seen[0].init.headers['user-agent'], 'ecampus-open');
  assert.deepEqual(updateInfo(), { current: VERSION, latest: '9.9.9', url: `${OFFICIAL}/releases/tag/v9.9.9` });
  assert.equal(Number(getMeta('update_checked')), 1);
});

test('par défaut : dépôt sans release (redirection vers /releases) ou introuvable (404) : pas de bandeau, prochain contrôle dans 24 h', async () => {
  for (const handler of [redirectTo(`${OFFICIAL}/releases`), () => new Response('Not Found', { status: 404 })]) {
    defaults();
    setMeta('update_latest', '9.9.9'); setMeta('update_url', `${OFFICIAL}/releases/tag/v9.9.9`); // release retirée depuis
    await withFetch(handler, () => checkUpdate(1));
    assert.equal(updateInfo(), null);
    assert.equal(Number(getMeta('update_checked')), 1);
  }
});

test('par défaut : redirection hostile ou inattendue refusée, rien n\'est mémorisé, nouvel essai dans l\'heure', async () => {
  for (const location of [
    'https://evil.example/SphyserX/ecampus-open/releases/tag/v9.9.9',
    'https://github.com.evil.example/SphyserX/ecampus-open/releases/tag/v9.9.9',
    'http://github.com/SphyserX/ecampus-open/releases/tag/v9.9.9',
    'https://github.com/autre/depot/releases/tag/v9.9.9',
    'https://github.com/SphyserX/ecampus-open/releases/tag/v9.9.9/../../x',
    'https://github.com/login?return_to=x',
    'javascript:alert(1)',
  ]) {
    defaults();
    await withFetch(redirectTo(location), () => checkUpdate(1000));
    assert.equal(updateInfo(), null, location);
    assert.equal(Number(getMeta('update_checked')), 1000 - DAY + 3600, `${location} : nouvel essai dans l'heure`);
  }
  defaults();
  await withFetch(() => new Response('<html>', { status: 200 }), () => checkUpdate(1000));
  assert.equal(updateInfo(), null, '200 sans redirection');
});

test('par défaut : étiquette qui n\'est pas une version : ignorée, ce qui était annoncé reste', async () => {
  defaults();
  setMeta('update_latest', '9.9.9'); setMeta('update_url', `${OFFICIAL}/releases/tag/v9.9.9`);
  await withFetch(redirectTo(`${OFFICIAL}/releases/tag/v10.0.0-rc1`), () => checkUpdate(1));
  assert.equal(updateInfo()?.latest, '9.9.9');
  assert.equal(Number(getMeta('update_checked')), 1);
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

// Le quota de GitHub est compté par adresse IP, et un Worker sort par des adresses partagées avec d'autres clients
// de Cloudflare : un 403 ne dit rien de cette installation, l'essai suivant sort souvent par une autre adresse.
test('limite de débit GitHub (403, 429) : une ligne dans les journaux, nouvel essai dans l\'heure, la proposition précédente reste', async () => {
  for (const status of [403, 429]) {
    setup();
    await checkUpdate(10);
    reply = { status, body: { message: 'rate limit' } };
    setMeta('update_checked', '0');
    const t = 10 + DAY;
    const seen = await captureWarn(() => checkUpdate(t));
    assert.equal(seen.length, 1); assert.match(seen[0], new RegExp(`GitHub répond ${status}.*dans une heure`));
    assert.equal(updateInfo()?.latest, '9.9.9', `${status} : proposition conservée`);
    await checkUpdate(t + 60);
    assert.equal(hits.length, 2, `${status} : pas de rafale`);
    await checkUpdate(t + 3600);
    assert.equal(hits.length, 3, `${status} : réessai après une heure`);
  }
});

test('par défaut : limite de débit de github.com (429) : nouvel essai dans l\'heure', async () => {
  defaults();
  await withFetch(() => new Response('slow down', { status: 429 }), () => checkUpdate(1000));
  assert.equal(Number(getMeta('update_checked')), 1000 - DAY + 3600);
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

test('notes de version : la section de la version disponible est jointe à updateInfo', async () => {
  setup();
  notesReply = { status: 200, body: '# Journal\n\n## 9.9.9\n\n- Nouveau truc.\n\n## 1.0.0\n- Vieux.\n' };
  await checkUpdate(1);
  assert.deepEqual(notesHits, ['/raw/v9.9.9/CHANGELOG.md']);
  assert.equal(updateInfo().notes, '- Nouveau truc.');
  setMeta('update_checked', '0');
  await checkUpdate(1 + DAY);
  assert.equal(notesHits.length, 1, 'notes déjà connues pour cette version : pas relues');
});

test('notes de version : absentes, illisibles ou sans section : le bandeau reste, sans notes', async () => {
  for (const r of [{ status: 404, body: '' }, { status: 500, body: 'x' }, { status: 200, body: '## 1.0.0\n- autre' }]) {
    setup();
    notesReply = r;
    await checkUpdate(1);
    assert.equal(updateInfo().latest, '9.9.9');
    assert.equal(updateInfo().notes, undefined, JSON.stringify(r));
  }
});

test('notes de version : jamais lues quand l\'installation est à jour', async () => {
  setup();
  reply.body = release(`v${VERSION}`);
  notesReply = { status: 200, body: `## ${VERSION}\n- x` };
  await checkUpdate(1);
  assert.equal(notesHits.length, 0);
});

test('notes de version : celles d\'une version précédente ne sont pas montrées pour la nouvelle', async () => {
  setup();
  notesReply = { status: 200, body: '## 9.9.9\n- neuf-neuf' };
  await checkUpdate(1);
  reply.body = release('v9.9.10');
  notesReply = { status: 404, body: '' };
  setMeta('update_checked', '0');
  await checkUpdate(1 + DAY);
  assert.equal(updateInfo().latest, '9.9.10');
  assert.equal(updateInfo().notes, undefined);
});
