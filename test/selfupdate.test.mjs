import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createHash } from 'node:crypto';
import { freshRuntime } from './helpers.mjs';

// Faux Cloudflare : contrôle chaque requête comme l'API réelle et garde ce qui a été déployé.
const cf = { token: 'cf-token-de-test', accounts: [{ id: 'acc1', name: 'Compte' }], scripts: [{ id: 'ecampus', migration_tag: 'v1' }], known: new Set(), deployed: null, calls: [], fail: null, uploads: 0 };
const hashOf = (path, b64) => createHash('sha256').update(b64 + (path.match(/\.([^./]+)$/)?.[1] ?? '')).digest('hex').slice(0, 32);
const readBody = (req) => new Promise((ok) => { const c = []; req.on('data', (d) => c.push(d)); req.on('end', () => ok(Buffer.concat(c))); });
const env = (res, status, result, errors = []) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify({ success: status < 400, errors, messages: [], result })); };
let manifest = null;
let pending = null;
const api = createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  const p = url.pathname.replace(/^\/client\/v4/, '');
  const body = await readBody(req);
  cf.calls.push(`${req.method} ${p}`);
  if (cf.fail && cf.fail.path === p) return env(res, cf.fail.status, null, [{ code: 10000, message: cf.fail.message }]);
  const auth = req.headers.authorization;
  if (p === '/accounts/acc1/workers/assets/upload') {
    if (auth !== 'Bearer upload-jwt') return env(res, 401, null, [{ code: 10001, message: 'mauvais jeton de session' }]);
    assert.equal(url.searchParams.get('base64'), 'true');
    const form = await new Request('http://x', { method: 'POST', headers: { 'content-type': req.headers['content-type'] }, body }).formData();
    for (const [hash, file] of form.entries()) {
      const b64 = await file.text();
      const path = Object.keys(manifest).find((k) => manifest[k].hash === hash);
      assert.ok(path, `empreinte inconnue ${hash}`);
      assert.equal(hashOf(path, b64), hash, `empreinte de ${path}`);
      assert.equal(Buffer.from(b64, 'base64').length, manifest[path].size, `taille de ${path}`);
      pending.delete(hash);
      cf.uploads++;
    }
    return pending.size ? env(res, 202, {}) : env(res, 201, { jwt: 'completion-jwt' });
  }
  if (auth !== `Bearer ${cf.token}`) return env(res, 403, null, [{ code: 10000, message: 'Authentication error' }]);
  if (req.method === 'GET' && p === '/accounts') return env(res, 200, cf.accounts);
  if (req.method === 'GET' && p === '/accounts/acc1/workers/scripts') return env(res, 200, cf.scripts);
  if (req.method === 'POST' && p === '/accounts/acc1/workers/scripts/ecampus/assets-upload-session') {
    manifest = JSON.parse(body).manifest;
    for (const [k, v] of Object.entries(manifest)) {
      assert.ok(k.startsWith('/'), k);
      assert.match(v.hash, /^[0-9a-f]{32}$/);
      assert.equal(typeof v.size, 'number');
    }
    const todo = Object.values(manifest).map((v) => v.hash).filter((h) => !cf.known.has(h));
    pending = new Set(todo);
    const buckets = todo.length ? [todo.slice(0, 1), todo.slice(1)].filter((b) => b.length) : [];
    return env(res, 200, { jwt: todo.length ? 'upload-jwt' : 'completion-jwt', buckets });
  }
  if (req.method === 'PUT' && p === '/accounts/acc1/workers/scripts/ecampus') {
    const form = await new Request('http://x', { method: 'PUT', headers: { 'content-type': req.headers['content-type'] }, body }).formData();
    const metadata = JSON.parse(await form.get('metadata').text());
    const mod = form.get(metadata.main_module);
    cf.deployed = { metadata, module: await mod.text(), moduleType: mod.type };
    return env(res, 200, { id: 'ecampus', startup_time_ms: 5 });
  }
  env(res, 404, null, [{ code: 7003, message: `route inconnue ${req.method} ${p}` }]);
});
await new Promise((ok) => api.listen(0, '127.0.0.1', ok));
const CF_API_URL = `http://127.0.0.1:${api.address().port}/client/v4`;

// Faux GitHub : la release téléchargeable.
let bundleReply = null;
const gh = createServer((req, res) => {
  if (!bundleReply) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'content-type': 'application/octet-stream' });
  res.end(typeof bundleReply === 'string' ? bundleReply : JSON.stringify(bundleReply));
});
await new Promise((ok) => gh.listen(0, '127.0.0.1', ok));
const DOWNLOAD = `http://127.0.0.1:${gh.address().port}/download/v{version}/ecampus-worker.json`;
after(() => { api.closeAllConnections(); api.close(); gh.closeAllConnections(); gh.close(); });

const su = await import('../server/selfupdate.mjs');
const { setMeta, getMeta } = await import('../server/db.mjs');
const { VERSION } = await import('../server/version.mjs');
const { createApp } = await import('../server/app.mjs');

const b64 = (s) => Buffer.from(s).toString('base64');
const bundle = (o = {}) => ({
  format: 1, version: '9.9.9', main_module: 'index.js',
  modules: [{ name: 'index.js', type: 'application/javascript+module', text: 'export default { fetch() { return new Response("9.9.9"); } };' }],
  compatibility_date: '2026-12-01', compatibility_flags: ['nodejs_compat'],
  durable_objects: [{ name: 'ECAMPUS', class_name: 'EcampusDO' }],
  migrations: [{ tag: 'v1', new_sqlite_classes: ['EcampusDO'] }],
  assets_config: { not_found_handling: 'single-page-application', run_worker_first: ['/api/*'] },
  assets: [{ path: '/index.html', type: 'text/html', b64: b64('<!doctype html>9.9.9') }, { path: '/assets/app.js', type: 'text/javascript', b64: b64('console.log(1)') }, { path: '/LICENSE', type: 'text/plain', b64: b64('MIT') }],
  ...o,
});
const HOST = 'ecampus.mon-sous-domaine.workers.dev';
const setup = ({ platform = 'worker', env: e = {} } = {}) => {
  cf.known = new Set(); cf.deployed = null; cf.calls = []; cf.fail = null; cf.uploads = 0;
  cf.scripts = [{ id: 'ecampus', migration_tag: 'v1' }]; cf.accounts = [{ id: 'acc1', name: 'Compte' }];
  bundleReply = bundle();
  const rt = freshRuntime({ APP_PASSWORD: 'un-mot-de-passe-de-test', CF_API_URL, UPDATE_DOWNLOAD_URL: DOWNLOAD, ...e });
  rt.platform = platform;
  setMeta('update_latest', '9.9.9');
  setMeta('update_url', 'https://github.com/SphyserX/ecampus-open/releases/tag/v9.9.9');
  return rt;
};

test('validateBundle : accepte un paquet complet, refuse le reste', () => {
  assert.doesNotThrow(() => su.validateBundle(bundle(), '9.9.9'));
  for (const [label, b] of [
    ['format', bundle({ format: 2 })],
    ['version différente', bundle({ version: '9.9.8' })],
    ['module principal absent', bundle({ main_module: 'autre.js' })],
    ['type de module', bundle({ modules: [{ name: 'index.js', type: 'text/html', text: 'x' }] })],
    ['nom de module', bundle({ main_module: '../x.js', modules: [{ name: '../x.js', type: 'application/javascript+module', text: 'x' }] })],
    ['chemin d\'asset', bundle({ assets: [{ path: 'index.html', type: 'text/html', b64: b64('x') }] })],
    ['chemin d\'asset remontant', bundle({ assets: [{ path: '/../x', type: 'text/html', b64: b64('x') }] })],
    ['chemin d\'asset remontant au milieu', bundle({ assets: [{ path: '/a/../../x', type: 'text/html', b64: b64('x') }] })],
    ['segment vide', bundle({ assets: [{ path: '/a//b', type: 'text/html', b64: b64('x') }] })],
    ['point seul', bundle({ assets: [{ path: '/./a', type: 'text/html', b64: b64('x') }] })],
    ['base64 invalide', bundle({ assets: [{ path: '/a.html', type: 'text/html', b64: '***' }] })],
    ['Durable Object manquant', bundle({ durable_objects: [] })],
    ['migrations vides', bundle({ migrations: [] })],
    ['pas un objet', 'texte'],
  ]) assert.throws(() => su.validateBundle(b, '9.9.9'), Error, label);
});

test('assetHash : SHA-256 du base64 suivi de l\'extension, 32 caractères', async () => {
  assert.equal(await su.assetHash('/index.html', b64('x')), hashOf('/index.html', b64('x')));
  assert.equal(await su.assetHash('/LICENSE', b64('x')), hashOf('/LICENSE', b64('x')));
});

test('scriptFromHost : nom du Worker tiré de l\'adresse workers.dev, sinon null', () => {
  assert.equal(su.scriptFromHost('ecampus.mon-sous-domaine.workers.dev'), 'ecampus');
  assert.equal(su.scriptFromHost('Mon-Worker.abc.workers.dev'), 'mon-worker');
  assert.equal(su.scriptFromHost('appli.exemple.fr'), null);
  assert.equal(su.scriptFromHost('workers.dev'), null);
  assert.equal(su.scriptFromHost(''), null);
});

test('enregistrer le token : compte et Worker trouvés, token chiffré, jamais renvoyé', async () => {
  setup();
  const st = await su.setUpdateToken({ token: cf.token, host: HOST });
  assert.deepEqual(st, { available: true, configured: true, script: 'ecampus', source: 'app' });
  assert.ok(!JSON.stringify(st).includes(cf.token));
  assert.ok(!getMeta('selfupdate_token').includes(cf.token), 'chiffré en base');
  assert.deepEqual(su.updateStatus(), { available: true, configured: true, script: 'ecampus', source: 'app' });
});

test('enregistrer le token : refusé si Cloudflare le refuse, si le Worker est introuvable, ou si plusieurs comptes sans précision', async () => {
  setup();
  await assert.rejects(su.setUpdateToken({ token: 'mauvais', host: HOST }), /Cloudflare refuse ce token/);
  await assert.rejects(su.setUpdateToken({ token: cf.token, host: 'autre.x.workers.dev' }), /Worker « autre » introuvable/);
  assert.equal(getMeta('selfupdate_token'), null, 'Worker introuvable : rien n\'est gardé');
  assert.equal(su.updateStatus().configured, false);
  await assert.rejects(su.setUpdateToken({ token: cf.token, host: 'appli.exemple.fr' }), /nom du Worker/);
  cf.accounts = [{ id: 'acc1' }, { id: 'acc2' }];
  await assert.rejects(su.setUpdateToken({ token: cf.token, host: HOST }), /plusieurs comptes/);
  const st = await su.setUpdateToken({ token: cf.token, host: 'appli.exemple.fr', account: 'acc1', script: 'ecampus' });
  assert.equal(st.configured, true, 'compte et nom donnés à la main');
  assert.equal(getMeta('selfupdate_token') !== null, true);
  setup();
  await assert.rejects(su.setUpdateToken({ token: '', host: HOST }), /token/);
  await assert.rejects(su.setUpdateToken({ token: 'x'.repeat(300), host: HOST }), /token/);
  assert.equal(su.updateStatus().configured, false, 'rien n\'est gardé après un refus');
});

test('hors Cloudflare (Docker, Node) : indisponible, rien n\'est appelé', async () => {
  setup({ platform: 'node' });
  assert.deepEqual(su.updateStatus(), { available: false, configured: false, script: null, source: null });
  await assert.rejects(su.setUpdateToken({ token: cf.token, host: HOST }), /Cloudflare/);
  await assert.rejects(su.applyUpdate(), /Cloudflare/);
  assert.deepEqual(cf.calls, []);
});

test('mise à jour : télécharge la release, envoie les fichiers manquants puis le script, en gardant variables et secrets', async () => {
  setup();
  await su.setUpdateToken({ token: cf.token, host: HOST });
  cf.known = new Set([hashOf('/LICENSE', b64('MIT'))]); // déjà chez Cloudflare : pas renvoyé
  cf.calls = [];
  const r = await su.applyUpdate();
  assert.deepEqual(r, { ok: true, from: VERSION, to: '9.9.9' });
  assert.equal(cf.uploads, 2, 'seuls les fichiers inconnus sont envoyés');
  const m = cf.deployed.metadata;
  assert.equal(m.main_module, 'index.js');
  assert.equal(cf.deployed.moduleType, 'application/javascript+module');
  assert.match(cf.deployed.module, /9\.9\.9/);
  assert.equal(m.compatibility_date, '2026-12-01');
  assert.deepEqual(m.compatibility_flags, ['nodejs_compat']);
  assert.deepEqual(m.bindings, [{ type: 'durable_object_namespace', name: 'ECAMPUS', class_name: 'EcampusDO' }]);
  assert.deepEqual(m.keep_bindings.sort(), ['json', 'plain_text', 'secret_key', 'secret_text']);
  assert.deepEqual(m.assets, { jwt: 'completion-jwt', config: { not_found_handling: 'single-page-application', run_worker_first: ['/api/*'] } });
  assert.equal(m.migrations, undefined, 'même étiquette de migration : rien à migrer');
  assert.deepEqual(Object.keys(JSON.parse(JSON.stringify(m))).sort(), ['assets', 'bindings', 'compatibility_date', 'compatibility_flags', 'keep_bindings', 'main_module']);
  assert.deepEqual(JSON.parse(getMeta('selfupdate_last')).ok, true);
});

test('mise à jour vers une version dev : seulement sur le canal dev', async () => {
  setup({ env: { UPDATE_CHECK: 'on' } });
  await su.setUpdateToken({ token: cf.token, host: HOST });
  setMeta('update_latest', '9.9.9-dev.2');
  setMeta('update_url', 'https://github.com/SphyserX/ecampus-open/releases/tag/v9.9.9-dev.2');
  bundleReply = bundle({ version: '9.9.9-dev.2' });
  await assert.rejects(su.applyUpdate(), /déjà à jour/);
  assert.equal(cf.deployed, null);
  setMeta('update_channel', 'dev');
  assert.deepEqual(await su.applyUpdate(), { ok: true, from: VERSION, to: '9.9.9-dev.2' });
  assert.equal(su.downloadUrl('https://github.com/SphyserX/ecampus-open/releases/tag/v9.9.9-dev.2', '9.9.9-dev.2', {}), 'https://github.com/SphyserX/ecampus-open/releases/download/v9.9.9-dev.2/ecampus-worker.json');
});

test('mise à jour : tous les fichiers déjà connus, le jeton de session sert directement', async () => {
  setup();
  await su.setUpdateToken({ token: cf.token, host: HOST });
  cf.known = new Set(bundle().assets.map((a) => hashOf(a.path, a.b64)));
  await su.applyUpdate();
  assert.equal(cf.uploads, 0);
  assert.equal(cf.deployed.metadata.assets.jwt, 'completion-jwt');
});

test('mise à jour : nouvelle migration envoyée depuis l\'étiquette actuelle', async () => {
  setup();
  await su.setUpdateToken({ token: cf.token, host: HOST });
  bundleReply = bundle({ migrations: [{ tag: 'v1', new_sqlite_classes: ['EcampusDO'] }, { tag: 'v2', new_sqlite_classes: ['Autre'] }] });
  await su.applyUpdate();
  assert.deepEqual(cf.deployed.metadata.migrations, { old_tag: 'v1', new_tag: 'v2', steps: [{ new_sqlite_classes: ['Autre'] }] });
  setup();
  await su.setUpdateToken({ token: cf.token, host: HOST });
  cf.scripts = [{ id: 'ecampus', migration_tag: 'v7' }];
  await assert.rejects(su.applyUpdate(), /migration/);
  assert.equal(cf.deployed, null, 'rien n\'est déployé');
});

test('mise à jour refusée sans rien déployer : pas de token, pas de version plus récente, paquet absent ou invalide, Cloudflare en erreur', async () => {
  setup();
  await assert.rejects(su.applyUpdate(), /token/);
  await su.setUpdateToken({ token: cf.token, host: HOST });
  setMeta('update_latest', VERSION);
  await assert.rejects(su.applyUpdate(), /déjà à jour/);
  setMeta('update_latest', '9.9.9');
  bundleReply = null;
  await assert.rejects(su.applyUpdate(), /téléchargement/);
  bundleReply = '{pas du json';
  await assert.rejects(su.applyUpdate(), /paquet/i);
  bundleReply = bundle({ version: '9.9.8' });
  await assert.rejects(su.applyUpdate(), /version/);
  bundleReply = bundle();
  cf.fail = { path: '/accounts/acc1/workers/scripts/ecampus', status: 400, message: 'Uncaught Error: boom au démarrage' };
  await assert.rejects(su.applyUpdate(), /boom au démarrage/);
  assert.equal(cf.deployed, null);
  assert.match(JSON.parse(getMeta('selfupdate_last')).error, /boom/);
});

test('deux clics simultanés : une seule mise à jour', async () => {
  setup();
  await su.setUpdateToken({ token: cf.token, host: HOST });
  const results = await Promise.allSettled([su.applyUpdate(), su.applyUpdate()]);
  assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1);
  assert.match(results.find((r) => r.status === 'rejected').reason.message, /déjà en cours/);
  assert.equal(cf.calls.filter((c) => c.startsWith('PUT')).length, 1);
});

test('adresse de téléchargement : tirée du lien de la release (dépôt officiel ou fork)', () => {
  assert.equal(su.downloadUrl('https://github.com/SphyserX/ecampus-open/releases/tag/v1.4.0', '1.4.0', {}), 'https://github.com/SphyserX/ecampus-open/releases/download/v1.4.0/ecampus-worker.json');
  assert.equal(su.downloadUrl('https://github.com/fork/depot/releases/tag/v2.0.0', '2.0.0', {}), 'https://github.com/fork/depot/releases/download/v2.0.0/ecampus-worker.json');
  assert.equal(su.downloadUrl('https://github.com/a/b/releases/tag/v1.0.0', '1.0.0', { UPDATE_DOWNLOAD_URL: 'http://h/{version}.json' }), 'http://h/1.0.0.json');
  assert.equal(su.downloadUrl('https://evil.example/a/b/releases/tag/v1.0.0', '1.0.0', {}), null);
});

test('routes : état, token, mise à jour, derrière le mot de passe ; le token n\'est jamais renvoyé', async () => {
  setup();
  const app = createApp();
  assert.equal((await app.request('/api/selfupdate')).status, 401);
  assert.equal((await app.request('/api/selfupdate/apply', { method: 'POST' })).status, 401);
  const login = await app.request('/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ password: 'un-mot-de-passe-de-test' }) });
  const cookie = login.headers.getSetCookie().map((x) => x.split(';')[0]).join('; ');
  const call = (path, method = 'GET', body) => app.request(`https://${HOST}${path}`, { method, headers: { cookie, 'content-type': 'application/json' }, body: body && JSON.stringify(body) });
  assert.deepEqual(await (await call('/api/selfupdate')).json(), { available: true, configured: false, script: null, source: null });
  const bad = await call('/api/selfupdate/token', 'PUT', { token: 'mauvais' });
  assert.equal(bad.status, 400);
  assert.match((await bad.json()).error, /refuse ce token/);
  const okr = await call('/api/selfupdate/token', 'PUT', { token: cf.token });
  const okText = await okr.text();
  assert.equal(okr.status, 200);
  assert.ok(!okText.includes(cf.token));
  const ov = await (await call('/api/overview')).json();
  assert.deepEqual(ov.selfUpdate, { available: true, configured: true, script: 'ecampus', source: 'app' });
  const ap = await call('/api/selfupdate/apply', 'POST');
  assert.equal(ap.status, 200);
  assert.deepEqual(await ap.json(), { ok: true, from: VERSION, to: '9.9.9' });
  assert.equal((await call('/api/selfupdate/token', 'DELETE')).status, 200);
  assert.equal((await (await call('/api/selfupdate')).json()).configured, false);
  setMeta('update_latest', VERSION);
  const no = await call('/api/selfupdate/apply', 'POST');
  assert.equal(no.status, 400);
});

// Secret CF_UPDATE posé par l'assistant d'installation (npm run setup) : { token, account?, script }.
test('secret CF_UPDATE de l\'installation : vaut activation, sans rien saisir dans l\'appli', async () => {
  setup({ env: { CF_UPDATE: JSON.stringify({ token: cf.token, account: 'acc1', script: 'ecampus' }) } });
  assert.deepEqual(su.updateStatus(), { available: true, configured: true, script: 'ecampus', source: 'install' });
  const r = await su.applyUpdate();
  assert.deepEqual(r, { ok: true, from: VERSION, to: '9.9.9' });
  assert.ok(cf.deployed, 'déployé avec le token du secret');
});

test('secret CF_UPDATE sans compte : le compte est trouvé par l\'API', async () => {
  setup({ env: { CF_UPDATE: JSON.stringify({ token: cf.token, script: 'ecampus' }) } });
  await su.applyUpdate();
  assert.ok(cf.calls.includes('GET /accounts'));
  assert.ok(cf.deployed);
});

test('secret CF_UPDATE illisible ou incomplet : ignoré (non activée)', () => {
  for (const v of ['pas du json', '{}', JSON.stringify({ token: cf.token }), JSON.stringify({ token: 'a b', script: 'ecampus' }), JSON.stringify({ token: cf.token, script: '../x' })]) {
    setup({ env: { CF_UPDATE: v } });
    assert.equal(su.updateStatus().configured, false, v);
  }
});

test('un token saisi dans l\'appli prend le pas sur le secret ; le secret ne se retire pas depuis l\'appli', async () => {
  setup({ env: { CF_UPDATE: JSON.stringify({ token: 'autre-token', account: 'acc1', script: 'ecampus' }) } });
  assert.throws(() => su.clearUpdateToken(), /wrangler secret delete CF_UPDATE/);
  await su.setUpdateToken({ token: cf.token, host: HOST });
  assert.equal(su.updateStatus().source, 'app');
  await su.applyUpdate();
  assert.ok(cf.deployed, 'le token de l\'appli (valide) a servi, pas celui du secret');
  su.clearUpdateToken();
  assert.equal(su.updateStatus().source, 'install', 'retirer le token de l\'appli laisse celui de l\'installation');
});

test('lien de création du token : formulaire Cloudflare pré-rempli avec Workers Scripts : Edit seulement', () => {
  const u = new URL(su.TOKEN_URL);
  assert.equal(u.origin + u.pathname, 'https://dash.cloudflare.com/profile/api-tokens');
  assert.deepEqual(JSON.parse(u.searchParams.get('permissionGroupKeys')), [{ key: 'workers_scripts', type: 'edit' }]);
  assert.equal(u.searchParams.get('accountId'), '*');
  assert.ok(u.searchParams.get('name'));
});
