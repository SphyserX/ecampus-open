// Test de bout en bout du Worker : workerd local (wrangler dev) + faux eCampus + faux service push.
// Lancer : npm run test:worker
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { createECDH, randomBytes } from 'node:crypto';
import assert from 'node:assert/strict';
import { MOCK_TOKEN } from '../scripts/mock-moodle.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const ece = createRequire(import.meta.url)('http_ece');
const WORKER = 'http://127.0.0.1:8797', MOCK = 'http://127.0.0.1:8798', PUSH_PORT = 8799;
const PASSWORD = 'mot-de-passe-e2e';
const b64u = (b) => Buffer.from(b).toString('base64url');
const procs = [];
const tmp = mkdtempSync(join(tmpdir(), 'ecampus-e2e-'));
let failed = 0;
const step = async (name, fn) => { try { await fn(); console.log(`ok   ${name}`); } catch (e) { failed++; console.log(`FAIL ${name}\n     ${e.message}`); } };

function spawnLogged(cmd, args, opts) {
  const p = spawn(cmd, args, { cwd: ROOT, detached: true, ...opts }); // groupe à part : npx, wrangler et workerd s'arrêtent ensemble
  let out = '';
  p.stdout.on('data', (d) => { out += d; }); p.stderr.on('data', (d) => { out += d; });
  p.logs = () => out;
  procs.push(p);
  return p;
}
async function until(fn, ms, what) {
  const t = Date.now();
  for (;;) {
    try { const v = await fn(); if (v) return v; } catch { /* pas prêt */ }
    if (Date.now() - t > ms) throw new Error(`délai dépassé : ${what}`);
    await new Promise((r) => setTimeout(r, 400));
  }
}

// Faux service push : garde les messages reçus.
const pushes = [];
const pushServer = createServer((req, res) => {
  const chunks = [];
  req.on('data', (c) => chunks.push(c));
  req.on('end', () => { pushes.push({ headers: req.headers, body: Buffer.concat(chunks) }); res.writeHead(201); res.end(); });
}).listen(PUSH_PORT, '127.0.0.1');

// Faux GitHub : une release plus récente que celle de package.json, le fichier de messages du projet, et des compteurs.
const GH_PORT = 8796;
const ghHits = [];
const msgHits = [];
const MESSAGE = { id: 'e2e-sondage', title: 'Ton avis', body: 'Deux minutes.', link: 'https://forms.example/e2e', linkLabel: 'Répondre' };
const E2E_BUNDLE = {
  format: 1, version: '99.0.0', main_module: 'index.js',
  modules: [{ name: 'index.js', type: 'application/javascript+module', text: 'export default { fetch() { return new Response("99"); } };' }],
  compatibility_date: '2026-12-01', compatibility_flags: ['nodejs_compat'],
  durable_objects: [{ name: 'ECAMPUS', class_name: 'EcampusDO' }], migrations: [{ tag: 'v1', new_sqlite_classes: ['EcampusDO'] }],
  assets_config: { not_found_handling: 'single-page-application', run_worker_first: ['/api/*'] },
  assets: [{ path: '/index.html', type: 'text/html', b64: Buffer.from('<!doctype html>99').toString('base64') }, { path: '/a.png', type: 'image/png', b64: Buffer.from([137, 80, 78, 71, 0, 255]).toString('base64') }],
};
createServer((req, res) => {
  if (req.url.startsWith('/notes/v99.1.0-dev.1/')) { res.writeHead(404); return res.end(); }
  if (req.url === '/notes/v99.0.0/CHANGELOG.md') { res.writeHead(200, { 'content-type': 'text/plain' }); return res.end('## 99.0.0\n- Note de l’e2e.\n'); }
  if (req.url === '/web-dev/version.json') { res.writeHead(200, { 'content-type': 'application/octet-stream' }); return res.end('{ "version": "99.1.0-dev.1" }'); }
  if (req.url === '/download/99.0.0.json') { res.writeHead(200, { 'content-type': 'application/octet-stream' }); return res.end(JSON.stringify(E2E_BUNDLE)); }
  res.writeHead(200, { 'content-type': 'application/json' });
  if (req.url === '/announcements.json') {
    msgHits.push(req.headers['user-agent']);
    return res.end(JSON.stringify({ messages: [MESSAGE, { id: 'invalide', title: 'x', link: 'javascript:alert(1)' }] }));
  }
  ghHits.push(req.headers['user-agent']);
  res.end(JSON.stringify({ tag_name: 'v99.0.0', html_url: 'https://github.com/SphyserX/ecampus-open/releases/tag/v99.0.0' }));
}).listen(GH_PORT, '127.0.0.1');

// Faux Cloudflare : session d'envoi, lots de fichiers (empreintes recalculées), script ; garde ce qui est déployé.
const CF_PORT = 8795;
const cfLog = [];
let cfDeployed = null;
createServer(async (req, res) => {
  const chunks = [];
  for await (const c of req) chunks.push(c);
  const body = Buffer.concat(chunks);
  const p = new URL(req.url, 'http://x').pathname.replace(/^\/client\/v4/, '');
  cfLog.push(`${req.method} ${p}`);
  const reply = (status, result) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify({ success: status < 400, errors: status < 400 ? [] : [{ code: 1, message: 'refusé' }], result })); };
  const form = () => new Request('http://x', { method: 'POST', headers: { 'content-type': req.headers['content-type'] }, body }).formData();
  if (p === '/accounts/acc1/workers/assets/upload') {
    if (req.headers.authorization !== 'Bearer jwt-envoi') return reply(401, null);
    for (const [hash, file] of (await form()).entries()) {
      const b64 = await file.text();
      const a = E2E_BUNDLE.assets.find((x) => x.b64 === b64);
      const ext = a?.path.match(/\.([^./]+)$/)?.[1] ?? '';
      if (!a || createHash('sha256').update(b64 + ext).digest('hex').slice(0, 32) !== hash) return reply(400, null);
    }
    return reply(201, { jwt: 'jwt-final' });
  }
  if (req.headers.authorization !== 'Bearer cf-token-e2e') return reply(403, null);
  if (req.method === 'GET' && p === '/accounts/acc1/workers/scripts') return reply(200, [{ id: 'ecampus', migration_tag: 'v1' }]);
  if (req.method === 'POST' && p === '/accounts/acc1/workers/scripts/ecampus/assets-upload-session') {
    const m = JSON.parse(body).manifest;
    return reply(200, { jwt: 'jwt-envoi', buckets: [Object.values(m).map((v) => v.hash)] });
  }
  if (req.method === 'PUT' && p === '/accounts/acc1/workers/scripts/ecampus') {
    const f = await form();
    const metadata = JSON.parse(await f.get('metadata').text());
    cfDeployed = { metadata, module: await f.get(metadata.main_module).text() };
    return reply(200, { id: 'ecampus' });
  }
  reply(404, null);
}).listen(CF_PORT, '127.0.0.1');

writeFileSync(join(tmp, '.dev.vars'), `APP_PASSWORD=${PASSWORD}\nECAMPUS_URL=${MOCK}\nUPDATE_URL=http://127.0.0.1:${GH_PORT}/releases/latest\nUPDATE_DEV_URL=http://127.0.0.1:${GH_PORT}/web-dev/version.json\nBROADCAST_URL=http://127.0.0.1:${GH_PORT}/announcements.json\nUPDATE_NOTES_URL=http://127.0.0.1:${GH_PORT}/notes/v{version}/CHANGELOG.md\nUPDATE_DOWNLOAD_URL=http://127.0.0.1:${GH_PORT}/download/{version}.json\nCF_API_URL=http://127.0.0.1:${CF_PORT}/client/v4\nPAUSE_MS=0\nALLOW_LOCAL_HTTP=1\nSCODOC_URL=${MOCK}/scodoc\n`);
spawnLogged('node', ['scripts/mock-moodle.mjs'], { env: { ...process.env, MOCK_PORT: '8798', MOCK_COURSES: '15', MOCK_ASSIGN: '3' } });
const wr = spawnLogged('npx', ['wrangler', 'dev', '--port', '8797', '--test-scheduled', '--persist-to', join(tmp, 'state'), '--env-file', join(tmp, '.dev.vars')]);

let cookie = '';
const api = (path, init = {}) => fetch(`${WORKER}${path}`, { ...init, headers: { ...(init.headers ?? {}), ...(cookie ? { cookie } : {}) } });
const jpost = (path, body, method = 'POST') => api(path, { method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
const mockStats = async () => (await fetch(`${MOCK}/__stats`)).json();

try {
  await until(async () => (await fetch(`${WORKER}/api/health`)).ok, 90000, 'wrangler dev');

  await step('sans connexion : API fermée, interface servie', async () => {
    assert.equal((await api('/api/overview')).status, 401);
    const st = await (await api('/api/auth/state')).json();
    assert.deepEqual([st.required, st.configured, st.authenticated], [true, true, false]);
    const page = await api('/');
    assert.equal(page.status, 200);
    assert.match(await page.text(), /<div id="app"/);
    assert.equal((await api('/une/route/de/lappli')).status, 200, 'repli SPA');
  });

  await step('connexion : mauvais mot de passe refusé, bon accepté, cookie HttpOnly', async () => {
    assert.equal((await jpost('/api/auth/login', { password: 'non' })).status, 401);
    const r = await jpost('/api/auth/login', { password: PASSWORD });
    assert.equal(r.status, 200);
    const set = r.headers.get('set-cookie');
    assert.match(set, /HttpOnly/i);
    const jar = r.headers.getSetCookie().map((x) => x.split(';')[0]);
    assert.ok(jar.some((x) => x.startsWith('ecampus_device=')), 'cookie d’appareil posé');
    cookie = jar.join('; ');
    assert.equal((await api('/api/overview')).status, 200);
  });

  await step('variables internes : un client ne peut pas imposer ses propres secrets', async () => {
    const forged = Buffer.from(JSON.stringify({ APP_PASSWORD: 'pirate' })).toString('base64');
    const r = await fetch(`${WORKER}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-ecampus-env': forged }, body: JSON.stringify({ password: 'pirate' }) });
    assert.equal(r.status, 401, 'en-tête forgé ignoré');
    assert.equal((await jpost('/api/auth/login', { password: PASSWORD })).status, 200, 'le vrai mot de passe fonctionne toujours');
  });

  await step('token : faux refusé, bon accepté, jamais renvoyé', async () => {
    assert.equal((await jpost('/api/token', { value: 'f'.repeat(32) })).status, 400);
    assert.equal((await (await api('/api/overview')).json()).setup.tokenSet, false);
    const r = await jpost('/api/token', { value: `moodlemobile://token=${Buffer.from(`sig:::${MOCK_TOKEN}`).toString('base64')}` });
    assert.equal(r.status, 200);
    const text = await (await api('/api/overview')).text();
    assert.equal(text.includes(MOCK_TOKEN), false);
  });

  await step('connexion automatique (SAML + CAS joués sous workerd), mot de passe jamais renvoyé', async () => {
    const bad = await jpost('/api/token/login', { username: 'etudiant', password: 'mauvais' });
    assert.equal(bad.status, 400);
    assert.match((await bad.json()).error, /refusé/);
    const r = await jpost('/api/token/login', { username: 'etudiant', password: 'mot-de-passe-fictif' });
    const text = await r.text();
    assert.equal(r.status, 200, text);
    assert.equal(text.includes('mot-de-passe-fictif'), false);
    assert.equal(JSON.parse(text).site, 'Faux eCampus');
  });

  await step('lien iCal et notes (identifiants chiffrés) enregistrés depuis l’appli', async () => {
    assert.equal((await jpost('/api/settings/ical', { url: 'http://exemple.test/x.ics' }, 'PUT')).status, 400, 'http distant refusé');
    assert.equal((await jpost('/api/settings/ical', { url: 'https://celcat.invalide.test/x.ics' }, 'PUT')).status, 400, 'adresse injoignable refusée');
    assert.equal((await jpost('/api/settings/ical', { url: `${MOCK}/cal/page.html` }, 'PUT')).status, 400, 'page web refusée');
    assert.equal((await jpost('/api/settings/ical', { url: `${MOCK}/cal/ical/G1-FICTIF/schedule.ics` }, 'PUT')).status, 200);
    const ovx = await until(async () => {
      const o = await (await api('/api/overview')).json();
      return !o.sync.running && o.setup.icalEvents > 0 ? o : null;
    }, 60000, 'emploi du temps relu');
    assert.equal(ovx.setup.icalEvents, 3);
    assert.deepEqual(ovx.exams.map((e) => e.kind), ['DS', 'Soutenance'], 'DS et soutenance dans « À rendre »');
    assert.equal((await jpost('/api/settings/ical', { url: '' }, 'PUT')).status, 200);
    assert.equal((await jpost('/api/settings/scodoc', { username: 'etudiant', password: 'mauvais' }, 'PUT')).status, 400);
    assert.equal((await jpost('/api/settings/scodoc', { username: 'etudiant', password: 'mot-de-passe-fictif' }, 'PUT')).status, 200);
    const g = await until(async () => {
      const o = await (await api('/api/overview')).json();
      if (o.sync.running) return null;
      const r = await (await api('/api/grades')).json();
      return r.bulletin ? r : null;
    }, 60000, 'notes synchronisées');
    assert.equal(g.bulletin.moyenne, 13.5);
    // Coefficients par compétence gardés au rangement : le simulateur retrouve la moyenne générale.
    assert.equal(g.bulletin.ues[0].coefs.R101.coef, 1);
    // Répartition des notes d'une évaluation : totaux par tranche.
    const spread = await (await api('/api/grades/spread/1')).json();
    assert.deepEqual([spread.total, spread.counts?.length], [28, 20]);
    assert.equal((await api('/api/grades/spread/999')).status, 404);
    assert.equal((await api('/api/settings/scodoc', { method: 'DELETE' })).status, 200);
    assert.equal((await (await api('/api/grades')).json()).bulletin, null);
  });

  await step('synchro en plusieurs invocations (alarmes), données complètes', async () => {
    const ov = await until(async () => {
      const o = await (await api('/api/overview')).json();
      return !o.sync.running && o.sync.finished ? o : null;
    }, 90000, 'fin de la synchro');
    assert.equal(ov.courses.length, 15);
    assert.equal(ov.assignments.length, 30);
    assert.equal(ov.sync.error, null);
    const s = await mockStats();
    assert.ok(s.calls > 50, `plus que le quota d'une invocation, donc plusieurs tranches (${s.calls} appels)`);
    console.log(`     ${s.calls} appels vers eCampus au total`);
  });

  await step('renouvellement automatique du token : identifiants gardés chiffrés, token refusé par eCampus, reconnexion toute seule', async () => {
    const r = await jpost('/api/token/login', { username: 'etudiant', password: 'mot-de-passe-fictif', keep: true });
    assert.equal(r.status, 200, await r.clone().text());
    const before = (await (await api('/api/overview')).json()).setup.renew;
    assert.deepEqual([before.on, before.stored], [true, true]);
    await fetch(`${MOCK}/__rotate`); // le token enregistré devient invalide côté eCampus
    assert.equal((await jpost('/api/sync', {})).status, 200);
    const ov = await until(async () => {
      const o = await (await api('/api/overview')).json();
      return !o.sync.running && o.setup.renew.last ? o : null;
    }, 90000, 'renouvellement du token');
    assert.equal(ov.sync.error, null);
    assert.equal(ov.courses.length, 15, 'la synchro est allée au bout avec le nouveau token');
    const off = await (await jpost('/api/settings/renew', { enabled: false }, 'PUT')).json();
    assert.equal(off.renew.on, false);
    assert.equal((await (await api('/api/overview')).json()).setup.renew.stored, false, 'identifiants effacés');
  });

  await step('détail, note, renommage, réglages des rappels', async () => {
    const ov = await (await api('/api/overview')).json();
    const id = ov.assignments[0].id;
    const d = await (await api(`/api/assignments/${id}`)).json();
    assert.ok(d.intro.includes('Consigne'), 'HTML nettoyé sous workerd');
    assert.equal((await jpost(`/api/assignments/${id}/note`, { body: 'note e2e' }, 'PUT')).status, 200);
    assert.equal((await (await api(`/api/assignments/${id}`)).json()).note, 'note e2e');
    assert.equal((await (await jpost('/api/courses/101/alias', { alias: 'Maths' }, 'PUT')).json()).name, 'Maths');
    assert.equal((await jpost('/api/notif-prefs', { assign: ['1d'], exam: ['3d', '1h'], ann: false }, 'PUT')).status, 200);
    const p = await (await api('/api/notif-prefs')).json();
    assert.deepEqual([p.assign, p.exam, p.ann], [['1d'], ['3d', '1h'], false]);
    assert.equal((await jpost('/api/notif-prefs', { assign: ['zz'] }, 'PUT')).status, 400);
  });

  await step('cours, calendrier, annonces', async () => {
    const c = await (await api('/api/courses/101')).json();
    assert.ok(c.sections[0].modules.length >= 2);
    assert.ok((await (await api('/api/calendar')).json()).length >= 1);
    assert.ok((await (await api('/api/news')).json()).announcements.length >= 1);
  });

  await step('dépôt de fichier (formulaire multipart sous workerd)', async () => {
    const ov = await (await api('/api/overview')).json();
    const id = ov.assignments[0].id;
    const form = new FormData();
    form.set('keep', '[]'); form.set('base', '[]');
    form.append('file', new Blob(['contenu']), 'rendu.pdf');
    const r = await api(`/api/assignments/${id}/deposit`, { method: 'POST', body: form });
    const out = await r.json();
    assert.equal(r.status, 200, JSON.stringify(out));
    assert.equal(out.ok, true);
    assert.deepEqual(out.actual.map((f) => f.name), ['rendu.pdf']);
    assert.equal((await mockStats()).saved, 1);
  });

  await step('fichier relayé avec le token côté serveur', async () => {
    const r = await api('/api/file?u=' + encodeURIComponent(`${MOCK}/pluginfile.php/1/mod/c/0/doc.pdf`));
    assert.equal(r.status, 200);
    assert.equal(await r.text(), 'contenu fictif');
    assert.equal((await api('/api/file?u=' + encodeURIComponent('https://evil.test/pluginfile.php/1/x'))).status, 400);
  });

  await step('push : abonnement confirmé par un message chiffré, lisible par http_ece', async () => {
    const key = await (await api('/api/push/key')).json();
    assert.equal(key.publicKey.length, 87);
    const ecdh = createECDH('prime256v1'); ecdh.generateKeys();
    const auth = randomBytes(16);
    const sub = { endpoint: `http://127.0.0.1:${PUSH_PORT}/push/abc`, keys: { p256dh: b64u(ecdh.getPublicKey()), auth: b64u(auth) } };
    const r = await jpost('/api/push/subscribe', sub);
    assert.equal(r.status, 200, await r.text());
    assert.equal(pushes.length, 1);
    const got = pushes[0];
    assert.equal(got.headers['content-encoding'], 'aes128gcm');
    assert.match(got.headers.authorization, /^vapid t=[\w-]+\.[\w-]+\.[\w-]+, k=[\w-]{87}$/);
    const msg = JSON.parse(ece.decrypt(got.body, { version: 'aes128gcm', privateKey: ecdh, authSecret: b64u(auth) }).toString('utf8'));
    assert.equal(msg.body, 'Notifications activées sur cet appareil.');
    assert.equal((await jpost('/api/push/subscribe', { ...sub, silent: true })).status, 200);
    assert.equal(pushes.length, 1, 'réenregistrement à l’ouverture de l’appli : aucun message envoyé');
    assert.equal((await jpost('/api/push/subscribe', { endpoint: 'http://exemple.test/x', keys: { p256dh: 'a', auth: 'b' } })).status, 400, 'HTTP distant refusé');
  });

  await step('Cron Trigger : le planificateur répond sans erreur', async () => {
    const r = await fetch(`${WORKER}/cdn-cgi/handler/scheduled?cron=*/5+*+*+*+*`);
    assert.equal(r.status, 200);
    await new Promise((ok) => setTimeout(ok, 1500));
    assert.equal((await (await api('/api/overview')).json()).sync.error, null);
  });

  await step('mise à jour : le Durable Object lit la release, une seule requête malgré plusieurs passages du planificateur', async () => {
    await fetch(`${WORKER}/cdn-cgi/handler/scheduled?cron=*/5+*+*+*+*`);
    const ov = await until(async () => { const o = await (await api('/api/overview')).json(); return o.update ? o : null; }, 20000, 'release détectée par le Durable Object');
    assert.equal(ov.version, JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')).version);
    assert.deepEqual(ov.update, { current: ov.version, latest: '99.0.0', url: 'https://github.com/SphyserX/ecampus-open/releases/tag/v99.0.0', notes: '- Note de l’e2e.' });
    assert.deepEqual(ghHits, ['ecampus-open'], 'un seul appel, avec le User-Agent générique');
  });

  await step('notes de version et mise à jour en un clic sous workerd : token vérifié, fichiers puis script envoyés', async () => {
    const ov = await (await api('/api/overview')).json();
    assert.equal(ov.update.notes, '- Note de l’e2e.');
    assert.deepEqual(ov.selfUpdate, { available: true, configured: false, script: null, source: null });
    const bad = await jpost('/api/selfupdate/token', { token: 'mauvais', account: 'acc1', script: 'ecampus' }, 'PUT');
    assert.equal(bad.status, 400);
    const ok = await jpost('/api/selfupdate/token', { token: 'cf-token-e2e', account: 'acc1', script: 'ecampus' }, 'PUT');
    assert.equal(ok.status, 200);
    assert.ok(!(await ok.text()).includes('cf-token-e2e'), 'token jamais renvoyé');
    const r = await jpost('/api/selfupdate/apply', {});
    assert.equal(r.status, 200, await r.clone().text());
    assert.deepEqual(await r.json(), { ok: true, from: ov.version, to: '99.0.0' });
    assert.deepEqual(cfLog.filter((l) => !l.startsWith('GET')), ['POST /accounts/acc1/workers/scripts/ecampus/assets-upload-session', 'POST /accounts/acc1/workers/assets/upload', 'PUT /accounts/acc1/workers/scripts/ecampus']);
    assert.equal(cfDeployed.metadata.assets.jwt, 'jwt-final');
    assert.deepEqual(cfDeployed.metadata.keep_bindings.sort(), ['json', 'plain_text', 'secret_key', 'secret_text']);
    assert.match(cfDeployed.module, /Response\("99"\)/);
  });

  await step('canal dev : version de développement proposée, puis retirée au retour en stable', async () => {
    const dev = await jpost('/api/update/channel', { channel: 'dev' }, 'PUT');
    assert.equal(dev.status, 200, await dev.clone().text());
    assert.equal((await dev.json()).update.latest, '99.1.0-dev.1');
    const ov = await (await api('/api/overview')).json();
    assert.deepEqual([ov.updateChannel, ov.update.latest], [{ value: 'dev', available: true }, '99.1.0-dev.1']);
    assert.equal((await jpost('/api/update/channel', { channel: 'beta' }, 'PUT')).status, 400);
    assert.equal((await (await jpost('/api/update/channel', { channel: 'stable' }, 'PUT')).json()).update.latest, '99.0.0');
    assert.deepEqual((await (await api('/api/overview')).json()).updateChannel, { value: 'stable', available: true });
  });

  await step('messages du projet : lus par le Durable Object, entrée invalide écartée, masquage enregistré', async () => {
    const ov = await until(async () => { const o = await (await api('/api/overview')).json(); return o.messages?.length ? o : null; }, 20000, 'message lu par le Durable Object');
    assert.deepEqual(ov.messages, [MESSAGE]);
    assert.deepEqual(msgHits, ['ecampus-open'], 'un seul appel, avec le User-Agent générique');
    assert.equal((await api('/api/messages/e2e-sondage/dismiss', { method: 'POST' })).status, 200);
    assert.deepEqual((await (await api('/api/overview')).json()).messages, []);
  });

  await step('verrou : cinq échecs d’un inconnu bloquent les inconnus, pas l’appareil connu', async () => {
    const anon = (password) => fetch(`${WORKER}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ password }) });
    // Les étapes précédentes ont pu compter des essais anonymes : on échoue jusqu'au verrou (cinq au plus).
    for (let i = 0; i < 5 && (await anon('faux')).status === 401; i++);
    assert.equal((await anon(PASSWORD)).status, 429, 'inconnu bloqué');
    assert.equal((await jpost('/api/auth/login', { password: PASSWORD })).status, 200, 'appareil connu accepté');
  });

  await step('déconnexion', async () => {
    await jpost('/api/auth/logout', {});
    cookie = '';
    assert.equal((await api('/api/overview')).status, 401);
  });
} catch (e) {
  failed++;
  console.log(`FAIL ${e.message}`);
  console.log(wr.logs().split('\n').slice(-25).join('\n'));
} finally {
  for (const p of procs) try { process.kill(-p.pid, 'SIGTERM'); } catch { /* déjà arrêté */ }
  pushServer.close();
  setTimeout(() => { rmSync(tmp, { recursive: true, force: true }); process.exit(failed ? 1 : 0); }, 800);
}
