// Lance wrangler, retient l'adresse de l'appli au déploiement
// et l'affiche une fois le mot de passe de l'appli défini.
import { spawn } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { shellLine } from './setup-lib.mjs';

const args = process.argv.slice(2);
const URL_FILE = '.wrangler/app-url';
const isDeploy = args[0] === 'deploy';
const isPassword = args[0] === 'secret' && args[1] === 'put' && args[2] === 'APP_PASSWORD';

// Lance une commande npx (wrangler par défaut). `piped` : sortie capturée (pour lire l'adresse) ; sinon terminal direct.
function run(piped, cmdArgs = ['--no-install', 'wrangler', ...args]) {
  return new Promise((resolve) => {
    const win = process.platform === 'win32';
    let child;
    try {
      child = (win ? (c, a, o) => spawn(shellLine(c, a), o) : spawn)('npx', cmdArgs, {
        shell: win,
        stdio: piped ? ['inherit', 'pipe', 'pipe'] : 'inherit',
        env: { ...process.env, WRANGLER_HIDE_BANNER: 'true' },
      });
    } catch (e) { console.error(e.message); return resolve({ code: 1, seen: e.message }); }
    let seen = '';
    if (piped) {
      child.stdout.on('data', (d) => { seen += d; process.stdout.write(d); });
      child.stderr.on('data', (d) => { seen += d; process.stderr.write(d); });
    }
    child.on('close', (code) => resolve({ code: code ?? 1, seen }));
  });
}

function saveUrl(seen) {
  const m = seen.match(/https:\/\/[^\s]+\.workers\.dev/);
  if (m) {
    mkdirSync('.wrangler', { recursive: true });
    writeFileSync(URL_FILE, m[0] + '\n');
  }
}

function saveLog(text) {
  // L'assistant d'installation relit cette sortie pour expliquer l'échec.
  mkdirSync('.wrangler', { recursive: true });
  writeFileSync('.wrangler/last-output.log', text);
}

if (isDeploy) {
  // Le build passe aussi par ici : son échec (disque plein, droits…) laisse un journal que l'assistant sait expliquer.
  const b = await run(true, ['--no-install', 'vite', 'build']); // --no-install : jamais de téléchargement d'un vite quelconque si les dépendances manquent
  if (b.code !== 0) { saveLog(b.seen); process.exit(b.code); }
}

let { code, seen } = await run(true);

if (code !== 0 && isDeploy && /register a workers\.dev subdomain/i.test(seen)) {
  if (process.stdin.isTTY && process.stdout.isTTY) {
    // Sans terminal, wrangler refuse de demander le nom ; avec, il le demande et crée le sous-domaine.
    console.log("\nTon compte Cloudflare n'a pas encore de sous-domaine workers.dev. Wrangler va te proposer d'en créer un\n(il apparaîtra dans l'adresse de l'appli : évite d'y mettre ton nom).\n");
    ({ code } = await run(false));
    // Le déploiement est fait ; on le rejoue (sans effet) pour relever l'adresse.
    if (code === 0) ({ code, seen } = await run(true));
    else seen = 'La nouvelle tentative interactive du déploiement a échoué (le détail s\'est affiché ci-dessus).';
  } else {
    const link = seen.match(/https:\/\/dash\.cloudflare\.com\/[^\s"')]+/)?.[0] ?? 'https://dash.cloudflare.com (Workers & Pages)';
    console.error(`\nTon compte Cloudflare n'a pas encore de sous-domaine workers.dev, il faut en choisir un :\n  1. Ouvre ${link}\n  2. Choisis un nom (il apparaîtra dans l'adresse de l'appli : évite d'y mettre ton nom).\n  3. Relance \`npm run deploy\`.`);
  }
}

if (code !== 0 && isDeploy) saveLog(seen);
if (code === 0 && isDeploy) saveUrl(seen);
if (code === 0 && isPassword) {
  let url = '';
  try { url = readFileSync(URL_FILE, 'utf8').trim(); } catch {}
  console.log(url ? `\nMot de passe défini. Adresse de l'appli : ${url}` : "\nMot de passe défini. Adresse de l'appli : lance `npm run deploy` (elle s'affiche), ou tableau de bord Cloudflare, Workers & Pages.");
}
process.exit(code);
