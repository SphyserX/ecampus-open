// Lance wrangler, retient l'adresse de l'appli au déploiement
// et l'affiche une fois le mot de passe de l'appli défini.
import { spawn } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';

const args = process.argv.slice(2);
const URL_FILE = '.wrangler/app-url';

const child = spawn(process.platform === 'win32' ? 'npx.cmd' : 'npx', ['wrangler', ...args], {
  shell: process.platform === 'win32',
  stdio: ['inherit', 'pipe', 'pipe'],
  env: { ...process.env, WRANGLER_HIDE_BANNER: 'true' },
});

let seen = '';
child.stdout.on('data', (d) => {
  const t = d.toString();
  seen += t;
  process.stdout.write(t);
});
child.stderr.pipe(process.stderr);

child.on('close', (code) => {
  const isDeploy = args[0] === 'deploy';
  const isPassword = args[0] === 'secret' && args[1] === 'put' && args[2] === 'APP_PASSWORD';
  if (code === 0 && isDeploy) {
    const m = seen.match(/https:\/\/[^\s]+\.workers\.dev/);
    if (m) {
      mkdirSync('.wrangler', { recursive: true });
      writeFileSync(URL_FILE, m[0] + '\n');
    }
  }
  if (code === 0 && isPassword) {
    let url = '';
    try { url = readFileSync(URL_FILE, 'utf8').trim(); } catch {}
    console.log(url ? `\nMot de passe défini. Adresse de l'appli : ${url}` : "\nMot de passe défini. Adresse de l'appli : lance `npm run deploy` (elle s'affiche), ou tableau de bord Cloudflare, Workers & Pages.");
  }
  process.exit(code ?? 1);
});
