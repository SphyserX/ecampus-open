// Assistant d'installation (npm run setup) : installe, configure, déploie et vérifie, en expliquant chaque panne.
// Deux modes : Cloudflare Workers (par défaut) et Docker (--docker). Le token eCampus n'est jamais demandé ici :
// il se saisit dans l'appli. Le mot de passe de l'appli ne passe jamais en argument de commande.
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { createServer } from 'node:net';
import { existsSync, readFileSync, writeFileSync, copyFileSync, chmodSync, mkdirSync, rmSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  ISSUES_URL, parseArgs, normalizeEcampusUrl, validatePassword, generatePassword, readTomlVar, setTomlVar, setEnvVar,
  composePort, composeBind, isLoopback, probeHost, isLoggedIn, workerState, parseSecretNames, explain, redact, tail, exeName, ownsName, shellLine, normalizeAppUrl, isYes, isNo,
  TOKEN_URL, CF_TOKEN_RE, updateSecret, accountIdsFromWhoami,
} from './setup-lib.mjs';
import { readHidden, readLine } from './prompt.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const num = (v, d) => (Number.isFinite(Number(v)) && Number(v) > 0 ? Number(v) : d);
const POLL_MS = () => num(process.env.SETUP_POLL_MS, 4000);
const HEALTH_MS = () => num(process.env.SETUP_HEALTH_TIMEOUT_MS, 240000);
const NET_MS = () => num(process.env.SETUP_NET_TIMEOUT_MS, 8000);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const color = process.stdout.isTTY && !process.env.NO_COLOR;
const paint = (c, s) => (color ? `\x1b[${c}m${s}\x1b[0m` : s);
const say = (s = '') => console.log(s);
const step = (n, total, s) => say(`\n${paint('1;36', `[${n}/${total}]`)} ${paint('1', s)}`);
const ok = (s) => say(`  ${paint('32', '✔')} ${s}`);
const info = (s) => say(`    ${s}`);
const warn = (s) => say(`  ${paint('33', '!')} ${s}`);

// Une étape qui échoue : porte la sortie de la commande, que le gestionnaire central explique.
class Fail extends Error {
  constructor(message, { output = '', custom = null } = {}) { super(message); this.output = output; this.custom = custom; }
}

function report(e) {
  const found = e.custom ?? explain(e.output);
  say('');
  if (found) {
    say(`${paint('1;31', '✘')} ${paint('1', found.title)}`);
    say(`\n  Pourquoi : ${found.why}\n\n  Que faire :`);
    found.steps.forEach((s, i) => say(`   ${i + 1}. ${s}`));
  } else {
    say(`${paint('1;31', '✘')} ${paint('1', e.message || 'Une étape a échoué.')}`);
    const raw = tail(redact(e.output || ''), 15);
    if (raw) say(`\n  Dernières lignes de la commande :\n${raw.split('\n').map((l) => `    ${l}`).join('\n')}`);
    say(`\n  Cette panne n'est pas dans la liste des cas connus. Si ça persiste, ouvre une demande avec ces lignes : ${ISSUES_URL}`);
  }
  say('\n  Quand c\'est réglé, relance la même commande : l\'assistant reprend où il s\'était arrêté, rien n\'est refait inutilement.\n');
}

// ---------- Questions ----------
function makePrompter() {
  const tty = !!(process.stdin.isTTY && process.stdout.isTTY);
  let rl = null; let closed = false; let waiting = null; const queue = [];
  const init = () => {
    if (rl) return;
    rl = createInterface({ input: process.stdin });
    rl.on('line', (l) => { if (waiting) { const w = waiting; waiting = null; w(l); } else queue.push(l); });
    rl.on('close', () => { closed = true; if (waiting) { const w = waiting; waiting = null; w(null); } });
  };
  const line = () => { init(); if (queue.length) return Promise.resolve(queue.shift()); if (closed) return Promise.resolve(null); return new Promise((r) => { waiting = r; }); };
  const eof = () => new Fail("L'assistant attend une réponse mais n'en reçoit plus.", {
    custom: tty ? { title: 'Plus de réponse possible', why: 'Tu as fermé la saisie (Ctrl+D) avant de répondre : rien n\'a été modifié par cette question.', steps: ['Relance npm run setup quand tu veux continuer : il reprend où il s\'était arrêté.'] } : { title: 'Plus de réponse possible', why: 'La saisie est fermée (script lancé sans terminal) alors qu\'une question restait à poser.', steps: ['Lance npm run setup directement dans un terminal pour répondre aux questions.', 'Ou ajoute --yes avec les options nécessaires (--url, --name, --password-file) : npm run setup -- --help.'] },
  });
  return {
    tty,
    async ask(q, def = '') {
      const text = def ? `${q} [${def}] ` : `${q} `;
      let a;
      if (tty) a = await readLine(text); else { process.stdout.write(text); a = await line(); }
      if (a === null) throw eof();
      if (!tty) say('');
      return a.trim() || def;
    },
    async askHidden(q) {
      let a;
      if (tty) a = await readHidden(q); else { process.stdout.write(q); a = await line(); say(''); }
      if (a === null) throw eof();
      return a;
    },
    close() { rl?.close(); },
  };
}

// ---------- Commandes ----------

// Lance une commande. `stream` : la sortie s'affiche en direct ; `input` : texte envoyé sur l'entrée standard.
function run(cmd, args, { input = null, stream = false, inherit = false, env = {} } = {}) {
  return new Promise((resolve) => {
    let out = '';
    let child;
    try {
      const win = process.platform === 'win32';
      child = (win ? (c, a, o) => spawn(shellLine(c, a), o) : spawn)(cmd, args, {
        cwd: ROOT, shell: win,
        stdio: inherit ? 'inherit' : [input === null ? 'ignore' : 'pipe', 'pipe', 'pipe'],
        env: { ...process.env, WRANGLER_HIDE_BANNER: 'true', ...env },
      });
    } catch (e) { return resolve({ code: 127, out: `spawn ${cmd} ENOENT ${e.message}` }); }
    child.on('error', (e) => resolve({ code: 127, out: `spawn ${cmd} ${e.code || ''} ${e.message}` }));
    if (!inherit) {
      // Affichage en direct ligne par ligne, avec les secrets masqués : une valeur coupée entre deux morceaux ne passe pas.
      let partial = '';
      const show = (d) => {
        partial += d;
        const lines = partial.split('\n'); partial = lines.pop();
        if (lines.length) process.stdout.write(`${redact(lines.join('\n'))}\n`);
      };
      const on = (d) => { out += d; if (stream) show(d); };
      child.stdout.on('data', on); child.stderr.on('data', on);
      child.on('close', () => { if (stream && partial) process.stdout.write(`${redact(partial)}\n`); });
      if (input !== null) { child.stdin.on('error', () => {}); child.stdin.end(input); }
    }
    child.on('close', (code) => resolve({ code: code ?? 1, out }));
  });
}

// ---------- Réseau ----------
async function fetchStatus(url) {
  try {
    const r = await fetch(url, { signal: AbortSignal.timeout(NET_MS()), redirect: 'follow' });
    return { ok: r.ok, status: r.status, body: await r.text().catch(() => '') };
  } catch (e) { return { ok: false, error: e.cause?.code || e.message }; }
}

async function waitFor(label, fn, { onFirstFail } = {}) {
  const t0 = Date.now(); let first = true; let last = '';
  while (Date.now() - t0 < HEALTH_MS()) {
    const r = await fn();
    if (r.ok) { if (!first) say(''); return { ok: true }; }
    last = r.detail || '';
    if (first) { first = false; onFirstFail?.(last); process.stdout.write('    attente '); }
    process.stdout.write('.');
    await sleep(POLL_MS());
  }
  say('');
  return { ok: false, detail: last, label };
}

const portFree = (port) => new Promise((resolve) => {
  const s = createServer();
  s.once('error', () => resolve(false));
  s.once('listening', () => s.close(() => resolve(true)));
  s.listen(port, '0.0.0.0');
});

// ---------- Fichiers ----------
const read = (p) => readFileSync(join(ROOT, p), 'utf8');
const write = (p, s) => writeFileSync(join(ROOT, p), s);

function checkProject(needs) {
  let name = null;
  try { name = JSON.parse(read('package.json')).name; } catch { /* absent ou illisible */ }
  if (name !== 'ecampus-open') {
    throw new Fail('Ce dossier n\'est pas celui du projet ecampus-open.', { custom: { title: 'Mauvais dossier', why: 'L\'assistant se lance depuis le dossier du projet, qui contient package.json et wrangler.toml.', steps: ['Place-toi dans le dossier téléchargé (cd ecampus-open), puis relance npm run setup.'] } });
  }
  for (const f of needs) {
    if (!existsSync(join(ROOT, f))) throw new Fail(`Fichier manquant : ${f}`, { custom: { title: `Le fichier ${f} est introuvable`, why: 'Le projet semble incomplet (téléchargement interrompu ou fichier supprimé).', steps: [`Retélécharge le projet, ou restaure le fichier : git checkout ${f}`] } });
  }
}

// ---------- Mot de passe de l'appli ----------
function checkPassword(pw, envSafe) {
  const v = validatePassword(pw);
  if (!v.ok) return v.reason;
  if (envSafe) { try { setEnvVar('', 'APP_PASSWORD', pw); } catch (e) { return `${e.message}. Choisis un mot de passe de lettres et chiffres, ou laisse l'assistant en générer un.`; } }
  return null;
}

function loadPasswordFile(args, envSafe) {
  let pw;
  try { pw = readFileSync(args.passwordFile, 'utf8').replace(/\r?\n$/, ''); } catch (e) {
    throw new Fail(`Impossible de lire le fichier de mot de passe : ${e.code || e.message}`, { custom: { title: 'Fichier de mot de passe illisible', why: `Le fichier donné avec --password-file n'a pas pu être lu (${e.code || e.message}).`, steps: ['Vérifie le chemin et les droits du fichier.', 'Il doit contenir seulement le mot de passe, sur une ligne.'] } });
  }
  const bad = checkPassword(pw, envSafe);
  if (bad) throw new Fail(bad, { custom: { title: 'Mot de passe refusé', why: bad, steps: ['Corrige le fichier indiqué par --password-file, ou retire l\'option pour que l\'assistant te le demande.'] } });
  return { password: pw, generated: false };
}

// Écrit une valeur dans wrangler.toml ; une ligne introuvable ou une valeur refusée est expliquée, pas un plantage.
function writeToml(key, value) {
  try { write('wrangler.toml', setTomlVar(read('wrangler.toml'), key, value)); } catch (e) {
    throw new Fail(e.message, { custom: { title: `wrangler.toml : la ligne ${key} est introuvable ou refusée`, why: e.message, steps: [`Vérifie que wrangler.toml contient bien une ligne ${key} = "…" (non commentée) dans la partie qui la concerne.`, 'Pour repartir d\'un fichier propre : git checkout wrangler.toml, puis relance npm run setup.'] } });
  }
}

const NAME_RE = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/;
const urlFail = (reason) => new Fail(reason, { custom: { title: 'Adresse eCampus invalide', why: reason, steps: ['Donne l\'adresse comme tu la vois dans ton navigateur, par exemple https://ecampus.paris-saclay.fr'] } });
const nameFail = () => new Fail('Nom invalide.', { custom: { title: 'Nom de Worker invalide', why: 'Le nom ne peut contenir que des minuscules, des chiffres et des tirets (63 caractères au plus).', steps: ['Choisis par exemple : mon-ecampus'] } });

// Les options données sur la ligne de commande sont contrôlées avant toute commande : rien n'est déployé pour découvrir ensuite une faute.
function prevalidate(args, envSafe) {
  if (args.url) { const n = normalizeEcampusUrl(args.url, { allowPrivate: envSafe }); if (!n.ok) throw urlFail(n.reason); }
  if (args.name && !NAME_RE.test(args.name)) throw nameFail();
  if (args.passwordFile) loadPasswordFile(args, envSafe);
}

async function choosePassword(args, p, { envSafe = false } = {}) {
  const check = (pw) => checkPassword(pw, envSafe);
  if (args.passwordFile) return loadPasswordFile(args, envSafe);
  if (args.yes) return { password: generatePassword(), generated: true };
  say('  Le mot de passe de l\'appli protège ton token eCampus : l\'appli est publique sur Internet.');
  const mode = await p.ask('  Le choisir toi-même (1) ou en générer un solide (2) ?', '2');
  if (mode !== '1') return { password: generatePassword(), generated: true };
  for (let i = 0; i < 3; i++) {
    const a = await p.askHidden('  Mot de passe (12 caractères au moins, rien ne s\'affiche) : ');
    const bad = check(a);
    if (bad) { warn(bad); continue; }
    const b = await p.askHidden('  Retape-le pour confirmer : ');
    if (a !== b) { warn('Les deux saisies sont différentes, recommence.'); continue; }
    return { password: a, generated: false };
  }
  throw new Fail('Trois essais sans mot de passe valide.', { custom: { title: 'Mot de passe non défini', why: 'Trois saisies de suite ont été refusées.', steps: ['Relance npm run setup et choisis l\'option 2 : l\'assistant en génère un solide.'] } });
}

function showGenerated(pw) {
  say(`\n  ${paint('1', 'Mot de passe de l\'appli (affiché une seule fois, note-le maintenant) :')}`);
  say(`\n      ${paint('1;33', pw)}\n`);
}

// ---------- Mode Cloudflare ----------
const CF_STEPS = 9;

// ---------- Mise à jour en un clic ----------
const CF_API = () => (process.env.SETUP_CF_API_URL || 'https://api.cloudflare.com/client/v4').replace(/\/$/, '');

// Ouvre le lien dans le navigateur si possible ; sinon l'adresse affichée suffit.
function openBrowser(url) {
  if (process.env.SETUP_NO_BROWSER) return;
  const cmd = process.platform === 'darwin' ? ['open', [url]] : process.platform === 'win32' ? ['cmd', ['/c', 'start', '', url]] : ['xdg-open', [url]];
  try { const c = spawn(cmd[0], cmd[1], { stdio: 'ignore', detached: true }); c.on('error', () => {}); c.unref(); } catch { /* pas de navigateur */ }
}

// Le token permet-il de redéployer ce Worker ? Rend le compte qui l'héberge.
// Comptes essayés : ceux que liste le token, puis ceux de `wrangler whoami` (un token limité ne liste pas forcément ses comptes).
async function checkUpdateToken(token, script, known = []) {
  const get = async (path) => {
    try {
      const r = await fetch(`${CF_API()}${path}`, { headers: { authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(NET_MS()) });
      const j = await r.json().catch(() => null);
      return r.ok && j?.success ? j.result : null;
    } catch { return undefined; }
  };
  const listed = await get('/accounts');
  if (listed === undefined) return { ok: false, reason: 'Cloudflare ne répond pas depuis cet ordinateur : vérifie ta connexion, puis réessaie.' };
  const ids = [...new Set([...(Array.isArray(listed) ? listed.map((a) => a?.id).filter((x) => typeof x === 'string') : []), ...known])].slice(0, 10);
  let refused = true;
  for (const id of ids) {
    const list = await get(`/accounts/${id}/workers/scripts`);
    if (Array.isArray(list)) refused = false;
    if (Array.isArray(list) && list.some((s) => s?.id === script)) return { ok: true, account: id };
  }
  if (refused) return { ok: false, reason: 'Cloudflare refuse ce token : vérifie qu\'il est copié en entier, avec la permission Workers Scripts, Edit.' };
  return { ok: false, reason: `Ce token ne permet pas de modifier le Worker « ${script} » : il faut la permission Workers Scripts, Edit, sur le compte qui l'héberge.` };
}

async function oneClick(args, p, name, secrets, whoOut) {
  if (secrets?.includes('CF_UPDATE')) { ok('Déjà activée : les prochaines versions s\'installent depuis l\'appli'); return; }
  const later = 'Tu pourras l\'activer dans l\'appli : Réglages, « Mise à jour en un clic ».';
  if (args.yes || !p.tty) { info(`Non activée (il faut coller un token). ${later}`); return; }
  say('  Les prochaines versions pourront s\'installer d\'un clic depuis l\'appli, sans terminal.');
  const go = await p.ask('  L\'activer ? (O/n)', 'o');
  if (isNo(go)) { info(`Non activée. ${later}`); return; }
  say('  1. Le formulaire Cloudflare s\'ouvre, déjà rempli (sinon, ouvre ce lien) :');
  say(`     ${TOKEN_URL}`);
  say('  2. Choisis ton compte dans « Account Resources » à la place de « All accounts », puis « Continue to summary » et « Create Token ».');
  say('  3. Copie le token et colle-le ici.');
  openBrowser(TOKEN_URL);
  for (let i = 0; i < 3; i++) {
    const token = (await p.askHidden('  Token (invisible à l\'écran ; Entrée vide pour passer) : ')).trim();
    if (!token) { info(`Passé. ${later}`); return; }
    if (!CF_TOKEN_RE.test(token)) { warn('Ce n\'est pas un token : une seule ligne, sans espace.'); continue; }
    const v = await checkUpdateToken(token, name, accountIdsFromWhoami(whoOut));
    if (!v.ok) { warn(v.reason); continue; }
    const put = await run('npx', ['wrangler', 'secret', 'put', 'CF_UPDATE'], { input: `${updateSecret({ token, account: v.account, script: name })}\n` });
    if (put.code !== 0) { warn(`Le token n'a pas pu être enregistré chez Cloudflare. ${later}`); return; }
    ok('Mise à jour en un clic activée');
    return;
  }
  warn(`Trois essais refusés : non activée. ${later}`);
}

async function cloudflare(args, p) {
  const checkOnly = args.check;
  prevalidate(args, false);
  step(1, CF_STEPS, 'Vérification de ton ordinateur');
  checkProject(['wrangler.toml']);
  ok(`Node.js ${process.versions.node}`);
  const npmV = await run('npm', ['--version']);
  if (npmV.code !== 0) throw new Fail('npm est introuvable.', { output: npmV.out, custom: explain(npmV.out) ? null : { title: 'npm est introuvable', why: 'Node.js est installé mais pas npm, ou il n\'est pas dans le PATH.', steps: ['Réinstalle Node.js depuis https://nodejs.org (npm est fourni avec).', 'Ferme et rouvre le terminal, puis relance npm run setup.'] } });
  ok(`npm ${npmV.out.trim().split('\n')[0]}`);

  step(2, CF_STEPS, 'Installation des dépendances');
  const hasDeps = existsSync(join(ROOT, 'node_modules', 'wrangler', 'package.json'));
  if (checkOnly) {
    if (hasDeps) ok('Déjà installées'); else warn('À installer (l\'assistant le fera : npm install)');
  } else {
    // Lancé à chaque fois : après un git pull, des dépendances ont pu changer (rapide quand rien ne change).
    info(hasDeps ? 'npm install (vérification des dépendances)…' : 'npm install (une minute environ)…');
    const r = await run('npm', ['install'], { stream: true });
    if (r.code === 0) ok(hasDeps ? 'Dépendances à jour' : 'Dépendances installées');
    else if (hasDeps) warn(`npm install n'a pas pu vérifier les dépendances (${explain(r.out)?.title ?? 'erreur'}) : l'assistant continue avec celles déjà installées.`);
    else throw new Fail('npm install a échoué.', { output: r.out });
  }
  if (hasDeps || !checkOnly) {
    let w = await run('npx', ['wrangler', '--version']);
    if (w.code !== 0 && /esbuild|workerd|install script/i.test(w.out) && !checkOnly) {
      info('Des scripts d\'installation sont bloqués : autorisation de esbuild et workerd…');
      await run('npm', ['install-scripts', 'approve', 'esbuild', 'workerd']);
      await run('npm', ['install'], { stream: true });
      w = await run('npx', ['wrangler', '--version']);
    }
    if (w.code !== 0) throw new Fail('wrangler (l\'outil de déploiement) ne démarre pas.', { output: w.out });
    ok(`wrangler ${w.out.trim().split('\n').pop()}`);
  }

  step(3, CF_STEPS, 'Connexion à Cloudflare');
  // En contrôle seul sans dépendances, npx téléchargerait un wrangler quelconque : on ne l'appelle pas.
  const canProbe = !checkOnly || hasDeps;
  let loggedIn = false;
  let who = { out: '', code: 1 };
  if (!canProbe) warn('Connexion à Cloudflare non vérifiée : il faut d\'abord installer les dépendances (npm install).');
  else who = await run('npx', ['wrangler', 'whoami']);
  loggedIn = canProbe && isLoggedIn(who.out, who.code);
  if (canProbe && !loggedIn) {
    if (checkOnly) warn('Pas connecté à Cloudflare (l\'assistant ouvrira ton navigateur)');
    else if (args.yes) throw new Fail('Pas connecté à Cloudflare.', { output: 'You are not authenticated. Please run `wrangler login`.' });
    else {
      say('  Ton navigateur va s\'ouvrir : connecte-toi à Cloudflare (compte gratuit) puis clique « Allow ».');
      say('  Pas encore de compte ? Crée-le sur https://dash.cloudflare.com/sign-up, puis reviens ici.');
      const lg = await run('npx', ['wrangler', 'login'], { inherit: true });
      who = await run('npx', ['wrangler', 'whoami']);
      if (lg.code !== 0 || !isLoggedIn(who.out, who.code)) throw new Fail('La connexion à Cloudflare n\'a pas abouti.', { output: [lg.out, who.out].join('\n').trim() || 'Not logged in, exiting...' });
      ok('Connecté à Cloudflare');
    }
  } else if (canProbe) ok('Connecté à Cloudflare');

  step(4, CF_STEPS, 'Adresse de ton eCampus');
  const toml = read('wrangler.toml');
  const current = readTomlVar(toml, 'ECAMPUS_URL') ?? 'https://ecampus.paris-saclay.fr';
  let url = null;
  for (let i = 0; i < 3 && !url; i++) {
    const raw = args.url ?? (args.yes || checkOnly ? current : await p.ask('  Adresse de ton eCampus (Moodle) ?', current));
    const n = normalizeEcampusUrl(raw);
    if (n.ok) url = n.url;
    else if (args.url || args.yes || checkOnly) throw urlFail(n.reason);
    else warn(n.reason);
  }
  if (!url) throw new Fail('Trois essais sans adresse valide.', { custom: { title: 'Adresse eCampus non définie', why: 'Trois saisies de suite ont été refusées.', steps: ['Relance npm run setup en gardant l\'adresse par défaut si tu es à l\'UVSQ / Paris-Saclay.'] } });
  const reach = await fetchStatus(url);
  if (reach.ok || reach.status) ok(`${url} répond`);
  else warn(`${url} ne répond pas depuis cet ordinateur (${reach.error}). Si c'est normal (réseau de l'université), continue : c'est Cloudflare qui l'interrogera.`);
  if (!checkOnly && url !== current) { writeToml('ECAMPUS_URL', url); ok('wrangler.toml mis à jour'); }

  step(5, CF_STEPS, 'Nom de ton appli chez Cloudflare');
  let name = readTomlVar(read('wrangler.toml'), 'name') ?? 'ecampus';
  if (args.name) {
    name = args.name;
  }
  let updating = false;
  if (checkOnly && !(canProbe && loggedIn)) {
    warn(`Disponibilité du nom « ${name} » non vérifiée : ${canProbe ? 'pas connecté à Cloudflare' : 'dépendances à installer'}.`);
    say('\nContrôle terminé : rien n\'a été modifié. Lance npm run setup pour installer.\n');
    return null;
  }
  for (let tries = 0; ; tries++) {
    const d = await run('npx', ['wrangler', 'deployments', 'list', '--name', name]);
    const st = workerState(d.out, d.code);
    if (st === 'unknown') throw new Fail('Impossible de vérifier si le nom est libre.', { output: d.out });
    if (st === 'absent') { ok(`Le nom « ${name} » est libre`); break; }
    let previous = ''; try { previous = readFileSync(join(ROOT, '.wrangler', 'app-url'), 'utf8'); } catch { /* jamais déployé d'ici */ }
    const mine = ownsName(previous, name);
    if (args.update || mine) { updating = true; ok(`« ${name} » existe déjà : mise à jour de cette installation`); break; }
    if (checkOnly) {
      warn(`Un Worker « ${name} » existe déjà sur ton compte : si c'est ton installation, lance npm run setup -- --update ; sinon choisis un autre nom avec --name.`);
      say('\nContrôle terminé : rien n\'a été modifié.\n');
      return null;
    }
    if (args.yes || tries >= 3) {
      throw new Fail(`Un Worker nommé « ${name} » existe déjà sur ton compte.`, { custom: { title: `Un Worker « ${name} » existe déjà sur ton compte`, why: 'Le déployer l\'écraserait. Si c\'est une ancienne installation de cette appli, c\'est une mise à jour ; sinon il faut un autre nom.', steps: ['Mise à jour de l\'installation existante : npm run setup -- --update', 'Autre nom : npm run setup -- --name mon-ecampus'] } });
    }
    const a = await p.ask(`  Un Worker « ${name} » existe déjà. C'est une ancienne installation d'ecampus à mettre à jour ? (o/N)`, 'n');
    if (isYes(a)) { updating = true; break; }
    name = await p.ask('  Autre nom (minuscules, chiffres, tirets) ?', 'mon-ecampus');
    if (!NAME_RE.test(name)) { warn('Nom invalide, « mon-ecampus » est utilisé.'); name = 'mon-ecampus'; }
  }
  // Le nom n'est écrit qu'une fois la boucle réglée : un arrêt (nom déjà pris) laisse wrangler.toml intact.
  if (!checkOnly && name !== readTomlVar(read('wrangler.toml'), 'name')) writeToml('name', name);

  if (checkOnly) { say('\nContrôle terminé : rien n\'a été modifié. Lance npm run setup pour installer.\n'); return null; }

  step(6, CF_STEPS, 'Déploiement chez Cloudflare');
  const logFile = join(ROOT, '.wrangler', 'last-output.log');
  rmSync(logFile, { force: true });
  const t0 = Date.now();
  const interactive = p.tty;
  info('Construction puis envoi (une à deux minutes)…');
  const dep = await run('npm', ['run', 'deploy'], interactive ? { inherit: true } : { stream: true });
  let depOut = dep.out;
  if (interactive && existsSync(logFile)) depOut = readFileSync(logFile, 'utf8');
  if (dep.code !== 0) throw new Fail('Le déploiement a échoué.', { output: depOut });
  let appUrl = null;
  const urlFile = join(ROOT, '.wrangler', 'app-url');
  if (existsSync(urlFile) && statSync(urlFile).mtimeMs >= t0 - 1000) appUrl = readFileSync(urlFile, 'utf8').trim();
  appUrl ??= depOut.match(/https:\/\/[^\s]+\.workers\.dev/)?.[0] ?? null;
  if (!appUrl) {
    if (args.yes) throw new Fail('Déployé, mais l\'adresse de l\'appli n\'a pas été relevée.', { custom: { title: 'Adresse de l\'appli introuvable', why: 'Le déploiement a réussi mais son adresse n\'est pas apparue dans la sortie.', steps: ['Ouvre https://dash.cloudflare.com, « Workers & Pages », ton Worker : l\'adresse y est.', 'Relance ensuite npm run setup -- --update pour terminer (mot de passe, vérification).'] } });
    for (let i = 0; i < 3 && !appUrl; i++) {
      appUrl = normalizeAppUrl(await p.ask('  Colle l\'adresse de l\'appli affichée ci-dessus (https://….workers.dev) :'));
      if (!appUrl) warn('Cette adresse n\'est pas valide : colle-la telle qu\'elle apparaît (par exemple https://ecampus.mon-nom.workers.dev).');
    }
    if (!appUrl) throw new Fail('Adresse de l\'appli non valide.', { custom: { title: 'Adresse de l\'appli non valide', why: 'Trois saisies de suite ont été refusées.', steps: ['Relis l\'adresse dans le tableau de bord (dash.cloudflare.com, Workers & Pages), puis relance npm run setup -- --update.'] } });
  }
  ok(`Déployé : ${appUrl}`);

  step(7, CF_STEPS, 'Mot de passe de l\'appli');
  const names = await run('npx', ['wrangler', 'secret', 'list', '--format', 'json']);
  const secrets = parseSecretNames(names.out);
  let hasPw;
  if (secrets) hasPw = secrets.includes('APP_PASSWORD');
  else if (!updating) hasPw = false; // premier déploiement : aucun secret n'existe encore
  else {
    // Liste illisible sur une installation existante : l'appli elle-même dit si un mot de passe est défini.
    const st = await fetchStatus(`${appUrl}/api/auth/state`);
    let configured = null; try { configured = JSON.parse(st.body).configured; } catch { /* injoignable */ }
    if (configured === null) warn('Impossible de savoir si un mot de passe existe déjà : il est conservé. Pour en définir un autre : npm run password.');
    hasPw = configured !== false;
  }
  let pw = null;
  if (hasPw && args.passwordFile) {
    warn('Un mot de passe existe déjà : celui du fichier va le remplacer. Les appareils déjà connectés devront se reconnecter.');
    const go = args.yes ? 'o' : await p.ask('  Le remplacer ? (o/N)', 'n');
    if (isYes(go)) pw = await choosePassword(args, p); else ok('Mot de passe existant conservé');
  } else if (hasPw) {
    const keep = args.yes ? 'o' : await p.ask('  Un mot de passe existe déjà. Le garder ? (O/n)', 'o');
    if (!isNo(keep)) ok('Mot de passe existant conservé');
    else pw = await choosePassword(args, p);
  } else pw = await choosePassword(args, p);
  if (pw) {
    const put = await run('npx', ['wrangler', 'secret', 'put', 'APP_PASSWORD'], { input: `${pw.password}\n` });
    if (put.code !== 0) throw new Fail('Le mot de passe n\'a pas pu être enregistré.', { output: put.out });
    ok('Mot de passe enregistré chez Cloudflare');
    if (pw.generated) showGenerated(pw.password);
  }

  step(8, CF_STEPS, 'Mise à jour en un clic (facultatif)');
  await oneClick(args, p, name, secrets, who.out);

  step(9, CF_STEPS, 'Vérification : l\'appli répond-elle ?');
  const h = await waitFor('santé', async () => {
    const r = await fetchStatus(`${appUrl}/api/health`);
    let good = false; try { good = r.ok && JSON.parse(r.body).ok === true; } catch { /* pas encore */ }
    return { ok: good, detail: r.error || (r.status ? `HTTP ${r.status}` : '') };
  }, { onFirstFail: () => info('Normal juste après un premier déploiement : Cloudflare prépare le certificat de l\'adresse (une à deux minutes).') });
  if (!h.ok) {
    throw new Fail('L\'appli est déployée mais ne répond pas encore.', { custom: { title: 'L\'appli ne répond pas encore', why: `Elle est bien déployée à ${appUrl}, mais l'adresse n'a pas répondu à temps (${h.detail || 'aucune réponse'}). C'est presque toujours le certificat, qui peut mettre quelques minutes.`, steps: [`Attends cinq minutes puis ouvre ${appUrl}/api/health : tu dois voir {"ok":true}.`, 'Tout est enregistré : relance npm run setup -- --update pour refaire la vérification.', 'Si ça dure plus d\'une demi-heure, vérifie que ton sous-domaine workers.dev existe (dash.cloudflare.com, Workers & Pages).'] } });
  }
  ok('L\'appli répond');
  const a = await waitFor('mot de passe', async () => {
    const r = await fetchStatus(`${appUrl}/api/auth/state`);
    let good = false; try { good = JSON.parse(r.body).configured === true; } catch { /* pas encore */ }
    return { ok: good, detail: r.error || '' };
  }, { onFirstFail: () => info('Le mot de passe est pris en compte en quelques secondes (jusqu\'à une minute).') });
  if (!a.ok) warn(`Le mot de passe n'est pas encore pris en compte. Patiente deux minutes ; si ${appUrl}/api/auth/state indique toujours "configured":false, relance npm run deploy.`);
  else ok('Mot de passe pris en compte');

  return { url: appUrl, updating };
}

// ---------- Mode Docker ----------
const DK_STEPS = 6;

async function docker(args, p) {
  prevalidate(args, true);
  step(1, DK_STEPS, 'Vérification de Docker');
  checkProject(['docker-compose.yml', '.env.example']);
  const v = await run('docker', ['--version']);
  if (v.code !== 0) throw new Fail('Docker est introuvable.', { output: v.out || 'docker: command not found' });
  ok(v.out.trim().split('\n')[0]);
  const inf = await run('docker', ['info']);
  if (inf.code !== 0) throw new Fail('Docker ne répond pas.', { output: inf.out });
  ok('Le service Docker tourne');
  const comp = await run('docker', ['compose', 'version']);
  if (comp.code !== 0) throw new Fail('Docker Compose est introuvable.', { output: comp.out || "docker: 'compose' is not a docker command." });
  ok(comp.out.trim().split('\n')[0]);
  if (args.check) {
    step(2, DK_STEPS, 'Port');
  }
  const port = composePort(read('docker-compose.yml'));
  // APP_PASSWORD factice : compose le réclame pour lire docker-compose.yml, même pour une simple liste (le .env n'est pas encore prêt).
  const ps = await run('docker', ['compose', 'ps', '-q'], { env: { APP_PASSWORD: 'liste-seulement' } });
  const running = ps.code === 0 && ps.out.trim() !== '';
  if (args.check) {
    if (running) ok('Une installation tourne déjà (mise à jour)');
    else if (await portFree(port)) ok(`Le port ${port} est libre`);
    else throw new Fail(`Le port ${port} est occupé.`, { output: `Error: listen EADDRINUSE: address already in use :::${port}` });
    say('\nContrôle terminé : rien n\'a été modifié. Lance npm run setup -- --docker pour installer.\n');
    return null;
  }

  step(2, DK_STEPS, 'Port de l\'appli');
  if (running) ok('Une installation tourne déjà : elle sera mise à jour');
  else if (!(await portFree(port))) throw new Fail(`Le port ${port} est occupé.`, { output: `Error: listen EADDRINUSE: address already in use :::${port}` });
  else ok(`Le port ${port} est libre`);

  step(3, DK_STEPS, 'Configuration (.env)');
  const envPath = join(ROOT, '.env');
  if (!existsSync(envPath)) { copyFileSync(join(ROOT, '.env.example'), envPath); ok('.env créé à partir de .env.example'); }
  else ok('.env existant conservé');
  try { chmodSync(envPath, 0o600); } catch { /* Windows : sans effet */ }
  let env = readFileSync(envPath, 'utf8');
  const cur = (k) => (env.match(new RegExp(`^${k}=(.*)$`, 'm'))?.[1] ?? '').trim().replace(/^(['"])(.*)\1$/, '$2').trim();
  const curUrl = cur('ECAMPUS_URL') || 'https://ecampus.paris-saclay.fr';
  let url = null;
  for (let i = 0; i < 3 && !url; i++) {
    const raw = args.url ?? (args.yes ? curUrl : await p.ask('  Adresse de ton eCampus (Moodle) ?', curUrl));
    const n = normalizeEcampusUrl(raw, { allowPrivate: true });
    if (n.ok) url = n.url;
    else if (args.url || args.yes) throw urlFail(n.reason);
    else warn(n.reason);
  }
  if (!url) throw new Fail('Trois essais sans adresse valide.', { custom: { title: 'Adresse eCampus non définie', why: 'Trois saisies de suite ont été refusées.', steps: ['Relance npm run setup -- --docker.'] } });
  try { env = setEnvVar(env, 'ECAMPUS_URL', url); } catch (e) { throw new Fail(e.message, { custom: { title: 'Adresse eCampus impossible à écrire dans .env', why: e.message, steps: ['Donne une adresse simple, sans espace ni symbole inhabituel.'] } }); }
  let pw = null;
  if (cur('APP_PASSWORD') && args.passwordFile) {
    warn('Un mot de passe existe déjà dans .env : celui du fichier va le remplacer. Les appareils déjà connectés devront se reconnecter.');
    const go = args.yes ? 'o' : await p.ask('  Le remplacer ? (o/N)', 'n');
    if (isYes(go)) { pw = await choosePassword(args, p, { envSafe: true }); env = setEnvVar(env, 'APP_PASSWORD', pw.password); } else ok('Mot de passe existant conservé');
  } else if (cur('APP_PASSWORD')) ok('Mot de passe de l\'appli déjà défini dans .env : conservé');
  else {
    pw = await choosePassword(args, p, { envSafe: true });
    env = setEnvVar(env, 'APP_PASSWORD', pw.password);
  }
  writeFileSync(envPath, env, { mode: 0o600 });
  try { chmodSync(envPath, 0o600); } catch { /* Windows */ }
  ok('.env enregistré (lisible par toi seul)');
  if (pw?.generated) showGenerated(pw.password);

  step(4, DK_STEPS, 'Construction et démarrage');
  info('docker compose up -d --build (quelques minutes la première fois)…');
  const up = await run('docker', ['compose', 'up', '-d', '--build'], { stream: true });
  if (up.code !== 0) throw new Fail('Le démarrage a échoué.', { output: up.out });
  ok('Conteneur démarré');

  step(5, DK_STEPS, 'Vérification : l\'appli répond-elle ?');
  // Comme Compose : la variable du terminal l'emporte sur .env, qui admet un commentaire en fin de ligne.
  const bind = composeBind(read('docker-compose.yml'), process.env.BIND_ADDR ?? cur('BIND_ADDR').replace(/\s+#.*$/, '').replace(/^(['"])(.*)\1$/, '$2'));
  const base = `http://${probeHost(bind)}:${port}`;
  const h = await waitFor('santé', async () => {
    const r = await fetchStatus(`${base}/api/health`);
    let good = false; try { good = r.ok && JSON.parse(r.body).ok === true; } catch { /* pas prêt */ }
    return { ok: good, detail: r.error || (r.status ? `HTTP ${r.status}` : '') };
  });
  if (!h.ok) {
    const logs = await run('docker', ['compose', 'logs', '--tail', '20', 'ecampus']);
    throw new Fail('Le conteneur tourne mais l\'appli ne répond pas.', { output: logs.out, custom: explain(logs.out) });
  }
  ok(`L'appli répond sur ${base}`);
  if (!isLoopback(bind)) {
    const where = ['', '0.0.0.0', '::', '[::]'].includes(bind) ? 'toutes les adresses réseau de cette machine' : `l'adresse ${bind}`;
    warn(`Le port ${port} est joignable en HTTP non chiffré depuis ${where}, et Docker passe devant le pare-feu ufw.`);
    info('Derrière un tunnel ou un reverse proxy installé sur cette machine, ferme-le : BIND_ADDR=127.0.0.1 dans .env, puis docker compose up -d.');
  }
  return { url: base, updating: running };
}

// ---------- Programme ----------
const HELP = `Assistant d'installation d'ecampus-open

  npm run setup                    installe sur Cloudflare Workers (gratuit, sans serveur)
  npm run setup -- --docker        installe sur ton serveur avec Docker
  npm run setup -- --check         vérifie seulement (ne modifie rien)

Options :
  --url <adresse>          adresse de ton eCampus (sinon demandée)
  --name <nom>             nom du Worker Cloudflare (sinon celui de wrangler.toml)
  --update                 mettre à jour une installation existante sans poser la question
  --password-file <chemin> fichier contenant le mot de passe de l'appli (sinon demandé ou généré)
  --yes, -y                ne pose aucune question (génère le mot de passe s'il n'existe pas)
  --help, -h               cette aide

Le token eCampus n'est jamais demandé ici : tu le saisis dans l'appli.
`;

export async function main(argv) {
  const args = parseArgs(argv);
  if (args.help) { say(HELP); return 0; }
  if (args.errors.length) { say(`\n${args.errors.map((e) => `✘ ${e}`).join('\n')}\n\n${HELP}`); return 2; }
  const p = makePrompter();
  process.on('SIGINT', () => { say('\n\nInterrompu. Relance npm run setup : l\'assistant reprend où il en était.\n'); process.exit(130); });
  say(paint('1', `\necampus-open : installation ${args.docker ? 'avec Docker' : 'sur Cloudflare Workers'}${args.check ? ' (contrôle seulement)' : ''}\n`));
  try {
    const res = args.docker ? await docker(args, p) : await cloudflare(args, p);
    if (!res) return 0;
    say(`\n${paint('1;32', '✔ C\'est prêt.')}\n`);
    say(`  Ton appli : ${paint('1', res.url)}\n`);
    say('  Il reste trois choses, dans l\'appli :');
    say('   1. Ouvre l\'adresse et entre le mot de passe de l\'appli.');
    say('   2. Connecte-toi à eCampus (identifiant de l\'université, ou token : le README, « Se connecter à eCampus »). Le token ne se saisit que là.');
    say('   3. Sur ton téléphone : installe l\'appli depuis le navigateur et active les notifications (Réglages).');
    if (args.docker) say('\n  Pour l\'installer sur un téléphone et recevoir les notifications, l\'appli doit être en HTTPS : le README, « Exposer ton serveur : Cloudflare Tunnel ».');
    say('\n  Mettre à jour plus tard : git pull, puis npm run setup' + (args.docker ? ' -- --docker' : '') + ' (il reconnaît l\'installation existante).');
    say('  Si git pull refuse à cause de tes réglages locaux (wrangler.toml, .env) : git stash, git pull, git stash pop.\n');
    return 0;
  } catch (e) {
    if (e instanceof Fail) { report(e); return 1; }
    say(`\n✘ Erreur inattendue : ${redact(e?.stack || e)}\n  Ouvre une demande avec ce message : ${ISSUES_URL}\n`);
    return 1;
  } finally { p.close(); }
}
