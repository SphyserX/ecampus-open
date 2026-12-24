// Scénarios complets de l'assistant d'installation : le vrai script, de faux npx/npm/docker qui rejouent
// les sorties réelles (ou les pannes), et un vrai serveur HTTP local pour le contrôle d'adresse.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { createServer } from 'node:http';
import { createServer as netServer } from 'node:net';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, copyFileSync, existsSync, rmSync, statSync, chmodSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

// Les faux programmes sont des scripts sh : ces scénarios tournent sous Linux et macOS (la CI est sous Linux).
if (process.platform === 'win32') { console.log('scénarios ignorés sous Windows'); process.exit(0); }

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..');
const dirs = [];
const closers = [];
after(() => { for (const c of closers) try { c(); } catch { /* déjà fermé */ } for (const d of dirs) rmSync(d, { recursive: true, force: true }); });

const STRONG = 'correct-cheval-pile-agrafe';
const ABSENT = '✘ [ERROR] A request to the Cloudflare API (/accounts/abc/workers/scripts/ecampus/deployments) failed.\n\n  This Worker does not exist on your account. [code: 10007]';
const LOGGED = '👋 You are logged in with an OAuth Token, associated with the email test@exemple.fr.';

// ---------- Faux programmes ----------
const FAKE = `
import { readFileSync, appendFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
const [name, ...args] = process.argv.slice(2);
const line = name + ' ' + args.join(' ');
const sc = JSON.parse(readFileSync(process.env.FAKE_SCENARIO, 'utf8'));
const stateFile = process.env.FAKE_SCENARIO + '.state';
const state = existsSync(stateFile) ? JSON.parse(readFileSync(stateFile, 'utf8')) : {};
let stdin = '';
if (line.includes('secret put')) { try { stdin = readFileSync(0, 'utf8'); } catch { /* aucune entrée */ } }
appendFileSync(process.env.FAKE_LOG, JSON.stringify({ name, args, stdin, appPassword: process.env.APP_PASSWORD ? 'set' : 'unset' }) + '\\n');
const rules = sc.rules || [];
let hit = -1;
for (let i = 0; i < rules.length; i++) {
  const r = rules[i];
  if (!line.includes(r.match)) continue;
  if (r.times !== undefined && (state[i] || 0) >= r.times) continue;
  hit = i; break;
}
if (hit < 0) process.exit(0);
state[hit] = (state[hit] || 0) + 1;
writeFileSync(stateFile, JSON.stringify(state));
const r = rules[hit];
for (const w of r.write || []) { mkdirSync(dirname(w.path), { recursive: true }); writeFileSync(w.path, w.content); }
if (r.serve) {
  const code = "require('http').createServer((q,s)=>{s.setHeader('content-type','application/json');s.end(q.url.includes('health')?'{\\"ok\\":true}':'{\\"configured\\":true}')}).listen(" + r.serve + ",'" + (r.host || '127.0.0.1') + "')";
  const c = spawn(process.execPath, ['-e', code], { detached: true, stdio: 'ignore' });
  c.unref();
  writeFileSync(process.env.FAKE_SCENARIO + '.pid', String(c.pid));
}
if (r.out) process.stdout.write(r.out + '\\n');
if (r.err) process.stderr.write(r.err + '\\n');
process.exit(r.code || 0);
`;

function sandbox({ rules = [], deps = false, composePort = null, pkgName = 'ecampus-open' } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'ecampus-setup-')); dirs.push(dir);
  mkdirSync(join(dir, 'scripts'));
  for (const f of ['setup.mjs', 'setup-run.mjs', 'setup-lib.mjs', 'prompt.mjs']) copyFileSync(join(REPO, 'scripts', f), join(dir, 'scripts', f));
  const pkg = JSON.parse(readFileSync(join(REPO, 'package.json'), 'utf8')); pkg.name = pkgName;
  writeFileSync(join(dir, 'package.json'), JSON.stringify(pkg));
  for (const f of ['wrangler.toml', '.env.example', 'docker-compose.yml']) copyFileSync(join(REPO, f), join(dir, f));
  if (composePort) writeFileSync(join(dir, 'docker-compose.yml'), readFileSync(join(dir, 'docker-compose.yml'), 'utf8').replace('3000:3000"', `${composePort}:3000"`));
  if (deps) { mkdirSync(join(dir, 'node_modules/wrangler'), { recursive: true }); writeFileSync(join(dir, 'node_modules/wrangler/package.json'), '{}'); }
  const bin = join(dir, 'bin'); mkdirSync(bin);
  writeFileSync(join(dir, 'fake.mjs'), FAKE);
  for (const n of ['npx', 'npm', 'docker']) { writeFileSync(join(bin, n), `#!/bin/sh\nexec "${process.execPath}" "${dir}/fake.mjs" ${n} "$@"\n`); chmodSync(join(bin, n), 0o755); }
  writeFileSync(join(dir, 'scenario.json'), JSON.stringify({ rules }));
  writeFileSync(join(dir, 'calls.jsonl'), '');
  const sb = {
    dir,
    toml: () => readFileSync(join(dir, 'wrangler.toml'), 'utf8'),
    env: () => readFileSync(join(dir, '.env'), 'utf8'),
    calls: () => readFileSync(join(dir, 'calls.jsonl'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)),
    called: (s) => sb.calls().filter((c) => `${c.name} ${c.args.join(' ')}`.includes(s)),
    run(args, { stdin = '', env = {} } = {}) {
      return new Promise((resolve) => {
        const child = spawn(process.execPath, [join(dir, 'scripts/setup.mjs'), ...args], {
          cwd: dir, stdio: ['pipe', 'pipe', 'pipe'],
          env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, FAKE_SCENARIO: join(dir, 'scenario.json'), FAKE_LOG: join(dir, 'calls.jsonl'), SETUP_POLL_MS: '40', SETUP_HEALTH_TIMEOUT_MS: '2500', SETUP_NET_TIMEOUT_MS: '300', NO_COLOR: '1', ...env },
        });
        let out = '';
        child.stdout.on('data', (d) => { out += d; }); child.stderr.on('data', (d) => { out += d; });
        child.stdin.on('error', () => {}); child.stdin.end(stdin);
        child.on('close', (code) => resolve({ code, out }));
      });
    },
    stopServer() { const f = join(dir, 'scenario.json.pid'); if (existsSync(f)) { try { process.kill(Number(readFileSync(f, 'utf8'))); } catch { /* arrêté */ } } },
  };
  closers.push(() => sb.stopServer());
  return sb;
}

// Vrai serveur d'appli : les n premières réponses de santé sont en erreur, puis « ok » ; le mot de passe est « pris en compte » après m essais.
async function appServer({ healthFailures = 0, stateFailures = 0, never = false } = {}) {
  let h = 0, s = 0;
  const hits = { health: 0, state: 0 };
  const srv = createServer((req, res) => {
    res.setHeader('content-type', 'application/json');
    if (req.url === '/api/health') { hits.health++; if (never || h++ < healthFailures) { res.statusCode = 503; return res.end('{"error":"pas prêt"}'); } return res.end('{"ok":true}'); }
    if (req.url === '/api/auth/state') { hits.state++; return res.end(JSON.stringify({ required: true, configured: s++ >= stateFailures, authenticated: false })); }
    res.statusCode = 404; res.end('{}');
  });
  await new Promise((ok) => srv.listen(0, '127.0.0.1', ok));
  closers.push(() => srv.close());
  return { url: `http://127.0.0.1:${srv.address().port}`, hits, close: () => srv.closeAllConnections?.() };
}

const cfRules = (appUrl, extra = []) => [
  ...extra,
  { match: 'npm --version', out: '11.0.0' },
  { match: 'wrangler --version', out: '4.173.1' },
  { match: 'wrangler whoami', out: LOGGED },
  { match: 'wrangler deployments list', code: 1, out: ABSENT },
  { match: 'npm run deploy', write: [{ path: '.wrangler/app-url', content: `${appUrl}\n` }], out: `Deployed ecampus triggers\n  ${appUrl}` },
  { match: 'wrangler secret list', out: '[]' },
  { match: 'wrangler secret put', out: 'Success! Uploaded secret APP_PASSWORD' },
  { match: 'npm install', write: [{ path: 'node_modules/wrangler/package.json', content: '{}' }], out: 'added 120 packages' },
];

const writePw = (sb, pw = STRONG) => { const f = join(sb.dir, 'pw.txt'); writeFileSync(f, `${pw}\n`); return f; };
const names = (sb) => sb.calls().map((c) => `${c.name} ${c.args.join(' ')}`);

// =================== CLOUDFLARE ===================

test('Cloudflare, tout va bien (--yes) : installe, configure, déploie, mot de passe par l\'entrée standard, attend l\'appli', async () => {
  const app = await appServer({ healthFailures: 2, stateFailures: 1 });
  const sb = sandbox({ rules: cfRules(app.url) });
  const pw = writePw(sb);
  const r = await sb.run(['--yes', '--url', 'https://moodle.exemple.fr/', '--password-file', pw]);
  assert.equal(r.code, 0, r.out);
  // L'ordre des commandes
  const order = names(sb).map((n) => n.replace(/ .*$/, '') + ' ' + n.split(' ').slice(1, 3).join(' '));
  const idx = (s) => names(sb).findIndex((n) => n.includes(s));
  assert.ok(idx('npm install') < idx('wrangler --version') && idx('wrangler whoami') < idx('deployments list') && idx('deployments list') < idx('npm run deploy') && idx('npm run deploy') < idx('secret put'), order.join(' | '));
  // Configuration écrite
  assert.match(sb.toml(), /ECAMPUS_URL = "https:\/\/moodle\.exemple\.fr"/);
  // Le mot de passe passe par l'entrée standard, jamais en argument ni à l'écran
  const put = sb.called('secret put');
  assert.equal(put.length, 1);
  assert.equal(put[0].stdin, `${STRONG}\n`);
  assert.ok(sb.calls().every((c) => !JSON.stringify(c.args).includes(STRONG)), 'jamais dans les arguments');
  assert.ok(!r.out.includes(STRONG), 'jamais à l\'écran');
  // Attente : 2 échecs puis succès, puis le mot de passe pris en compte au 2e essai
  assert.equal(app.hits.health, 3); assert.equal(app.hits.state, 2);
  assert.match(r.out, /C'est prêt/); assert.ok(r.out.includes(app.url));
  assert.match(r.out, /certificat/);
  assert.match(r.out, /token ne se saisit que là/);
});

test('Cloudflare : npm install est relancé même si les dépendances existent (un git pull a pu en changer)', async () => {
  const app = await appServer();
  const sb = sandbox({ rules: cfRules(app.url), deps: true });
  const r = await sb.run(['--yes', '--password-file', writePw(sb)]);
  assert.equal(r.code, 0, r.out);
  assert.equal(sb.called('npm install').length, 1);
  assert.match(r.out, /Dépendances à jour/);
});

test('Cloudflare : pas d\'Internet mais dépendances déjà là : avertissement, l\'assistant continue', async () => {
  const app = await appServer();
  const sb = sandbox({ deps: true, rules: cfRules(app.url, [{ match: 'npm install', code: 1, out: 'npm error code ENOTFOUND\nnpm error network request failed' }]) });
  const r = await sb.run(['--yes', '--password-file', writePw(sb)]);
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /n'a pas pu vérifier les dépendances/);
  assert.match(r.out, /Pas d'accès à Internet/);
});

test('Cloudflare : pas connecté avec --yes : expliqué, rien n\'est déployé ni modifié', async () => {
  const app = await appServer();
  const sb = sandbox({ rules: cfRules(app.url, [{ match: 'wrangler whoami', out: 'Getting User settings...\nYou are not authenticated. Please run `wrangler login`.' }]), deps: true });
  const before = sb.toml();
  const r = await sb.run(['--yes', '--password-file', writePw(sb)]);
  assert.equal(r.code, 1);
  assert.match(r.out, /pas connecté à Cloudflare/);
  assert.match(r.out, /npx wrangler login/);
  assert.match(r.out, /relance la même commande/);
  assert.equal(sb.called('npm run deploy').length, 0);
  assert.equal(sb.toml(), before);
});

test('Cloudflare, interactif : connexion proposée, mot de passe généré affiché une fois et envoyé tel quel', async () => {
  const app = await appServer();
  const sb = sandbox({ deps: true, rules: cfRules(app.url, [
    { match: 'wrangler whoami', times: 1, out: 'You are not authenticated. Please run `wrangler login`.' },
    { match: 'wrangler login', out: 'Successfully logged in.' },
  ]) });
  const r = await sb.run([], { stdin: '\n2\n' }); // adresse par défaut, mot de passe généré
  assert.equal(r.code, 0, r.out);
  assert.equal(sb.called('wrangler login').length, 1);
  const sent = sb.called('secret put')[0].stdin.trim();
  assert.match(sent, /^[A-Za-z0-9]{24}$/);
  assert.equal(r.out.split(sent).length - 1, 1, 'affiché une seule fois');
  assert.match(r.out, /note-le maintenant/);
});

test('Cloudflare, interactif : mot de passe choisi (deux saisies), refusé s\'il est faible, accepté ensuite', async () => {
  const app = await appServer();
  const sb = sandbox({ deps: true, rules: cfRules(app.url) });
  const r = await sb.run([], { stdin: `\n1\npassword1234\n${STRONG}\n${STRONG}\n` });
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /trop facile à deviner/);
  assert.equal(sb.called('secret put')[0].stdin, `${STRONG}\n`);
  assert.ok(!r.out.includes(STRONG));
});

test('Cloudflare, interactif : deux saisies différentes, on recommence', async () => {
  const app = await appServer();
  const sb = sandbox({ deps: true, rules: cfRules(app.url) });
  const r = await sb.run([], { stdin: `\n1\n${STRONG}\nautre-chose-bien-long\n${STRONG}\n${STRONG}\n` });
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /différentes/);
});

test('Cloudflare : un Worker du même nom existe, --yes sans --update : arrêt expliqué avant tout déploiement', async () => {
  const app = await appServer();
  const sb = sandbox({ deps: true, rules: cfRules(app.url, [{ match: 'wrangler deployments list', out: 'Created: 2026-12-13' }]) });
  const r = await sb.run(['--yes', '--password-file', writePw(sb)]);
  assert.equal(r.code, 1);
  assert.match(r.out, /Un Worker « ecampus » existe déjà/);
  assert.match(r.out, /--update/); assert.match(r.out, /--name/);
  assert.equal(sb.called('npm run deploy').length, 0);
});

test('Cloudflare : --update sur une installation existante : déploie, garde le mot de passe existant', async () => {
  const app = await appServer();
  const sb = sandbox({ deps: true, rules: cfRules(app.url, [
    { match: 'wrangler deployments list', out: 'Created: 2026-12-13' },
    { match: 'wrangler secret list', out: '[{"name":"APP_PASSWORD","type":"secret_text"}]' },
  ]) });
  const r = await sb.run(['--yes', '--update']);
  assert.equal(r.code, 0, r.out);
  assert.equal(sb.called('npm run deploy').length, 1);
  assert.equal(sb.called('secret put').length, 0, 'le mot de passe existant n\'est pas touché');
  assert.match(r.out, /mise à jour de cette installation/);
  assert.match(r.out, /Mot de passe existant conservé/);
});

test('Cloudflare : --update avec --password-file remplace le mot de passe', async () => {
  const app = await appServer();
  const sb = sandbox({ deps: true, rules: cfRules(app.url, [
    { match: 'wrangler deployments list', out: 'Created: x' },
    { match: 'wrangler secret list', out: '[{"name":"APP_PASSWORD"}]' },
  ]) });
  const r = await sb.run(['--yes', '--update', '--password-file', writePw(sb)]);
  assert.equal(r.code, 0, r.out);
  assert.equal(sb.called('secret put')[0].stdin, `${STRONG}\n`);
});

test('Cloudflare, interactif : le nom est pris par autre chose, on en choisit un autre', async () => {
  const app = await appServer();
  const sb = sandbox({ deps: true, rules: cfRules(app.url, [{ match: 'wrangler deployments list', times: 1, out: 'Created: x' }]) });
  const r = await sb.run([], { stdin: '\nn\nmon-autre-ecampus\n2\n' });
  assert.equal(r.code, 0, r.out);
  assert.match(sb.toml(), /^name = "mon-autre-ecampus"$/m);
  assert.equal(sb.called('deployments list').length, 2);
});

test('Cloudflare : --name écrit le nom dans wrangler.toml, nom invalide refusé avant toute commande', async () => {
  const app = await appServer();
  const sb = sandbox({ deps: true, rules: cfRules(app.url) });
  const ok = await sb.run(['--yes', '--name', 'mon-ecampus', '--password-file', writePw(sb)]);
  assert.equal(ok.code, 0, ok.out);
  assert.match(sb.toml(), /^name = "mon-ecampus"$/m);
  const bad = sandbox({ deps: true, rules: cfRules(app.url) });
  const r = await bad.run(['--yes', '--name', 'Mon Ecampus!']);
  assert.equal(r.code, 1);
  assert.match(r.out, /Nom de Worker invalide/);
  assert.equal(bad.calls().length, 0, 'aucune commande lancée');
});

test('Cloudflare : sous-domaine workers.dev absent : expliqué, mot de passe non défini', async () => {
  const app = await appServer();
  const sb = sandbox({ deps: true, rules: cfRules(app.url, [{ match: 'npm run deploy', code: 1, out: '✘ [ERROR] You need to register a workers.dev subdomain before publishing to workers.dev' }]) });
  const r = await sb.run(['--yes', '--password-file', writePw(sb)]);
  assert.equal(r.code, 1);
  assert.match(r.out, /sous-domaine workers\.dev/);
  assert.match(r.out, /dash\.cloudflare\.com/);
  assert.equal(sb.called('secret put').length, 0);
});

test('Cloudflare : npm install sans Internet : expliqué, wrangler jamais appelé', async () => {
  const app = await appServer();
  const sb = sandbox({ rules: cfRules(app.url, [{ match: 'npm install', code: 1, out: 'npm error code ENOTFOUND\nnpm error network request to https://registry.npmjs.org/hono failed, reason: getaddrinfo ENOTFOUND registry.npmjs.org' }]) });
  const r = await sb.run(['--yes', '--password-file', writePw(sb)]);
  assert.equal(r.code, 1);
  assert.match(r.out, /Pas d'accès à Internet/);
  assert.equal(sb.called('wrangler').length, 0);
});

test('Cloudflare : scripts npm bloqués (esbuild) : autorisés puis réessayé', async () => {
  const app = await appServer();
  const sb = sandbox({ deps: true, rules: cfRules(app.url, [{ match: 'wrangler --version', times: 1, code: 1, out: 'Error: esbuild install script was blocked' }]) });
  const r = await sb.run(['--yes', '--password-file', writePw(sb)]);
  assert.equal(r.code, 0, r.out);
  assert.equal(sb.called('install-scripts approve esbuild workerd').length, 1);
});

test('Cloudflare : adresse eCampus invalide en option : refusée avant toute commande', async () => {
  const sb = sandbox({ deps: true, rules: [] });
  for (const bad of ['http://ecampus.fr', 'https://localhost', 'pas une adresse']) {
    const r = await sb.run(['--yes', '--url', bad]);
    assert.equal(r.code, 1, bad);
    assert.match(r.out, /Adresse eCampus invalide/);
  }
  assert.equal(sb.calls().length, 0);
});

test('Cloudflare : mot de passe faible dans le fichier : refusé avant de rien déployer', async () => {
  const app = await appServer();
  const sb = sandbox({ deps: true, rules: cfRules(app.url) });
  const r = await sb.run(['--yes', '--password-file', writePw(sb, 'court')]);
  assert.equal(r.code, 1);
  assert.match(r.out, /Mot de passe refusé/);
  assert.equal(sb.calls().length, 0, 'ni login, ni déploiement : la faute est vue avant');
  const missing = await sb.run(['--yes', '--password-file', join(sb.dir, 'absent.txt')]);
  assert.equal(missing.code, 1); assert.match(missing.out, /illisible/);
});

test('Cloudflare : l\'appli ne répond pas à temps : tout est enregistré, la sortie dit quoi faire', async () => {
  const app = await appServer({ never: true });
  const sb = sandbox({ deps: true, rules: cfRules(app.url) });
  const r = await sb.run(['--yes', '--password-file', writePw(sb)], { env: { SETUP_HEALTH_TIMEOUT_MS: '400' } });
  assert.equal(r.code, 1);
  assert.match(r.out, /ne répond pas encore/);
  assert.match(r.out, /api\/health/);
  assert.match(r.out, /--update/);
  assert.equal(sb.called('secret put').length, 1, 'le mot de passe avait déjà été enregistré');
});

test('Cloudflare : panne inconnue : sortie brute (secrets masqués) et lien pour demander de l\'aide', async () => {
  const app = await appServer();
  const sb = sandbox({ deps: true, rules: cfRules(app.url, [{ match: 'npm run deploy', code: 1, out: 'quelque chose d\'imprévu\nCLOUDFLARE_API_TOKEN=abc123secretvalue\nAuthorization: Bearer tok.en.value\nfin' }]) });
  const r = await sb.run(['--yes', '--password-file', writePw(sb)]);
  assert.equal(r.code, 1);
  assert.match(r.out, /quelque chose d'imprévu/);
  assert.ok(!r.out.includes('abc123secretvalue') && !r.out.includes('tok.en.value'), 'secrets masqués');
  assert.match(r.out, /github\.com\/SphyserX\/ecampus-open\/issues/);
});

test('Cloudflare : le déploiement réussit mais l\'adresse est introuvable : expliqué', async () => {
  const sb = sandbox({ deps: true, rules: cfRules('x', [{ match: 'npm run deploy', out: 'Deployed.' }]) });
  const r = await sb.run(['--yes', '--password-file', writePw(sb)]);
  assert.equal(r.code, 1);
  assert.match(r.out, /Adresse de l'appli introuvable/);
});

test('--check : vérifie sans rien installer, déployer ni modifier', async () => {
  const sb = sandbox({ rules: cfRules('http://x') });
  const before = sb.toml();
  const r = await sb.run(['--check']);
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /rien n'a été modifié/);
  for (const s of ['npm install', 'npm run deploy', 'secret put', 'wrangler login']) assert.equal(sb.called(s).length, 0, s);
  assert.equal(sb.toml(), before);
});

test('Node trop ancien : message clair, aucune commande lancée', async () => {
  const sb = sandbox({ rules: [] });
  // Version simulée par un fichier préchargé : aucun crochet de test dans le lanceur livré.
  writeFileSync(join(sb.dir, 'fakever.cjs'), "Object.defineProperty(process.versions, 'node', { value: '18.19.1' });");
  const r = await sb.run(['--yes'], { env: { NODE_OPTIONS: `--require ${join(sb.dir, 'fakever.cjs')}` } });
  assert.equal(r.code, 1);
  assert.match(r.out, /Node\.js \(18\.19\.1\) est trop ancienne/);
  assert.match(r.out, /nodejs\.org/);
  assert.equal(sb.calls().length, 0);
});

test('Mauvais dossier : expliqué', async () => {
  const sb = sandbox({ rules: [], pkgName: 'autre-projet' });
  const r = await sb.run(['--yes']);
  assert.equal(r.code, 1); assert.match(r.out, /Mauvais dossier/);
});

test('Options : inconnue ou mot de passe en argument : code 2 et aide', async () => {
  const sb = sandbox({ rules: [] });
  const a = await sb.run(['--nimporte']);
  assert.equal(a.code, 2); assert.match(a.out, /Option inconnue/); assert.match(a.out, /--password-file/);
  const b = await sb.run(['--password', 'secret']);
  assert.equal(b.code, 2); assert.match(b.out, /liste des processus/);
  assert.ok(!b.out.includes('secret\n'), 'la valeur n\'est pas répétée');
  const h = await sb.run(['--help']);
  assert.equal(h.code, 0); assert.match(h.out, /--docker/);
  assert.equal(sb.calls().length, 0);
});

test('Interactif sans réponses (entrée fermée) : message clair au lieu d\'un blocage', async () => {
  const sb = sandbox({ deps: true, rules: cfRules('http://x') });
  const r = await sb.run([], { stdin: '' });
  assert.equal(r.code, 1);
  assert.match(r.out, /Plus de réponse possible/);
  assert.match(r.out, /--yes/);
});

// =================== DOCKER ===================

const dkRules = (port, extra = []) => [
  ...extra,
  { match: 'docker --version', out: 'Docker version 27.3.1, build ce12230' },
  { match: 'docker info', out: 'Server: Docker Engine' },
  { match: 'docker compose version', out: 'Docker Compose version v2.29.7' },
  { match: 'compose ps -q', out: '' },
  { match: 'compose up', serve: port, out: ' Container ecampus-ecampus-1  Started' },
];

const freePort = () => new Promise((ok) => { const s = netServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => ok(p)); }); });

test('Docker, tout va bien : .env créé (droits 600), mot de passe généré affiché une fois, appli vérifiée', async () => {
  const port = await freePort();
  const sb = sandbox({ composePort: port, rules: dkRules(port) });
  const r = await sb.run(['--docker', '--yes', '--url', 'https://moodle.exemple.fr']);
  assert.equal(r.code, 0, r.out);
  const env = sb.env();
  assert.match(env, /^ECAMPUS_URL=https:\/\/moodle\.exemple\.fr$/m);
  const pw = env.match(/^APP_PASSWORD=(.+)$/m)[1];
  assert.match(pw, /^[A-Za-z0-9]{24}$/);
  assert.equal(r.out.split(pw).length - 1, 1, 'mot de passe affiché une seule fois');
  assert.equal(statSync(join(sb.dir, '.env')).mode & 0o777, 0o600);
  assert.equal(sb.called('compose up -d --build').length, 1);
  assert.match(r.out, /HTTPS/);
  assert.match(r.out, new RegExp(`127\\.0\\.0\\.1:${port}`));
});

test('Docker : .env existant avec mot de passe : conservé, rien n\'est regénéré ni affiché', async () => {
  const port = await freePort();
  const sb = sandbox({ composePort: port, rules: dkRules(port) });
  writeFileSync(join(sb.dir, '.env'), '# mon réglage\nECAMPUS_URL=https://ecampus.paris-saclay.fr\nAPP_PASSWORD=MonMotDePasseExistant99\nSYNC_MINUTES=30\n');
  const r = await sb.run(['--docker', '--yes']);
  assert.equal(r.code, 0, r.out);
  const env = sb.env();
  assert.match(env, /^APP_PASSWORD=MonMotDePasseExistant99$/m);
  assert.match(env, /^SYNC_MINUTES=30$/m); assert.match(env, /^# mon réglage$/m);
  assert.ok(!r.out.includes('MonMotDePasseExistant99'));
  assert.match(r.out, /déjà défini dans \.env/);
});

test('Docker : .env avec mot de passe vide : rempli', async () => {
  const port = await freePort();
  const sb = sandbox({ composePort: port, rules: dkRules(port) });
  writeFileSync(join(sb.dir, '.env'), 'ECAMPUS_URL=https://ecampus.paris-saclay.fr\nAPP_PASSWORD=\n');
  const r = await sb.run(['--docker', '--yes', '--password-file', writePw(sb)]);
  assert.equal(r.code, 0, r.out);
  assert.match(sb.env(), new RegExp(`^APP_PASSWORD=${STRONG}$`, 'm'));
  assert.ok(!r.out.includes(STRONG));
});

test('Docker : mot de passe avec un symbole que .env ne gère pas : refusé avant de démarrer', async () => {
  const port = await freePort();
  const sb = sandbox({ composePort: port, rules: dkRules(port) });
  const r = await sb.run(['--docker', '--yes', '--password-file', writePw(sb, 'avec un espace et un $ dedans')]);
  assert.equal(r.code, 1);
  assert.match(r.out, /Mot de passe refusé/);
  assert.equal(sb.calls().length, 0);
});

const dockerFail = async (rules, expected) => {
  const port = await freePort();
  const sb = sandbox({ composePort: port, rules: [...rules, ...dkRules(port)] });
  const r = await sb.run(['--docker', '--yes']);
  assert.equal(r.code, 1, r.out);
  assert.match(r.out, expected);
  assert.equal(sb.called('compose up').length, 0, 'rien n\'est lancé');
  return r;
};

test('Docker absent : expliqué, avec l\'alternative Cloudflare', async () => {
  const r = await dockerFail([{ match: 'docker --version', code: 127, out: 'bash: docker : commande introuvable' }], /Docker n'est pas installé/);
  assert.match(r.out, /sans --docker/);
});
test('Docker installé mais éteint : expliqué', () => dockerFail([{ match: 'docker info', code: 1, out: 'Cannot connect to the Docker daemon at unix:///var/run/docker.sock. Is the docker daemon running?' }], /ne tourne pas/));
test('Docker : droits insuffisants : expliqué', () => dockerFail([{ match: 'docker info', code: 1, out: 'permission denied while trying to connect to the Docker daemon socket at unix:///var/run/docker.sock' }], /pas le droit d'utiliser Docker/));
test('Docker Compose absent : expliqué', () => dockerFail([{ match: 'docker compose version', code: 1, out: "docker: 'compose' is not a docker command." }], /Docker Compose n'est pas installé/));

test('Docker : port occupé par autre chose : expliqué, rien n\'est lancé', async () => {
  const port = await freePort();
  const holder = netServer(); await new Promise((ok) => holder.listen(port, '0.0.0.0', ok)); closers.push(() => holder.close());
  const sb = sandbox({ composePort: port, rules: dkRules(port) });
  const r = await sb.run(['--docker', '--yes']);
  assert.equal(r.code, 1, r.out);
  assert.match(r.out, /port de l'appli est déjà utilisé/);
  assert.match(r.out, /docker-compose\.yml/);
  assert.equal(sb.called('compose up').length, 0);
});

test('Docker : l\'installation tourne déjà (mise à jour) : pas de contrôle de port, reconstruit', async () => {
  const port = await freePort();
  const holder = netServer(); await new Promise((ok) => holder.listen(port, '0.0.0.0', ok)); closers.push(() => holder.close());
  const app = await appServer();
  const sb = sandbox({ composePort: port, rules: [{ match: 'compose ps -q', out: 'a1b2c3d4e5f6' }, { match: 'compose up', out: 'Started' }, ...dkRules(port)] });
  writeFileSync(join(sb.dir, '.env'), 'ECAMPUS_URL=https://ecampus.paris-saclay.fr\nAPP_PASSWORD=DejaLaDepuisToujours1\n');
  // le port est tenu par un faux serveur d'appli : on vérifie qu'il est interrogé
  holder.close(); await new Promise((ok) => setTimeout(ok, 50));
  const srv = createServer((q, s) => { s.setHeader('content-type', 'application/json'); s.end(q.url.includes('health') ? '{"ok":true}' : '{}'); });
  await new Promise((ok) => srv.listen(port, '127.0.0.1', ok)); closers.push(() => srv.close());
  const r = await sb.run(['--docker', '--yes']);
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /tourne déjà/);
  assert.equal(sb.called('compose up -d --build').length, 1);
  void app;
});

test('Docker : le démarrage échoue sur un port déjà alloué : expliqué', async () => {
  const port = await freePort();
  const sb = sandbox({ composePort: port, rules: [{ match: 'compose up', code: 1, out: `Error response from daemon: Bind for 0.0.0.0:${port} failed: port is already allocated` }, ...dkRules(port)] });
  const r = await sb.run(['--docker', '--yes']);
  assert.equal(r.code, 1, r.out);
  assert.match(r.out, /port de l'appli est déjà utilisé/);
});

test('Docker : le conteneur démarre mais l\'appli ne répond pas : les journaux sont lus et affichés', async () => {
  const port = await freePort();
  const sb = sandbox({ composePort: port, rules: [{ match: 'compose up', out: 'Started' }, { match: 'compose logs', out: 'ecampus-1  | Arrêt : APP_PASSWORD n’est pas défini\necampus-1  | APP_PASSWORD=Secret123456789' }, ...dkRules(port)] });
  const r = await sb.run(['--docker', '--yes'], { env: { SETUP_HEALTH_TIMEOUT_MS: '400' } });
  assert.equal(r.code, 1, r.out);
  assert.match(r.out, /ne répond pas/);
  assert.match(r.out, /Arrêt : APP_PASSWORD/);
  assert.ok(!r.out.includes('Secret123456789'), 'secret masqué dans les journaux affichés');
});

const ENV_PRET = 'ECAMPUS_URL=https://ecampus.paris-saclay.fr\nAPP_PASSWORD=MonMotDePasseExistant99\n';

test('Docker : port ouvert sur le réseau : dit après la vérification, avec la façon de le fermer', async () => {
  for (const extra of ['', 'BIND_ADDR=\n', 'BIND_ADDR=0.0.0.0\n']) {
    const port = await freePort();
    const sb = sandbox({ composePort: port, rules: dkRules(port) });
    writeFileSync(join(sb.dir, '.env'), ENV_PRET + extra);
    const r = await sb.run(['--docker', '--yes']);
    assert.equal(r.code, 0, r.out);
    assert.match(r.out, new RegExp(`port ${port} est joignable en HTTP non chiffré depuis toutes les adresses réseau`), extra);
    assert.match(r.out, /ufw/);
    assert.match(r.out, /BIND_ADDR=127\.0\.0\.1/);
    assert.ok(r.out.indexOf('L\'appli répond') < r.out.indexOf('joignable en HTTP'), 'après la vérification');
    sb.stopServer();
  }
});

test('Docker : BIND_ADDR en boucle locale : pas d\'avertissement, et l\'appli est interrogée à cette adresse', async () => {
  for (const line of ['BIND_ADDR=127.0.0.1\n', 'BIND_ADDR="127.0.0.2"  # tunnel\n']) {
    const port = await freePort();
    const host = line.includes('127.0.0.2') ? '127.0.0.2' : '127.0.0.1';
    const sb = sandbox({ composePort: port, rules: dkRules(port, [{ match: 'compose up', serve: port, host, out: 'Started' }]) });
    writeFileSync(join(sb.dir, '.env'), ENV_PRET + line);
    const r = await sb.run(['--docker', '--yes']);
    assert.equal(r.code, 0, r.out);
    assert.match(r.out, new RegExp(`L'appli répond sur http://${host.replaceAll('.', '\\.')}:${port}`));
    assert.doesNotMatch(r.out, /joignable en HTTP/);
    sb.stopServer();
  }
});

test('Docker --check : contrôle sans démarrer ni écrire .env', async () => {
  const port = await freePort();
  const sb = sandbox({ composePort: port, rules: dkRules(port) });
  const r = await sb.run(['--docker', '--check']);
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /rien n'a été modifié/);
  assert.equal(sb.called('compose up').length, 0);
  assert.equal(existsSync(join(sb.dir, '.env')), false);
});

// =================== TERMINAL RÉEL (pty) ET WRAPPER ===================

const PTY_DRIVER = `
import os, pty, sys, time, select, json
node, script, argsj, stepsj, outj = sys.argv[1:6]
steps = json.loads(stepsj)
pid, fd = pty.fork()
if pid == 0:
    os.execvpe(node, [node, script] + json.loads(argsj), os.environ)
buf = b''; seen = 0; i = 0; end = time.time() + 40
while time.time() < end:
    r, _, _ = select.select([fd], [], [], 0.2)
    if r:
        try: d = os.read(fd, 4096)
        except OSError: break
        if not d: break
        buf += d
    if i < len(steps) and steps[i][0].encode() in buf[seen:]:
        seen = len(buf)
        time.sleep(0.15)
        os.write(fd, (steps[i][1] + '\\r').encode()); i += 1
try:
    done, st = os.waitpid(pid, os.WNOHANG)
    if done == 0:  # le programme n'a pas fini dans le délai : on l'arrête pour ne jamais bloquer le test
        os.kill(pid, 9)
        _, st = os.waitpid(pid, 0)
except ChildProcessError: st = 0
open(outj, 'w').write(json.dumps({'code': os.waitstatus_to_exitcode(st), 'out': buf.decode(errors='replace')}))
`;

test('Terminal réel (pty) : le mot de passe saisi ne s\'affiche pas, le déploiement garde le terminal, tout aboutit', async (t) => {
  if (spawnSyncOk('python3') === false) return t.skip('python3 absent');
  const app = await appServer();
  const sb = sandbox({ deps: true, rules: cfRules(app.url) });
  writeFileSync(join(sb.dir, 'driver.py'), PTY_DRIVER);
  const outFile = join(sb.dir, 'pty-out.json');
  const steps = [['eCampus (Moodle)', ''], ['en générer un solide', '1'], ['rien ne s\'affiche', STRONG], ['pour confirmer', STRONG], ['L\'activer ?', 'n']];
  await new Promise((resolve) => {
    const c = spawn('python3', [join(sb.dir, 'driver.py'), process.execPath, join(sb.dir, 'scripts/setup.mjs'), '[]', JSON.stringify(steps), outFile], {
      cwd: sb.dir, stdio: 'ignore',
      env: { ...process.env, PATH: `${join(sb.dir, 'bin')}:${process.env.PATH}`, FAKE_SCENARIO: join(sb.dir, 'scenario.json'), FAKE_LOG: join(sb.dir, 'calls.jsonl'), SETUP_POLL_MS: '40', SETUP_HEALTH_TIMEOUT_MS: '2500', SETUP_NET_TIMEOUT_MS: '300', NO_COLOR: '1' },
    });
    c.on('close', resolve);
  });
  const { code, out } = JSON.parse(readFileSync(outFile, 'utf8'));
  assert.equal(code, 0, out);
  assert.ok(!out.includes(STRONG), 'le mot de passe tapé n\'a jamais été affiché');
  assert.equal(sb.called('secret put')[0].stdin, `${STRONG}\n`);
  assert.match(out, /C'est prêt/);
  assert.equal(sb.called('npm run deploy').length, 1);
});

function spawnSyncOk(cmd) { try { return spawnSync(cmd, ['--version'], { stdio: 'ignore' }).status === 0; } catch { return false; } }

test('Wrapper de déploiement : en cas d\'échec, la sortie est gardée dans .wrangler/last-output.log', async () => {
  const sb = sandbox({ rules: [{ match: 'wrangler deploy', code: 1, out: '✘ [ERROR] You need to register a workers.dev subdomain before publishing' }] });
  mkdirSync(join(sb.dir, 'scripts'), { recursive: true });
  copyFileSync(join(REPO, 'scripts/wrangler.mjs'), join(sb.dir, 'scripts/wrangler.mjs'));
  const r = await new Promise((resolve) => {
    const c = spawn(process.execPath, [join(sb.dir, 'scripts/wrangler.mjs'), 'deploy'], { cwd: sb.dir, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, PATH: `${join(sb.dir, 'bin')}:${process.env.PATH}`, FAKE_SCENARIO: join(sb.dir, 'scenario.json'), FAKE_LOG: join(sb.dir, 'calls.jsonl') } });
    let out = ''; c.stdout.on('data', (d) => { out += d; }); c.stderr.on('data', (d) => { out += d; });
    c.on('close', (code) => resolve({ code, out }));
  });
  assert.notEqual(r.code, 0);
  const log = readFileSync(join(sb.dir, '.wrangler/last-output.log'), 'utf8');
  assert.match(log, /register a workers\.dev subdomain/);
});

// =================== REVUE : mot de passe, propriétaire du nom, Windows, Ctrl+D ===================

const existing = (extra = []) => [{ match: 'wrangler deployments list', out: 'Created: 2026-12-13' }, ...extra];

test('Mot de passe existant : une liste précédée d\'un avertissement de wrangler est bien lue, rien n\'est remplacé', async () => {
  const app = await appServer({ stateFailures: 1000 }); // l'appli ne dirait pas « configuré » : seule la liste de secrets prouve le mot de passe
  const sb = sandbox({ deps: true, rules: cfRules(app.url, existing([{ match: 'wrangler secret list', out: '▲ [WARNING] Update available 4.173.1 -> 4.180.0\n[{"name":"APP_PASSWORD","type":"secret_text"}]' }])) });
  const r = await sb.run(['--yes', '--update'], { env: { SETUP_HEALTH_TIMEOUT_MS: '600' } });
  assert.equal(r.code, 0, r.out);
  assert.equal(sb.called('secret put').length, 0, 'le mot de passe n\'est pas remplacé');
  assert.match(r.out, /Mot de passe existant conservé/);
});

test('Mot de passe existant : liste illisible, l\'appli dit qu\'un mot de passe existe : conservé', async () => {
  const app = await appServer(); // /api/auth/state répond configured:true
  const sb = sandbox({ deps: true, rules: cfRules(app.url, existing([{ match: 'wrangler secret list', code: 1, out: 'erreur inattendue' }])) });
  const r = await sb.run(['--yes', '--update']);
  assert.equal(r.code, 0, r.out);
  assert.equal(sb.called('secret put').length, 0);
});

test('Mot de passe : liste illisible, l\'appli dit qu\'aucun mot de passe n\'est défini : il est défini', async () => {
  const app = await appServer({ stateFailures: 1 }); // 1re réponse configured:false, puis true
  const sb = sandbox({ deps: true, rules: cfRules(app.url, existing([{ match: 'wrangler secret list', code: 1, out: 'erreur inattendue' }])) });
  const r = await sb.run(['--yes', '--update', '--password-file', writePw(sb)]);
  assert.equal(r.code, 0, r.out);
  assert.equal(sb.called('secret put').length, 1);
});

test('Mot de passe : liste illisible et appli injoignable sur une installation existante : conservé, avec un avertissement', async () => {
  const sb = sandbox({ deps: true, rules: cfRules('http://127.0.0.1:9', existing([{ match: 'wrangler secret list', code: 1, out: 'erreur' }])) });
  const r = await sb.run(['--yes', '--update'], { env: { SETUP_HEALTH_TIMEOUT_MS: '300' } });
  assert.equal(sb.called('secret put').length, 0, 'jamais remplacé sans certitude');
  assert.match(r.out, /Impossible de savoir si un mot de passe existe déjà/);
});

test('Mot de passe : liste illisible au tout premier déploiement : défini (rien n\'existe encore)', async () => {
  const app = await appServer();
  const sb = sandbox({ deps: true, rules: cfRules(app.url, [{ match: 'wrangler secret list', code: 1, out: 'erreur' }]) });
  const r = await sb.run(['--yes', '--password-file', writePw(sb)]);
  assert.equal(r.code, 0, r.out);
  assert.equal(sb.called('secret put').length, 1);
});

test('Le nom est vérifié avec --name, y compris en --check (pas le nom de wrangler.toml)', async () => {
  const sb = sandbox({ rules: cfRules('http://x'), deps: true });
  const r = await sb.run(['--check', '--name', 'mon-ecampus']);
  assert.equal(r.code, 0, r.out);
  const list = sb.called('deployments list');
  assert.ok(list.length >= 1 && list.every((c) => c.args.join(' ').includes('--name mon-ecampus')), JSON.stringify(list.map((c) => c.args)));
  assert.match(sb.toml(), /^name = "ecampus"$/m, '--check ne modifie pas wrangler.toml');
});

test('Propriétaire du nom : l\'adresse déjà déployée du même nom permet la mise à jour sans option, un autre nom est refusé', async () => {
  const app = await appServer();
  const mine = sandbox({ deps: true, rules: cfRules(app.url, existing([{ match: 'wrangler secret list', out: '[{"name":"APP_PASSWORD"}]' }])) });
  mkdirSync(join(mine.dir, '.wrangler'), { recursive: true });
  writeFileSync(join(mine.dir, '.wrangler/app-url'), 'https://ecampus.demo.workers.dev\n');
  const a = await mine.run(['--yes']);
  assert.equal(a.code, 0, a.out);
  assert.match(a.out, /mise à jour de cette installation/);

  const other = sandbox({ deps: true, rules: cfRules(app.url, existing()) });
  mkdirSync(join(other.dir, '.wrangler'), { recursive: true });
  writeFileSync(join(other.dir, '.wrangler/app-url'), 'https://ecampus.demo.workers.dev\n');
  const b = await other.run(['--yes', '--name', 'blog']);
  assert.equal(b.code, 1, b.out);
  assert.match(b.out, /Un Worker « blog » existe déjà/);
  assert.equal(other.called('npm run deploy').length, 0, 'un autre Worker n\'est jamais écrasé');
});

test('Docker : le programme docker est lancé tel quel (pas docker.cmd) hors Windows', async () => {
  const port = await freePort();
  const sb = sandbox({ composePort: port, rules: dkRules(port) });
  const r = await sb.run(['--docker', '--yes']);
  assert.equal(r.code, 0, r.out);
  assert.ok(sb.calls().every((c) => c.name === 'docker' || c.name === 'npm' || c.name === 'npx'));
});

test('Terminal réel : Ctrl+D à une question : message clair, pas de plantage de Node', async (t) => {
  if (spawnSyncOk('python3') === false) return t.skip('python3 absent');
  const app = await appServer();
  const sb = sandbox({ deps: true, rules: cfRules(app.url) });
  writeFileSync(join(sb.dir, 'driver.py'), PTY_DRIVER);
  const outFile = join(sb.dir, 'pty-out.json');
  await new Promise((resolve) => {
    const c = spawn('python3', [join(sb.dir, 'driver.py'), process.execPath, join(sb.dir, 'scripts/setup.mjs'), '[]', JSON.stringify([['eCampus (Moodle)', '\u0004']]), outFile], {
      cwd: sb.dir, stdio: 'ignore',
      env: { ...process.env, PATH: `${join(sb.dir, 'bin')}:${process.env.PATH}`, FAKE_SCENARIO: join(sb.dir, 'scenario.json'), FAKE_LOG: join(sb.dir, 'calls.jsonl'), SETUP_NET_TIMEOUT_MS: '300', NO_COLOR: '1' },
    });
    c.on('close', resolve);
  });
  const { code, out } = JSON.parse(readFileSync(outFile, 'utf8'));
  assert.equal(code, 1, out);
  assert.match(out, /Plus de réponse possible/);
  assert.match(out, /Tu as fermé la saisie \(Ctrl\+D\)/);
  assert.ok(!/sans terminal/.test(out), 'pas le message du mode sans terminal');
  assert.ok(!/unsettled|Warning: Detected unsettled/i.test(out));
});

test('--check sans dépendances : n\'appelle ni npx ni wrangler (rien n\'est téléchargé), le dit, et va au bout', async () => {
  const sb = sandbox({ rules: cfRules('http://x') });
  const r = await sb.run(['--check']);
  assert.equal(r.code, 0, r.out);
  assert.equal(sb.calls().filter((c) => c.name === 'npx').length, 0);
  assert.match(r.out, /non vérifiée/);
  assert.match(r.out, /Contrôle terminé/);
});

test('--check pas connecté à Cloudflare : le dit sans échouer, n\'interroge pas le nom', async () => {
  const sb = sandbox({ deps: true, rules: cfRules('http://x', [{ match: 'wrangler whoami', out: 'You are not authenticated. Please run `wrangler login`.' }]) });
  const r = await sb.run(['--check']);
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /Pas connecté à Cloudflare/);
  assert.match(r.out, /non vérifiée : pas connecté/);
  assert.match(r.out, /Contrôle terminé/);
  assert.equal(sb.called('deployments list').length, 0);
});

test('Connexion interrompue (login sans sortie, whoami muet) : l\'explication « pas connecté » s\'affiche', async () => {
  const sb = sandbox({ deps: true, rules: cfRules('http://x', [{ match: 'wrangler whoami', code: 1, out: '' }, { match: 'wrangler login', code: 1, out: '' }]) });
  const r = await sb.run([], { stdin: '\n' });
  assert.equal(r.code, 1, r.out);
  assert.match(r.out, /Tu n'es pas connecté à Cloudflare/);
  assert.match(r.out, /npx wrangler login/);
});

test('Le lanceur n\'utilise ni await ni syntaxe récente : il explique un Node trop ancien jusqu\'à Node 12', () => {
  const code = readFileSync(join(REPO, 'scripts/setup.mjs'), 'utf8').replace(/^\/\/.*$/gm, '');
  assert.ok(!/\bawait\b/.test(code), 'aucun await dans le lanceur');
  assert.ok(!/\?\.|\?\?|\blet\b|\bconst\b|=>/.test(code), 'pas de syntaxe récente');
});

test('Terminal réel : Ctrl+C à une question : « Interrompu », code 130, pas de fausse erreur', async (t) => {
  if (spawnSyncOk('python3') === false) return t.skip('python3 absent');
  const app = await appServer();
  const sb = sandbox({ deps: true, rules: cfRules(app.url) });
  writeFileSync(join(sb.dir, 'driver.py'), PTY_DRIVER);
  const outFile = join(sb.dir, 'pty-out.json');
  await new Promise((resolve) => {
    const c = spawn('python3', [join(sb.dir, 'driver.py'), process.execPath, join(sb.dir, 'scripts/setup.mjs'), '[]', JSON.stringify([['eCampus (Moodle)', '\u0003']]), outFile], {
      cwd: sb.dir, stdio: 'ignore',
      env: { ...process.env, PATH: `${join(sb.dir, 'bin')}:${process.env.PATH}`, FAKE_SCENARIO: join(sb.dir, 'scenario.json'), FAKE_LOG: join(sb.dir, 'calls.jsonl'), SETUP_NET_TIMEOUT_MS: '300', NO_COLOR: '1' },
    });
    c.on('close', resolve);
  });
  const { code, out } = JSON.parse(readFileSync(outFile, 'utf8'));
  assert.equal(code, 130, out);
  assert.match(out, /Interrompu/);
  assert.ok(!/Plus de réponse possible/.test(out), 'pas de fausse erreur');
});

// =================== REVUE 3 : build, journal, wrangler.toml, mot de passe, Docker ===================

const runWrapper = (sb, extra = {}) => new Promise((resolve) => {
  mkdirSync(join(sb.dir, 'scripts'), { recursive: true });
  for (const f of ['wrangler.mjs', 'setup-lib.mjs']) copyFileSync(join(REPO, 'scripts', f), join(sb.dir, 'scripts', f));
  const c = spawn(process.execPath, [join(sb.dir, 'scripts/wrangler.mjs'), 'deploy'], { cwd: sb.dir, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, PATH: `${join(sb.dir, 'bin')}:${process.env.PATH}`, FAKE_SCENARIO: join(sb.dir, 'scenario.json'), FAKE_LOG: join(sb.dir, 'calls.jsonl'), ...extra } });
  let out = ''; c.stdout.on('data', (d) => { out += d; }); c.stderr.on('data', (d) => { out += d; });
  c.on('close', (code) => resolve({ code, out }));
});

test('Wrapper : le build échoue (disque plein) : journal gardé, aucun déploiement tenté', async () => {
  const sb = sandbox({ rules: [{ match: 'vite build', code: 1, out: 'error during build:\nError: ENOSPC: no space left on device, write' }] });
  const r = await runWrapper(sb);
  assert.notEqual(r.code, 0);
  assert.match(readFileSync(join(sb.dir, '.wrangler/last-output.log'), 'utf8'), /ENOSPC/);
  assert.equal(sb.called('wrangler deploy').length, 0, 'rien n\'est envoyé si le build échoue');
});

test('Wrapper : le build passe avant le déploiement', async () => {
  const sb = sandbox({ rules: [{ match: 'wrangler deploy', out: 'Deployed ecampus\n  https://ecampus.demo.workers.dev' }] });
  const r = await runWrapper(sb);
  assert.equal(r.code, 0, r.out);
  const order = names(sb);
  assert.ok(order.findIndex((n) => n.includes('vite build')) < order.findIndex((n) => n.includes('wrangler deploy')), order.join(' | '));
  assert.equal(readFileSync(join(sb.dir, '.wrangler/app-url'), 'utf8').trim(), 'https://ecampus.demo.workers.dev');
});

const ptyRun = async (sb, script, args, steps, env = {}) => {
  writeFileSync(join(sb.dir, 'driver.py'), PTY_DRIVER);
  const outFile = join(sb.dir, 'pty-out.json');
  await new Promise((resolve) => {
    const c = spawn('python3', [join(sb.dir, 'driver.py'), process.execPath, join(sb.dir, script), JSON.stringify(args), JSON.stringify(steps), outFile], {
      cwd: sb.dir, stdio: 'ignore',
      env: { ...process.env, PATH: `${join(sb.dir, 'bin')}:${process.env.PATH}`, FAKE_SCENARIO: join(sb.dir, 'scenario.json'), FAKE_LOG: join(sb.dir, 'calls.jsonl'), SETUP_POLL_MS: '40', SETUP_HEALTH_TIMEOUT_MS: '2500', SETUP_NET_TIMEOUT_MS: '300', NO_COLOR: '1', ...env },
    });
    c.on('close', resolve);
  });
  return JSON.parse(readFileSync(outFile, 'utf8'));
};

test('Terminal réel : le déploiement échoue sur un disque plein : le journal est lu et expliqué', async (t) => {
  if (spawnSyncOk('python3') === false) return t.skip('python3 absent');
  const app = await appServer();
  const sb = sandbox({ deps: true, rules: cfRules(app.url, [{ match: 'npm run deploy', code: 1, write: [{ path: '.wrangler/last-output.log', content: 'error during build:\nError: ENOSPC: no space left on device, write' }] }]) });
  const { code, out } = await ptyRun(sb, 'scripts/setup.mjs', [], [['eCampus (Moodle)', '']]);
  assert.equal(code, 1, out);
  assert.match(out, /Le disque est plein/);
  assert.ok(!/Erreur inattendue/.test(out));
});

test('Terminal réel : nouvelle tentative interactive échouée : le journal ne garde pas l\'ancienne cause (sous-domaine)', async (t) => {
  if (spawnSyncOk('python3') === false) return t.skip('python3 absent');
  const sb = sandbox({ rules: [
    { match: 'wrangler deploy', times: 1, code: 1, out: '✘ [ERROR] You need to register a workers.dev subdomain before publishing' },
    { match: 'wrangler deploy', code: 1, out: 'connexion perdue' },
  ] });
  mkdirSync(join(sb.dir, 'scripts'), { recursive: true });
  for (const f of ['wrangler.mjs', 'setup-lib.mjs']) copyFileSync(join(REPO, 'scripts', f), join(sb.dir, 'scripts', f));
  const { code } = await ptyRun(sb, 'scripts/wrangler.mjs', ['deploy'], []);
  assert.notEqual(code, 0);
  const log = readFileSync(join(sb.dir, '.wrangler/last-output.log'), 'utf8');
  assert.ok(!/register a workers\.dev subdomain/.test(log), 'plus la cause périmée');
  assert.match(log, /nouvelle tentative interactive/);
});

test('Terminal réel : Ctrl+D à la saisie du mot de passe : fin de saisie claire, pas trois essais', async (t) => {
  if (spawnSyncOk('python3') === false) return t.skip('python3 absent');
  const app = await appServer();
  const sb = sandbox({ deps: true, rules: cfRules(app.url) });
  const { code, out } = await ptyRun(sb, 'scripts/setup.mjs', [], [['eCampus (Moodle)', ''], ['en générer un solide', '1'], ['rien ne s\'affiche', '\u0004']]);
  assert.equal(code, 1, out);
  assert.match(out, /Plus de réponse possible/);
  assert.ok(!/au moins 12 caractères/.test(out), 'pas de relance après Ctrl+D');
});

test('wrangler.toml sans la ligne ECAMPUS_URL : expliqué, pas de trace d\'erreur', async () => {
  const app = await appServer();
  const sb = sandbox({ deps: true, rules: cfRules(app.url) });
  writeFileSync(join(sb.dir, 'wrangler.toml'), readFileSync(join(sb.dir, 'wrangler.toml'), 'utf8').replace('ECAMPUS_URL = ', '# ECAMPUS_URL = '));
  const r = await sb.run(['--yes', '--url', 'https://moodle.exemple.fr', '--password-file', writePw(sb)]);
  assert.equal(r.code, 1, r.out);
  assert.match(r.out, /la ligne ECAMPUS_URL est introuvable/);
  assert.match(r.out, /git checkout wrangler\.toml/);
  assert.ok(!/Erreur inattendue|at .*\.mjs:\d+/.test(r.out), 'pas de trace de pile');
  assert.equal(sb.called('npm run deploy').length, 0);
});

test('Fichier de mot de passe multi-lignes, avec BOM ou en UTF-16 : refusé avant toute commande', async () => {
  const sb = sandbox({ deps: true, rules: [] });
  const cases = { multi: 'premiere-ligne-assez-longue\nseconde', bom: '\ufeffcorrect-cheval-pile-agrafe\n', utf16: null };
  for (const [name, content] of Object.entries(cases)) {
    const f = join(sb.dir, `pw-${name}.txt`);
    if (name === 'utf16') writeFileSync(f, Buffer.from('\ufeffcorrect-cheval-pile-agrafe\n', 'utf16le')); else writeFileSync(f, content);
    const r = await sb.run(['--yes', '--password-file', f]);
    assert.equal(r.code, 1, name + r.out);
    assert.match(r.out, /Mot de passe refusé/, name);
    assert.match(r.out, /UTF-8|caractère de contrôle/, name);
  }
  assert.equal(sb.calls().length, 0);
});

test('Docker : APP_PASSWORD="" dans .env est un mot de passe vide : généré et écrit', async () => {
  const port = await freePort();
  const sb = sandbox({ composePort: port, rules: dkRules(port) });
  writeFileSync(join(sb.dir, '.env'), 'ECAMPUS_URL=https://ecampus.paris-saclay.fr\nAPP_PASSWORD=""\n');
  const r = await sb.run(['--docker', '--yes']);
  assert.equal(r.code, 0, r.out);
  assert.match(sb.env(), /^APP_PASSWORD=[A-Za-z0-9]{24}$/m);
  assert.doesNotMatch(r.out, /déjà défini dans \.env/);
});

// =================== REVUE 4 ===================

test('Options à valeur vide : refusées avant toute commande (variable non définie), pas de mot de passe aléatoire', async () => {
  const sb = sandbox({ deps: true, rules: [] });
  for (const a of [['--yes', '--password-file='], ['--yes', '--name='], ['--yes', '--url=']]) {
    const r = await sb.run(a);
    assert.equal(r.code, 2, a.join(' ') + r.out);
    assert.match(r.out, /variable d'environnement non définie/);
  }
  assert.equal(sb.calls().length, 0);
});

test('--check sur une installation déjà déployée (autre copie du projet) : un avertissement, pas une erreur', async () => {
  const sb = sandbox({ deps: true, rules: cfRules('http://x', [{ match: 'wrangler deployments list', out: 'Created: 2026-12-13' }]) });
  const r = await sb.run(['--check']);
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /Un Worker « ecampus » existe déjà/);
  assert.match(r.out, /--update/);
  assert.match(r.out, /rien n'a été modifié/);
});

test('Adresse de l\'appli introuvable puis collée avec un chemin : nettoyée, la vérification aboutit', async () => {
  const app = await appServer();
  const sb = sandbox({ deps: true, rules: cfRules(app.url, [{ match: 'npm run deploy', out: 'Deployed.' }]) });
  const r = await sb.run([], { stdin: `\n${app.url}/une/page?x=1\n2\n` });
  assert.equal(r.code, 0, r.out);
  assert.ok(app.hits.health >= 1, 'la santé est interrogée sur l\'adresse nettoyée');
  assert.ok(r.out.includes(app.url) && !r.out.includes('une/page'));
});

test('Adresse de l\'appli collée invalide trois fois : expliqué', async () => {
  const sb = sandbox({ deps: true, rules: cfRules('http://x', [{ match: 'npm run deploy', out: 'Deployed.' }]) });
  const r = await sb.run([], { stdin: '\nn est pas une adresse\n???\n   \n' });
  assert.equal(r.code, 1, r.out);
  assert.match(r.out, /Adresse de l'appli non valide/);
});

test('Mot de passe existant + --password-file : avertissement visible ; --yes le remplace, sans --yes on demande', async () => {
  const app = await appServer();
  const existingRules = [{ match: 'wrangler deployments list', out: 'Created: x' }, { match: 'wrangler secret list', out: '[{"name":"APP_PASSWORD"}]' }];
  const a = sandbox({ deps: true, rules: cfRules(app.url, existingRules) });
  const ya = await a.run(['--yes', '--update', '--password-file', writePw(a)]);
  assert.equal(ya.code, 0, ya.out);
  assert.match(ya.out, /celui du fichier va le remplacer/);
  assert.equal(a.called('secret put').length, 1);
  const b = sandbox({ deps: true, rules: cfRules(app.url, existingRules) });
  const nb = await b.run(['--update', '--password-file', writePw(b)], { stdin: '\nn\n' });
  assert.equal(nb.code, 0, nb.out);
  assert.match(nb.out, /celui du fichier va le remplacer/);
  assert.equal(b.called('secret put').length, 0, 'refus : le mot de passe existant reste');
  assert.match(nb.out, /Mot de passe existant conservé/);
});

test('Wrapper : le build et wrangler sont lancés avec --no-install (jamais de téléchargement d\'un outil quelconque)', async () => {
  const sb = sandbox({ rules: [{ match: 'wrangler deploy', out: 'Deployed ecampus\n  https://ecampus.demo.workers.dev' }] });
  const r = await runWrapper(sb);
  assert.equal(r.code, 0, r.out);
  for (const c of sb.calls()) assert.equal(c.args[0], '--no-install', JSON.stringify(c.args));
});

test('Plusieurs comptes Cloudflare : le nom ne peut pas être vérifié, la cause et la marche à suivre sont données', async () => {
  const sb = sandbox({ deps: true, rules: cfRules('http://x', [{ match: 'wrangler deployments list', code: 1, out: '✘ [ERROR] More than one account available but unable to select one in non-interactive mode.\n  Please set the appropriate `account_id` in your Wrangler configuration file or assign it to the `CLOUDFLARE_ACCOUNT_ID` environment variable.' }]) });
  const r = await sb.run(['--yes', '--password-file', writePw(sb)]);
  assert.equal(r.code, 1, r.out);
  assert.match(r.out, /plusieurs comptes/);
  assert.match(r.out, /CLOUDFLARE_ACCOUNT_ID/);
  assert.ok(!/n'est pas dans la liste des cas connus/.test(r.out));
});

// =================== REVUE 5 ===================

test('Lanceur : une option gardée par npm (npm run setup --check sans « -- ») arrête tout au lieu d\'installer', async () => {
  for (const opt of ['check', 'docker', 'update']) {
    const sb = sandbox({ deps: true, rules: cfRules('http://x') });
    const r = await sb.run([], { env: { [`npm_config_${opt}`]: 'true' } });
    assert.equal(r.code, 2, opt + r.out);
    assert.match(r.out, new RegExp(`npm run setup -- --${opt}`));
    assert.equal(sb.calls().length, 0, 'aucune commande lancée');
  }
  // Bien écrit (avec « -- »), l'option arrive dans les arguments : le contrôle tourne.
  const ok = sandbox({ deps: true, rules: cfRules('http://x') });
  const r = await ok.run(['--check'], { env: { npm_config_check: 'true' } });
  assert.equal(r.code, 0, r.out);
});

test('Le lanceur livré ne lit aucune variable de test', () => {
  const code = readFileSync(join(REPO, 'scripts/setup.mjs'), 'utf8');
  assert.ok(!/ECAMPUS_SETUP/.test(code));
});

test('Docker : --password-file sur un .env qui a déjà un mot de passe : avertissement ; --yes remplace, sinon on demande', async () => {
  const port = await freePort();
  const a = sandbox({ composePort: port, rules: dkRules(port) });
  writeFileSync(join(a.dir, '.env'), 'ECAMPUS_URL=https://ecampus.paris-saclay.fr\nAPP_PASSWORD=AncienMotDePasse1234\n');
  const ya = await a.run(['--docker', '--yes', '--password-file', writePw(a)]);
  assert.equal(ya.code, 0, ya.out);
  assert.match(ya.out, /celui du fichier va le remplacer/);
  assert.match(a.env(), new RegExp(`^APP_PASSWORD=${STRONG}$`, 'm'));
  const port2 = await freePort();
  const b = sandbox({ composePort: port2, rules: dkRules(port2) });
  writeFileSync(join(b.dir, '.env'), 'ECAMPUS_URL=https://ecampus.paris-saclay.fr\nAPP_PASSWORD=AncienMotDePasse1234\n');
  const nb = await b.run(['--docker', '--password-file', writePw(b)], { stdin: '\nn\n' });
  assert.equal(nb.code, 0, nb.out);
  assert.match(b.env(), /^APP_PASSWORD=AncienMotDePasse1234$/m, 'refus : l\'ancien mot de passe reste');
  assert.match(nb.out, /Mot de passe existant conservé/);
});

test('wrangler.toml sans « name » en haut : le name du binding n\'est jamais réécrit', async () => {
  const app = await appServer();
  const sb = sandbox({ deps: true, rules: cfRules(app.url) });
  writeFileSync(join(sb.dir, 'wrangler.toml'), readFileSync(join(sb.dir, 'wrangler.toml'), 'utf8').replace(/^name = "ecampus"\n/m, ''));
  const before = sb.toml();
  const r = await sb.run(['--yes', '--name', 'mon-ecampus', '--password-file', writePw(sb)]);
  assert.equal(r.code, 1, r.out);
  assert.match(r.out, /la ligne name est introuvable/);
  assert.equal(sb.toml(), before, 'fichier intact');
});

// =================== REVUE 6 ===================

const keepRules = (appUrl) => cfRules(appUrl, [{ match: 'wrangler deployments list', out: 'Created: x' }, { match: 'wrangler secret list', out: '[{"name":"APP_PASSWORD"}]' }]);

test('« Le garder ? » : y, yes, Y, oui, entrée vide et toute réponse floue gardent le mot de passe ; seul un non net le remplace', async () => {
  for (const answer of ['y', 'yes', 'Y', 'oui', '', 'x', 'peut-être']) {
    const app = await appServer();
    const sb = sandbox({ deps: true, rules: keepRules(app.url) });
    const r = await sb.run(['--update'], { stdin: `\n${answer}\n` });
    assert.equal(r.code, 0, `${JSON.stringify(answer)} : ${r.out}`);
    assert.equal(sb.called('secret put').length, 0, `réponse ${JSON.stringify(answer)} : le mot de passe doit être gardé`);
  }
  const app = await appServer();
  const sb = sandbox({ deps: true, rules: keepRules(app.url) });
  const r = await sb.run(['--update'], { stdin: '\nn\n2\n' });
  assert.equal(r.code, 0, r.out);
  assert.equal(sb.called('secret put').length, 1, 'un non net remplace');
});

test('« Le remplacer ? » : seul un oui net remplace (o, oui, y, yes) ; le reste garde', async () => {
  for (const [answer, replaces] of [['o', true], ['y', true], ['yes', true], ['oui', true], ['', false], ['x', false], ['n', false], ['peut-être', false]]) {
    const app = await appServer();
    const sb = sandbox({ deps: true, rules: keepRules(app.url) });
    const r = await sb.run(['--update', '--password-file', writePw(sb)], { stdin: `\n${answer}\n` });
    assert.equal(r.code, 0, `${JSON.stringify(answer)} : ${r.out}`);
    assert.equal(sb.called('secret put').length, replaces ? 1 : 0, `réponse ${JSON.stringify(answer)}`);
  }
});

test('Nom de Worker : un tiret final est refusé (Cloudflare le refuse)', async () => {
  const sb = sandbox({ deps: true, rules: [] });
  for (const bad of ['foo-', '-foo', 'Foo', 'a_b', '']) {
    const r = await sb.run(['--yes', '--name', bad]);
    assert.ok(r.code !== 0, bad);
  }
  assert.equal(sb.calls().length, 0);
  const app = await appServer();
  const ok = sandbox({ deps: true, rules: cfRules(app.url) });
  for (const good of ['a', 'mon-ecampus', 'e2']) {
    assert.equal((await ok.run(['--check', '--name', good])).code, 0, good);
  }
});

test('--name déjà pris : arrêt, et wrangler.toml garde son nom (rien n\'est écrit avant la vérification)', async () => {
  const app = await appServer();
  const sb = sandbox({ deps: true, rules: cfRules(app.url, [{ match: 'wrangler deployments list', out: 'Created: x' }]) });
  const r = await sb.run(['--yes', '--name', 'pris', '--password-file', writePw(sb)]);
  assert.equal(r.code, 1, r.out);
  assert.match(r.out, /Un Worker « pris » existe déjà/);
  assert.match(sb.toml(), /^name = "ecampus"$/m, 'le nom d\'origine est intact');
});

test('Lanceur : --url, --name et --password-file gardés par npm sont aussi détectés', async () => {
  for (const [opt, value] of [['url', 'https://a.fr'], ['name', 'mon-ecampus'], ['password_file', 'pw.txt']]) {
    const sb = sandbox({ deps: true, rules: cfRules('http://x') });
    const r = await sb.run([], { env: { [`npm_config_${opt}`]: value } });
    assert.equal(r.code, 2, opt + r.out);
    assert.match(r.out, new RegExp(`--${opt.replace('_', '-')}`));
    assert.equal(sb.calls().length, 0);
  }
  // Bien écrit : l'option est dans les arguments, le contrôle tourne.
  const sb = sandbox({ deps: true, rules: cfRules('http://x') });
  const r = await sb.run(['--check', '--name', 'mon-ecampus'], { env: { npm_config_name: 'mon-ecampus' } });
  assert.equal(r.code, 0, r.out);
});

test('Docker : adresse de Moodle sur le réseau local acceptée ; Cloudflare la refuse', async () => {
  const port = await freePort();
  const d = sandbox({ composePort: port, rules: dkRules(port) });
  const ok = await d.run(['--docker', '--yes', '--url', 'https://192.168.1.20/moodle']);
  assert.equal(ok.code, 0, ok.out);
  assert.match(d.env(), /^ECAMPUS_URL=https:\/\/192\.168\.1\.20\/moodle$/m);
  const c = sandbox({ deps: true, rules: [] });
  const no = await c.run(['--yes', '--url', 'https://192.168.1.20/moodle']);
  assert.equal(no.code, 1);
  assert.match(no.out, /nom de domaine public/);
});

test('Docker : la liste des conteneurs se fait avec un APP_PASSWORD factice (compose l\'exige même pour « ps »)', async () => {
  const port = await freePort();
  const sb = sandbox({ composePort: port, rules: dkRules(port) });
  writeFileSync(join(sb.dir, '.env'), 'ECAMPUS_URL=https://ecampus.paris-saclay.fr\nAPP_PASSWORD=\n');
  const r = await sb.run(['--docker', '--yes']);
  assert.equal(r.code, 0, r.out);
  const ps = sb.called('compose ps -q');
  assert.equal(ps.length, 1);
  assert.equal(ps[0].appPassword, 'set');
});

// =================== MISE À JOUR EN UN CLIC ===================

// Faux Cloudflare : un token valide, un compte, un Worker « ecampus ».
async function cfApi(goodToken = 'cf-token-valide-123', { listAccounts = true, account = 'a1b2c3' } = {}) {
  const hits = [];
  const srv = createServer((req, res) => {
    hits.push(req.url);
    res.setHeader('content-type', 'application/json');
    if (req.headers.authorization !== `Bearer ${goodToken}`) { res.statusCode = 403; return res.end(JSON.stringify({ success: false, errors: [{ code: 10000, message: 'Authentication error' }] })); }
    if (req.url === '/client/v4/accounts') return res.end(JSON.stringify({ success: true, result: listAccounts ? [{ id: account, name: 'Compte' }] : [] }));
    if (req.url === `/client/v4/accounts/${account}/workers/scripts`) return res.end(JSON.stringify({ success: true, result: [{ id: 'ecampus' }] }));
    res.statusCode = 404; res.end('{}');
  });
  await new Promise((ok) => srv.listen(0, '127.0.0.1', ok));
  closers.push(() => srv.close());
  return { url: `http://127.0.0.1:${srv.address().port}/client/v4`, hits, token: goodToken };
}
const cfEnv = (api) => ({ SETUP_CF_API_URL: api.url, SETUP_NO_BROWSER: '1' });

test('Mise à jour en un clic : avec --yes ou sans terminal, rien n\'est demandé, l\'activation dans l\'appli est indiquée', async () => {
  const app = await appServer();
  const sb = sandbox({ deps: true, rules: cfRules(app.url) });
  const { code, out } = await sb.run(['--yes', '--password-file', writePw(sb)]);
  assert.equal(code, 0, out);
  assert.match(out, /\[8\/9\] Mise à jour en un clic/);
  assert.match(out, /Non activée \(il faut coller un token\)/);
  assert.equal(sb.called('secret put CF_UPDATE').length, 0);
});

test('Mise à jour en un clic : déjà activée (secret CF_UPDATE présent), rien n\'est redemandé', async () => {
  const app = await appServer();
  const sb = sandbox({ deps: true, rules: cfRules(app.url, [{ match: 'wrangler secret list', out: '[{"name":"APP_PASSWORD","type":"secret_text"},{"name":"CF_UPDATE","type":"secret_text"}]' }]) });
  const { code, out } = await sb.run(['--yes', '--update']);
  assert.equal(code, 0, out);
  assert.match(out, /Déjà activée/);
});

test('Terminal réel : mise à jour en un clic activée, token vérifié chez Cloudflare, jamais affiché, enregistré avec le compte et le Worker', async (t) => {
  if (spawnSyncOk('python3') === false) return t.skip('python3 absent');
  const app = await appServer();
  const api = await cfApi();
  const sb = sandbox({ deps: true, rules: cfRules(app.url) });
  const steps = [['eCampus (Moodle)', ''], ['en générer un solide', '1'], ['rien ne s\'affiche', STRONG], ['pour confirmer', STRONG], ['L\'activer ?', ''], ['Entrée vide pour passer', api.token]];
  const { code, out } = await ptyRun(sb, 'scripts/setup.mjs', [], steps, cfEnv(api));
  assert.equal(code, 0, out);
  assert.match(out, /permissionGroupKeys=/, 'lien pré-rempli affiché');
  assert.match(out, /Mise à jour en un clic activée/);
  assert.ok(!out.includes(api.token), 'le token collé n\'est jamais affiché');
  const put = sb.called('secret put CF_UPDATE');
  assert.equal(put.length, 1);
  assert.deepEqual(JSON.parse(put[0].stdin), { token: api.token, account: 'a1b2c3', script: 'ecampus' });
});

test('Terminal réel : mauvais token puis bon : la cause est dite, puis l\'activation aboutit', async (t) => {
  if (spawnSyncOk('python3') === false) return t.skip('python3 absent');
  const app = await appServer();
  const api = await cfApi();
  const sb = sandbox({ deps: true, rules: cfRules(app.url) });
  const steps = [['eCampus (Moodle)', ''], ['en générer un solide', '1'], ['rien ne s\'affiche', STRONG], ['pour confirmer', STRONG], ['L\'activer ?', 'o'], ['Entrée vide pour passer', 'token-faux-999'], ['Entrée vide pour passer', api.token]];
  const { code, out } = await ptyRun(sb, 'scripts/setup.mjs', [], steps, cfEnv(api));
  assert.equal(code, 0, out);
  assert.match(out, /Cloudflare refuse ce token/);
  assert.match(out, /Mise à jour en un clic activée/);
  assert.equal(sb.called('secret put CF_UPDATE').length, 1);
});

test('Terminal réel : Entrée vide au token : passé, rien n\'est enregistré, l\'installation continue', async (t) => {
  if (spawnSyncOk('python3') === false) return t.skip('python3 absent');
  const app = await appServer();
  const api = await cfApi();
  const sb = sandbox({ deps: true, rules: cfRules(app.url) });
  const steps = [['eCampus (Moodle)', ''], ['en générer un solide', '1'], ['rien ne s\'affiche', STRONG], ['pour confirmer', STRONG], ['L\'activer ?', 'o'], ['Entrée vide pour passer', '']];
  const { code, out } = await ptyRun(sb, 'scripts/setup.mjs', [], steps, cfEnv(api));
  assert.equal(code, 0, out);
  assert.match(out, /Passé\. Tu pourras l'activer dans l'appli/);
  assert.equal(sb.called('secret put CF_UPDATE').length, 0);
  assert.match(out, /C'est prêt/);
});

test('Terminal réel : --yes ne pose pas la question de la mise à jour en un clic', async (t) => {
  if (spawnSyncOk('python3') === false) return t.skip('python3 absent');
  const app = await appServer();
  const api = await cfApi();
  const sb = sandbox({ deps: true, rules: cfRules(app.url) });
  const { code, out } = await ptyRun(sb, 'scripts/setup.mjs', ['--yes', '--password-file', writePw(sb)], [], cfEnv(api));
  assert.equal(code, 0, out);
  assert.ok(!/L'activer \?/.test(out), 'aucune question avec --yes');
  assert.match(out, /Non activée \(il faut coller un token\)/);
});

test('Terminal réel : token limité qui ne liste aucun compte : le compte de wrangler whoami est essayé, l\'activation aboutit', async (t) => {
  if (spawnSyncOk('python3') === false) return t.skip('python3 absent');
  const app = await appServer();
  const ACC = '0123456789abcdef0123456789abcdef';
  const api = await cfApi('cf-token-limite-456', { listAccounts: false, account: ACC });
  const whoami = `${LOGGED}\n┌──────────────┬──────────────────────────────────┐\n│ Account Name │ Account ID                       │\n├──────────────┼──────────────────────────────────┤\n│ Mon compte   │ ${ACC} │\n└──────────────┴──────────────────────────────────┘`;
  const sb = sandbox({ deps: true, rules: cfRules(app.url, [{ match: 'wrangler whoami', out: whoami }]) });
  const steps = [['eCampus (Moodle)', ''], ['en générer un solide', '1'], ['rien ne s\'affiche', STRONG], ['pour confirmer', STRONG], ['L\'activer ?', ''], ['Entrée vide pour passer', api.token]];
  const { code, out } = await ptyRun(sb, 'scripts/setup.mjs', [], steps, cfEnv(api));
  assert.equal(code, 0, out);
  assert.match(out, /Mise à jour en un clic activée/);
  assert.deepEqual(JSON.parse(sb.called('secret put CF_UPDATE')[0].stdin), { token: api.token, account: ACC, script: 'ecampus' });
});
