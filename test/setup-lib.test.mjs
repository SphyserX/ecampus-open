import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  MIN_NODE, parseArgs, nodeOk, normalizeEcampusUrl, readTomlVar, setTomlVar, validatePassword, generatePassword,
  explain, redact, tail, workerState, isLoggedIn, parseSecretNames, setEnvVar, composePort, composeBind, probeHost, isLoopback, exeName, ownsName, shellLine, normalizeAppUrl, isYes, isNo,
} from '../scripts/setup-lib.mjs';

const TOML = `name = "ecampus"
main = "worker/index.mjs"

[vars]
ECAMPUS_URL = "https://ecampus.paris-saclay.fr"
SYNC_MINUTES = "45"
# ICAL_URL = "https://…"
`;

test('parseArgs : options connues, valeurs, erreurs sur les inconnues', () => {
  assert.deepEqual(parseArgs([]), { docker: false, yes: false, check: false, update: false, help: false, url: null, name: null, passwordFile: null, errors: [] });
  const a = parseArgs(['--docker', '--yes', '--url', 'https://m.test', '--name=mon-ecampus', '--password-file', '/tmp/p', '--update']);
  assert.deepEqual([a.docker, a.yes, a.url, a.name, a.passwordFile, a.update, a.errors], [true, true, 'https://m.test', 'mon-ecampus', '/tmp/p', true, []]);
  assert.match(parseArgs(['--nimporte']).errors[0], /--nimporte/);
  assert.match(parseArgs(['--url']).errors[0], /--url/, 'valeur manquante');
  assert.equal(parseArgs(['--help']).help, true);
  assert.equal(parseArgs(['-h']).help, true);
  assert.equal(parseArgs(['--check']).check, true);
});

test('parseArgs : un mot de passe passé en argument est refusé (il apparaîtrait dans ps)', () => {
  for (const argv of [['--password', 'secret'], ['--password=secret'], ['--app-password', 'x']]) {
    const r = parseArgs(argv);
    assert.match(r.errors.join(' '), /--password-file/, argv.join(' '));
  }
});

test('nodeOk : version minimale lue dans le texte de version', () => {
  assert.equal(MIN_NODE, 24);
  assert.deepEqual(nodeOk('24.0.0'), { ok: true, major: 24 });
  assert.deepEqual(nodeOk('26.15.0'), { ok: true, major: 26 });
  assert.deepEqual(nodeOk('22.11.0'), { ok: false, major: 22 });
  assert.deepEqual(nodeOk('v18.19.1'), { ok: false, major: 18 });
  assert.equal(nodeOk('n-importe-quoi').ok, false);
});

test('normalizeEcampusUrl : https seulement, sans / final, sous-dossier permis, ni requête ni identifiants', () => {
  assert.deepEqual(normalizeEcampusUrl('https://ecampus.paris-saclay.fr/'), { ok: true, url: 'https://ecampus.paris-saclay.fr' });
  assert.deepEqual(normalizeEcampusUrl('  https://moodle.exemple.fr  '), { ok: true, url: 'https://moodle.exemple.fr' });
  assert.deepEqual(normalizeEcampusUrl('ecampus.paris-saclay.fr'), { ok: true, url: 'https://ecampus.paris-saclay.fr' }, 'schéma ajouté');
  assert.deepEqual(normalizeEcampusUrl('https://exemple.fr/moodle/'), { ok: true, url: 'https://exemple.fr/moodle' }, 'Moodle dans un sous-dossier');
  assert.deepEqual(normalizeEcampusUrl('https://exemple.fr:8443'), { ok: true, url: 'https://exemple.fr:8443' });
  for (const bad of ['', 'http://ecampus.fr', 'https://', 'https://user:pass@ecampus.fr', 'https://ecampus.fr/?a=1', 'https://ecampus.fr/#x', 'https://ecampus.fr/a b', 'ftp://x.fr', 'https://a b.fr', 'javascript:alert(1)', 'https://localhost', 'https://127.0.0.1', 'https://192.168.1.5', 'https://ecampus.fr"\n[vars]']) {
    const r = normalizeEcampusUrl(bad);
    assert.equal(r.ok, false, JSON.stringify(bad));
    assert.ok(r.reason.length > 10, 'une raison lisible');
  }
});

test('readTomlVar / setTomlVar : ne touchent que la bonne ligne, relisent le résultat', () => {
  assert.equal(readTomlVar(TOML, 'ECAMPUS_URL'), 'https://ecampus.paris-saclay.fr');
  assert.equal(readTomlVar(TOML, 'name'), 'ecampus');
  assert.equal(readTomlVar(TOML, 'ICAL_URL'), null, 'ligne commentée');
  const a = setTomlVar(TOML, 'ECAMPUS_URL', 'https://moodle.exemple.fr');
  assert.equal(readTomlVar(a, 'ECAMPUS_URL'), 'https://moodle.exemple.fr');
  assert.equal(a.replace('https://moodle.exemple.fr', 'https://ecampus.paris-saclay.fr'), TOML, 'rien d\'autre ne change');
  const b = setTomlVar(TOML, 'name', 'mon-ecampus');
  assert.equal(readTomlVar(b, 'name'), 'mon-ecampus');
  assert.equal(readTomlVar(b, 'ECAMPUS_URL'), 'https://ecampus.paris-saclay.fr');
  assert.throws(() => setTomlVar(TOML, 'INCONNUE', 'x'), /INCONNUE/);
  assert.throws(() => setTomlVar(TOML, 'name', 'a"b'), /guillemet|caractère/i);
  assert.throws(() => setTomlVar(TOML, 'name', 'x\ny = 1'), /caractère|ligne/i);
});

test('setTomlVar : le « & » du remplacement reste littéral, le « \\ » est refusé (échappement TOML)', () => {
  const out = setTomlVar('[vars]\nECAMPUS_URL = "x"\n', 'ECAMPUS_URL', 'https://m.exemple.fr/a&b');
  assert.equal(readTomlVar(out, 'ECAMPUS_URL'), 'https://m.exemple.fr/a&b');
  assert.throws(() => setTomlVar('[vars]\nECAMPUS_URL = "x"\n', 'ECAMPUS_URL', 'a\\b'), /caractère/i);
});

test('validatePassword : longueur, pas de blanc de bord, pas de mot de passe évident', () => {
  assert.equal(validatePassword('correct-cheval-pile-agrafe').ok, true);
  for (const bad of ['', 'court', '12345678901', 'password1234', 'motdepasse12', '            ', ' abcdefghijklmnop', 'abcdefghijklmnop ']) {
    const r = validatePassword(bad);
    assert.equal(r.ok, false, JSON.stringify(bad));
    assert.ok(r.reason.length > 10);
  }
  assert.equal(validatePassword('a'.repeat(200)).ok, false, 'trop long');
});

test('generatePassword : 24 caractères sûrs pour .env et le terminal, jamais deux fois pareil', () => {
  const seen = new Set();
  for (let i = 0; i < 200; i++) {
    const p = generatePassword();
    assert.match(p, /^[A-Za-z0-9]{24}$/);
    assert.equal(validatePassword(p).ok, true);
    seen.add(p);
  }
  assert.equal(seen.size, 200);
  assert.equal(generatePassword(32).length, 32);
});

test('workerState : lit les vraies sorties de « wrangler deployments list »', () => {
  const absent = "✘ [ERROR] A request to the Cloudflare API (/accounts/abc/workers/scripts/ecampus/deployments) failed.\n\n  This Worker does not exist on your account. [code: 10007]";
  assert.equal(workerState(absent, 1), 'absent');
  assert.equal(workerState('Created:     2026-12-13T21:31:00.000Z\nSource:      Upload\n', 0), 'exists');
  assert.equal(workerState('You are not authenticated. Please run `wrangler login`.', 1), 'unknown');
  assert.equal(workerState('fetch failed', 1), 'unknown');
  assert.equal(workerState('', 1), 'unknown');
});

test('isLoggedIn : vraies sorties de « wrangler whoami »', () => {
  assert.equal(isLoggedIn('👋 You are logged in with an OAuth Token, associated with the email x@y.fr.', 0), true);
  assert.equal(isLoggedIn('Getting User settings...\nYou are not authenticated. Please run `wrangler login`.', 0), false);
  assert.equal(isLoggedIn('Not logged in, exiting...', 1), false);
  assert.equal(isLoggedIn('', 1), false);
  assert.equal(isLoggedIn('You are logged in with an API Token', 0), true);
});

test('parseSecretNames : liste JSON de « wrangler secret list »', () => {
  assert.deepEqual(parseSecretNames('[{"name":"APP_PASSWORD","type":"secret_text"}]'), ['APP_PASSWORD']);
  assert.deepEqual(parseSecretNames('[]'), []);
  assert.equal(parseSecretNames('pas du json'), null);
  assert.equal(parseSecretNames('{"a":1}'), null);
});

test('setEnvVar : remplace ou ajoute, garde les commentaires, une valeur à risque est refusée', () => {
  const env = '# Copie\nECAMPUS_URL=https://a.fr\nAPP_PASSWORD=\nSYNC_MINUTES=45\n';
  const a = setEnvVar(env, 'APP_PASSWORD', 'Abcdef123456');
  assert.match(a, /^APP_PASSWORD=Abcdef123456$/m);
  assert.equal(a.split('\n').length, env.split('\n').length);
  assert.match(a, /^# Copie$/m);
  assert.match(setEnvVar(env, 'NOUVELLE', 'v'), /^NOUVELLE=v$/m);
  assert.equal(setEnvVar('A=1', 'B', '2').endsWith('\n'), true);
  assert.throws(() => setEnvVar(env, 'APP_PASSWORD', 'a\nb=1'), /caractère|ligne/i);
  assert.throws(() => setEnvVar(env, 'APP_PASSWORD', 'a b'), /caractère|espace/i);
  assert.throws(() => setEnvVar(env, 'bad key', 'x'), /nom/i);
});

test('redact : masque mots de passe, jetons et en-têtes dans un texte affiché', () => {
  const raw = 'APP_PASSWORD=Sup3rSecret\nCLOUDFLARE_API_TOKEN: abcDEF123456\nAuthorization: Bearer xyz.123\n"password":"hunter2hunter2"\nok ligne normale';
  const out = redact(raw);
  for (const s of ['Sup3rSecret', 'abcDEF123456', 'xyz.123', 'hunter2hunter2']) assert.ok(!out.includes(s), s);
  assert.match(out, /ok ligne normale/);
});

test('tail : les N dernières lignes non vides', () => {
  assert.equal(tail('a\n\nb\nc\nd\n', 2), 'c\nd');
  assert.equal(tail('', 5), '');
});

const CASES = [
  ['network', 'npm error code ENOTFOUND\nnpm error network request to https://registry.npmjs.org/hono failed, reason: getaddrinfo ENOTFOUND registry.npmjs.org'],
  ['network', 'npm error code EAI_AGAIN'],
  ['network', 'npm error code ETIMEDOUT'],
  ['network', 'TypeError: fetch failed\n  cause: Error: getaddrinfo ENOTFOUND api.cloudflare.com'],
  ['npm-permission', "npm error code EACCES\nnpm error syscall mkdir\nnpm error path /usr/lib/node_modules\nnpm error Error: EACCES: permission denied, mkdir '/usr/lib/node_modules'"],
  ['disk-full', 'npm error ENOSPC: no space left on device, write'],
  ['node-engine', 'npm warn EBADENGINE Unsupported engine { package: \'ecampus-open@1.1.0\', required: { node: \'>=24\' } }'],
  ['not-authenticated', 'You are not authenticated. Please run `wrangler login`.'],
  ['not-authenticated', 'Not logged in, exiting...'],
  ['api-auth', '✘ [ERROR] A request to the Cloudflare API (/accounts/abc/workers/scripts/ecampus) failed.\n\n  Authentication error [code: 10000]'],
  ['subdomain', "✘ [ERROR] You need to register a workers.dev subdomain before publishing to workers.dev"],
  ['powershell-policy', 'npm : Impossible de charger le fichier C:\\Program Files\\nodejs\\npm.ps1, car l’exécution de scripts est désactivée sur ce système.'],
  ['powershell-policy', 'npm.ps1 cannot be loaded because running scripts is disabled on this system.'],
  ['docker-missing', 'bash: docker : commande introuvable'],
  ['docker-missing', 'bash: docker: command not found'],
  ['docker-missing', "'docker' n’est pas reconnu en tant que commande interne"],
  ['docker-daemon', 'Cannot connect to the Docker daemon at unix:///var/run/docker.sock. Is the docker daemon running?'],
  ['docker-permission', 'permission denied while trying to connect to the Docker daemon socket at unix:///var/run/docker.sock'],
  ['compose-missing', "docker: 'compose' is not a docker command."],
  ['port-busy', 'Error response from daemon: driver failed programming external connectivity: Bind for 0.0.0.0:3000 failed: port is already allocated'],
  ['port-busy', 'Error: listen EADDRINUSE: address already in use :::3000'],
  ['deps-missing', 'npm error npx canceled due to missing packages and no YES option: ["vite@8.4.3"]'],
  ['deps-missing', 'sh: 1: vite: not found'],
  ['multi-account', '✘ [ERROR] More than one account available but unable to select one in non-interactive mode.\n  Please set the appropriate `account_id` in your Wrangler configuration file'],
  ['toml-parse', '✘ [ERROR] Unexpected character "x" in wrangler.toml at line 5'],
];

test('explain : chaque panne connue est reconnue et expliquée (titre, cause, étapes)', () => {
  for (const [id, sample] of CASES) {
    const e = explain(sample);
    assert.ok(e, `reconnue : ${sample.slice(0, 60)}`);
    assert.equal(e.id, id, sample.slice(0, 60));
    assert.ok(e.title.length > 5 && e.why.length > 20 && e.steps.length >= 1, id);
    assert.ok(e.steps.every((s) => typeof s === 'string' && s.length > 5));
  }
});

test('explain : texte inconnu ou vide = null (le script affiche alors la sortie brute)', () => {
  assert.equal(explain(''), null);
  assert.equal(explain('tout va bien, déployé en 2 s'), null);
  assert.equal(explain('quelque chose d\'imprévu s\'est produit'), null);
});

test('explain : le plus précis gagne (un 403 de permissions n\'est pas « pas connecté »)', () => {
  const both = 'Authentication error [code: 10000]\nYou are not authenticated.';
  assert.equal(explain(both).id, 'api-auth');
});

test('explain : les étapes ne contiennent jamais de secret ni de chemin de l\'utilisateur', () => {
  for (const [, sample] of CASES) {
    const e = explain(sample);
    const all = [e.title, e.why, ...e.steps].join('\n');
    assert.ok(!/\/home\/|C:\\\\Users/.test(all));
  }
});

test('composePort : port hôte lu dans docker-compose.yml, 3000 par défaut', () => {
  assert.equal(composePort('    ports:\n      - "3000:3000"\n'), 3000);
  assert.equal(composePort('    ports:\n      - "3001:3000"\n'), 3001);
  assert.equal(composePort("    ports:\n      - '8080:3000'\n"), 8080);
  assert.equal(composePort('    ports:\n      - 127.0.0.1:3005:3000\n'), 3005);
  assert.equal(composePort('services:\n  a:\n    image: x\n'), 3000);
  assert.equal(composePort('      - "99999:3000"'), 3000, 'port invalide ignoré');
  assert.equal(composePort('    ports:\n      - "${BIND_ADDR:+${BIND_ADDR}:}3000:3000"\n'), 3000);
  assert.equal(composePort('    ports:\n      - "${BIND_ADDR:+${BIND_ADDR}:}3007:3000"\n'), 3007);
  assert.equal(composePort(readFileSync(new URL('../docker-compose.yml', import.meta.url), 'utf8').replace('}3000:3000', '}3009:3000')), 3009, 'fichier du dépôt, port changé');
});

test('composeBind : adresse de publication du port, selon le fichier et BIND_ADDR', () => {
  const line = (v) => `    ports:\n      - "${v}"\n`;
  assert.equal(composeBind(line('3000:3000'), '127.0.0.1'), '', 'ancienne forme : BIND_ADDR sans effet');
  assert.equal(composeBind(line('127.0.0.1:3000:3000'), ''), '127.0.0.1');
  assert.equal(composeBind(line('${BIND_ADDR:+${BIND_ADDR}:}3000:3000'), ''), '');
  assert.equal(composeBind(line('${BIND_ADDR:+${BIND_ADDR}:}3000:3000'), '192.168.1.10'), '192.168.1.10');
});

test('probeHost et isLoopback : où interroger l’appli, et si le port reste sur la machine', () => {
  assert.deepEqual(['', '0.0.0.0', '192.168.1.10', '127.0.0.2', '::', '[::]', '::1', '[::1]'].map(probeHost),
    ['127.0.0.1', '127.0.0.1', '192.168.1.10', '127.0.0.2', '[::1]', '[::1]', '[::1]', '[::1]']);
  assert.deepEqual(['127.0.0.1', '127.0.0.2', '::1', '[::1]'].map(isLoopback), [true, true, true, true]);
  assert.deepEqual(['', '0.0.0.0', '192.168.1.10', '::'].map(isLoopback), [false, false, false, false]);
});

test('parseArgs : la valeur d\'un --password donné par erreur n\'est ni répétée ni prise pour une option', () => {
  for (const argv of [['--password', 'secretValue123'], ['--app-password', 'secretValue123', '--docker']]) {
    const r = parseArgs(argv);
    assert.equal(r.errors.length, 1, argv.join(' '));
    assert.ok(!r.errors[0].includes('secretValue123'));
  }
  assert.equal(parseArgs(['--password', 'x', '--docker']).docker, true, 'les autres options restent lues');
});

test('parseSecretNames : tolère des lignes avant ou après le JSON (avertissement de wrangler)', () => {
  assert.deepEqual(parseSecretNames('Update available 4.173.1 -> 4.180.0\n[{"name":"APP_PASSWORD","type":"secret_text"}]\n'), ['APP_PASSWORD']);
  assert.deepEqual(parseSecretNames('⛅️ wrangler\n[]\nfin'), []);
  assert.equal(parseSecretNames('[pas du json]'), null);
  assert.equal(parseSecretNames('rien de tel'), null);
});

test('exeName : seuls npm et npx prennent .cmd sous Windows (docker est un .exe)', () => {
  assert.equal(exeName('npm', 'win32'), 'npm.cmd');
  assert.equal(exeName('npx', 'win32'), 'npx.cmd');
  assert.equal(exeName('docker', 'win32'), 'docker');
  for (const c of ['npm', 'npx', 'docker']) assert.equal(exeName(c, 'linux'), c);
  assert.equal(exeName('npm', 'darwin'), 'npm');
});

test('ownsName : l\'adresse déjà déployée prouve le nom du Worker', () => {
  assert.equal(ownsName('https://ecampus.demo.workers.dev\n', 'ecampus'), true);
  assert.equal(ownsName('https://ecampus.demo.workers.dev', 'blog'), false);
  assert.equal(ownsName('https://ecampus-2.demo.workers.dev', 'ecampus'), false, 'préfixe de nom différent');
  assert.equal(ownsName('', 'ecampus'), false);
  assert.equal(ownsName('pas une adresse', 'ecampus'), false);
});

test('parseSecretNames : avertissements au format « ▲ [WARNING] » avant et après le JSON', () => {
  const out = '▲ [WARNING] Update available 4.173.1 -> 4.180.0\n\n[{"name":"APP_PASSWORD","type":"secret_text"},{"name":"X","type":"secret_text"}]\n▲ [WARNING] autre [note]\n';
  assert.deepEqual(parseSecretNames(out), ['APP_PASSWORD', 'X']);
  assert.deepEqual(parseSecretNames('[INFO] début\n[]\n[INFO] fin'), []);
  assert.equal(parseSecretNames('[WARNING] seulement un avertissement'), null);
});

test('shellLine : une seule ligne pour Windows, arguments protégés, .cmd seulement pour npm et npx', () => {
  assert.equal(shellLine('npm', ['run', 'deploy'], 'win32'), 'npm.cmd run deploy');
  assert.equal(shellLine('docker', ['compose', 'up', '-d', '--build'], 'win32'), 'docker compose up -d --build');
  assert.equal(shellLine('npx', ['wrangler', 'secret', 'put', 'APP_PASSWORD'], 'win32'), 'npx.cmd wrangler secret put APP_PASSWORD');
  assert.equal(shellLine('npx', ['wrangler', 'deployments', 'list', '--name', 'mon ecampus'], 'win32'), 'npx.cmd wrangler deployments list --name "mon ecampus"');
  assert.equal(shellLine('npx', ['a&b', 'c"d'], 'win32'), 'npx.cmd "a&b" "c""d"', 'caractères du shell neutralisés');
  assert.equal(shellLine('npm', ['run', 'deploy'], 'linux'), 'npm run deploy');
});

test('validatePassword : retour à la ligne, NUL, BOM (fichier UTF-16 ou multi-lignes) refusés', () => {
  for (const bad of ['premiere-ligne-assez-longue\ndeuxieme', 'correct-cheval-pile\r', 'correct-cheval-pile\u0000', '\ufeffcorrect-cheval-pile-agrafe', 'c\u0000o\u0000r\u0000r\u0000e\u0000c\u0000t\u0000-\u0000c\u0000h\u0000e\u0000v\u0000a\u0000l\u0000']) {
    const r = validatePassword(bad);
    assert.equal(r.ok, false, JSON.stringify(bad));
    assert.match(r.reason, /UTF-8|caractère de contrôle/);
  }
  assert.equal(validatePassword('correct-cheval-pile-agrafe').ok, true);
});

test('explain : « Unexpected character » d\'un autre outil n\'est pas pris pour un wrangler.toml abîmé', () => {
  assert.equal(explain('✘ [ERROR] Unexpected character "@" in src/app.js:12:4'), null);
  assert.equal(explain('SyntaxError: Unexpected character in JSON at position 0'), null);
  assert.equal(explain('Error parsing TOML: unexpected character at line 3')?.id, 'toml-parse');
  assert.equal(explain('Unexpected character "x" in wrangler.toml at line 5').id, 'toml-parse');
});

test('parseArgs : valeur vide (variable non définie) ou nom hérité de Object : refusés', () => {
  for (const argv of [['--password-file='], ['--name='], ['--url='], ['--password-file', ''], ['--url', '--yes']]) {
    const r = parseArgs(argv);
    assert.ok(r.errors.length >= 1, argv.join(' '));
  }
  for (const word of ['constructor', 'toString', 'valueOf', '__proto__', 'hasOwnProperty']) {
    const r = parseArgs([word]);
    assert.match(r.errors[0] ?? '', /Option inconnue/, word);
    assert.ok(!Object.hasOwn(r, word), 'aucune clé parasite dans le résultat');
  }
  assert.equal(parseArgs(['--url', 'https://a.fr']).errors.length, 0);
});

test('shellLine : un « % » est refusé (cmd.exe le développerait), pas de retour à la ligne', () => {
  assert.throws(() => shellLine('npx', ['--name', '%PATH%'], 'win32'), /non pris en charge/);
  assert.throws(() => shellLine('npx', ['a\nb'], 'win32'), /non pris en charge/);
  assert.equal(shellLine('npx', ['--name', 'mon-ecampus'], 'win32'), 'npx.cmd --name mon-ecampus');
});

test('normalizeAppUrl : adresse collée nettoyée, ou refusée', () => {
  assert.equal(normalizeAppUrl('ecampus.moi.workers.dev'), 'https://ecampus.moi.workers.dev');
  assert.equal(normalizeAppUrl('  https://ecampus.moi.workers.dev/api/health?x=1  '), 'https://ecampus.moi.workers.dev');
  assert.equal(normalizeAppUrl('http://127.0.0.1:8787/abc'), 'http://127.0.0.1:8787');
  for (const bad of ['', 'pas une adresse', 'a b.dev', 'ftp://x.dev', 'https://u:p@x.dev', 'https://"x".dev', null]) assert.equal(normalizeAppUrl(bad), null, String(bad));
});

const BINDING_TOML = `main = "worker/index.mjs"

[[durable_objects.bindings]]
name = "ECAMPUS"
class_name = "EcampusDO"

[vars]
ECAMPUS_URL = "https://ecampus.paris-saclay.fr"
`;

test('wrangler.toml : « name » est celui du haut du fichier, jamais le name d\'un binding ; ECAMPUS_URL se lit sous [vars]', () => {
  assert.equal(readTomlVar(BINDING_TOML, 'name'), null, 'pas de name en haut : le binding ECAMPUS n\'est pas pris pour lui');
  assert.throws(() => setTomlVar(BINDING_TOML, 'name', 'mon-ecampus'), /introuvable/);
  const withTop = `name = "ecampus"\n${BINDING_TOML}`;
  assert.equal(readTomlVar(withTop, 'name'), 'ecampus');
  const renamed = setTomlVar(withTop, 'name', 'mon-ecampus');
  assert.match(renamed, /^name = "mon-ecampus"$/m);
  assert.match(renamed, /^name = "ECAMPUS"$/m, 'le binding est intact');
  assert.equal(readTomlVar(BINDING_TOML, 'ECAMPUS_URL'), 'https://ecampus.paris-saclay.fr');
  assert.equal(readTomlVar('ECAMPUS_URL = "https://hors-vars.fr"\n[autre]\nx = 1\n', 'ECAMPUS_URL'), null, 'hors de [vars] : ignoré');
  assert.throws(() => setTomlVar('[autre]\nECAMPUS_URL = "x"\n', 'ECAMPUS_URL', 'https://a.fr'), /sous \[vars\]/);
});

test('wrangler.toml du dépôt : name et ECAMPUS_URL se lisent et se modifient', async () => {
  const { readFileSync } = await import('node:fs');
  const real = readFileSync(new URL('../wrangler.toml', import.meta.url), 'utf8');
  assert.equal(readTomlVar(real, 'name'), 'ecampus');
  assert.match(readTomlVar(real, 'ECAMPUS_URL'), /^https:\/\//);
  const out = setTomlVar(setTomlVar(real, 'name', 'autre'), 'ECAMPUS_URL', 'https://m.exemple.fr');
  assert.equal(readTomlVar(out, 'name'), 'autre');
  assert.equal(readTomlVar(out, 'ECAMPUS_URL'), 'https://m.exemple.fr');
  assert.match(out, /^name = "ECAMPUS"$/m, 'le binding Durable Object est intact');
});

test('isYes / isNo : réponses explicites seulement', () => {
  for (const y of ['o', 'O', 'oui', 'Oui', 'y', 'Y', 'yes', ' YES ']) assert.equal(isYes(y), true, y);
  for (const n of ['n', 'N', 'non', 'no', ' No ']) assert.equal(isNo(n), true, n);
  for (const x of ['', 'x', 'peut-être', 'ok', 'oui merci', 'nope', null, undefined]) { assert.equal(isYes(x), false, String(x)); assert.equal(isNo(x), false, String(x)); }
  assert.equal(isYes('n'), false); assert.equal(isNo('y'), false);
});

test('normalizeEcampusUrl : adresses privées permises pour Docker seulement (option), https toujours exigé', () => {
  for (const u of ['https://192.168.1.20/moodle', 'https://localhost', 'https://moodle']) {
    assert.equal(normalizeEcampusUrl(u).ok, false, u);
    assert.equal(normalizeEcampusUrl(u, { allowPrivate: true }).ok, true, u);
  }
  assert.equal(normalizeEcampusUrl('http://192.168.1.20', { allowPrivate: true }).ok, false, 'http refusé même en privé');
  assert.equal(normalizeEcampusUrl('https://user:p@192.168.1.20', { allowPrivate: true }).ok, false);
});

test('wrangler.toml : un en-tête suivi d\'un commentaire reste un en-tête', () => {
  const t = 'name = "ecampus"\n\n[vars] # réglages\nECAMPUS_URL = "https://a.fr"\n\n[triggers] # cron\ncrons = ["*/5 * * * *"]\n';
  assert.equal(readTomlVar(t, 'ECAMPUS_URL'), 'https://a.fr');
  assert.equal(readTomlVar(setTomlVar(t, 'ECAMPUS_URL', 'https://b.fr'), 'ECAMPUS_URL'), 'https://b.fr');
});

test('parseSecretNames : plus de 30 crochets d\'avertissement avant le JSON', () => {
  const warnings = Array.from({ length: 80 }, (_, i) => `▲ [WARNING ${i}] note [a] [b]`).join('\n');
  assert.deepEqual(parseSecretNames(`${warnings}\n[\n  {\n    "name": "APP_PASSWORD",\n    "type": "secret_text"\n  }\n]\n`), ['APP_PASSWORD']);
});

test('Lien du token de l\'assistant identique à celui de l\'appli', async () => {
  const { TOKEN_URL } = await import('../scripts/setup-lib.mjs');
  const app = await import('../server/tokenlink.mjs');
  assert.equal(TOKEN_URL, app.TOKEN_URL);
});

test('accountIdsFromWhoami : identifiants de compte de la sortie de wrangler whoami, sans doublon', async () => {
  const { accountIdsFromWhoami } = await import('../scripts/setup-lib.mjs');
  const out = '👋 You are logged in\n│ Perso │ 0123456789abcdef0123456789abcdef │\n│ Asso  │ fedcba9876543210fedcba9876543210 │\n│ Perso │ 0123456789abcdef0123456789abcdef │';
  assert.deepEqual(accountIdsFromWhoami(out), ['0123456789abcdef0123456789abcdef', 'fedcba9876543210fedcba9876543210']);
  assert.deepEqual(accountIdsFromWhoami('Not logged in'), []);
});
