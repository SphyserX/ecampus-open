#!/usr/bin/env node
// Publier une version : `npm run release` (depuis main à jour, VERSION déjà changée, section dans CHANGELOG.md).
// Construit le front et le Worker (wrangler --dry-run, rien n'est déployé), fabrique ecampus-worker.json, le vérifie avec la
// même fonction que l'appli, puis crée la release GitHub vX.Y.Z avec les notes de CHANGELOG.md et le paquet joint.
//   --bundle <fichier>  fabrique et vérifie seulement le paquet (CI, essais)
//   --prerelease        release marquée préversion : les installations ne la voient pas (essais)
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, readdirSync, statSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { assembleBundle } from './release-lib.mjs';
import { validateBundle } from '../server/selfupdate.mjs';
import { notesFor } from '../server/changelog.mjs';
import { VERSION } from '../server/version.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const args = process.argv.slice(2);
const opt = (name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined; };
const run = (cmd, a, o = {}) => execFileSync(cmd, a, { cwd: ROOT, stdio: ['ignore', 'pipe', 'inherit'], encoding: 'utf8', env: { ...process.env, WRANGLER_HIDE_BANNER: 'true' }, ...o });
const die = (msg) => { console.error(`\nArrêt : ${msg}\n`); process.exit(1); };

function files(dir) {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? files(p) : [p];
  });
}

async function buildBundle() {
  const { unstable_readConfig } = await import('wrangler');
  const config = unstable_readConfig({ config: join(ROOT, 'wrangler.toml') });
  run('npm', ['run', 'build']);
  const out = mkdtempSync(join(tmpdir(), 'ecampus-release-'));
  try {
    run('npx', ['wrangler', 'deploy', '--dry-run', '--outdir', out]);
    const moduleText = readFileSync(join(out, 'index.js'), 'utf8');
    const dist = join(ROOT, config.assets?.directory ?? 'web/dist');
    const assets = files(dist).map((p) => ({ path: `/${relative(dist, p).split(sep).join('/')}`, bytes: readFileSync(p) }));
    const bundle = assembleBundle({ version: VERSION, config, moduleText, assets });
    validateBundle(bundle, VERSION);
    return bundle;
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
}

const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));
if (pkg.version !== VERSION) die(`package.json (${pkg.version}) et server/version.mjs (${VERSION}) diffèrent.`);
const notes = notesFor(readFileSync(join(ROOT, 'CHANGELOG.md'), 'utf8'), VERSION);
if (!notes) die(`CHANGELOG.md n'a pas de section « ## ${VERSION} ».`);

const only = opt('--bundle');
if (only) {
  const b = await buildBundle();
  writeFileSync(only, JSON.stringify(b));
  console.log(`Paquet ${VERSION} écrit : ${only} (${b.assets.length} fichiers, ${Math.round(statSync(only).size / 1024)} Kio)`);
  process.exit(0);
}

if (run('git', ['rev-parse', '--abbrev-ref', 'HEAD']).trim() !== 'main') die('il faut être sur main.');
if (run('git', ['status', '--porcelain', '--untracked-files=all']).trim()) die('des fichiers sont modifiés ou non suivis : commite ou range-les.');
if (run('git', ['ls-files', '--others', '--ignored', '--exclude-standard', 'web/public', 'core', 'ui', 'server', 'worker']).trim()) die('des fichiers ignorés par git dans web/public, core, ui, server ou worker partiraient dans le paquet : retire-les.');
run('git', ['fetch', '-q', 'origin', 'main']);
const head = run('git', ['rev-parse', 'HEAD']).trim();
if (head !== run('git', ['rev-parse', 'origin/main']).trim()) die('main n\'est pas identique à origin/main : pousse ou tire d\'abord.');
try { run('gh', ['release', 'view', `v${VERSION}`], { stdio: 'ignore' }); die(`la release v${VERSION} existe déjà.`); } catch (e) { if (e.status === undefined) throw e; }

const b = await buildBundle();
const dir = mkdtempSync(join(tmpdir(), 'ecampus-release-'));
const file = join(dir, 'ecampus-worker.json');
const notesFile = join(dir, 'notes.md');
writeFileSync(file, JSON.stringify(b));
writeFileSync(notesFile, `${notes}\n\nMise à jour : sur Cloudflare, bouton « Mettre à jour » du bandeau (token à donner une fois dans les Réglages) ou \`git pull\`, \`npm install\`, \`npm run deploy\` ; sur Docker, \`git pull\` puis \`docker compose up -d --build\`.\n`);
const prerelease = args.includes('--prerelease');
run('gh', ['release', 'create', `v${VERSION}`, file, '--target', head, '--title', `v${VERSION}`, '--notes-file', notesFile, ...(prerelease ? ['--prerelease'] : ['--latest'])], { stdio: 'inherit' });
rmSync(dir, { recursive: true, force: true });
console.log(`\nRelease v${VERSION} publiée${prerelease ? ' (préversion)' : ''}, paquet joint (${b.assets.length} fichiers).`);
