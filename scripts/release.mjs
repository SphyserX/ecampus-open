#!/usr/bin/env node
// Publier une version : `npm run release` (VERSION déjà changée, section dans CHANGELOG.md), depuis main à jour pour une stable
// « X.Y.Z », depuis dev à jour pour une version de développement « X.Y.Z-dev.N ».
// Construit le front et le Worker (wrangler --dry-run, rien n'est déployé), fabrique ecampus-worker.json, le vérifie avec la
// même fonction que l'appli, puis crée la release GitHub vX.Y.Z avec les notes de CHANGELOG.md et le paquet joint.
// Une version dev est une préversion ; la release fixe « web-dev » (version.json) l'annonce ensuite au canal dev.
//   --bundle <fichier>  fabrique et vérifie seulement le paquet (CI, essais)
//   --prerelease        release marquée préversion : les installations ne la voient pas (essais)
//   --essai             construit et vérifie tout, montre ce qui serait publié et ce qui l'empêcherait, n'écrit rien sur GitHub
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, readdirSync, statSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { assembleBundle, releasePlan } from './release-lib.mjs';
import { validateBundle } from '../server/selfupdate.mjs';
import { notesFor } from '../server/changelog.mjs';
import { VERSION } from '../server/version.mjs';
import { parseVersion } from '../core/version.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const args = process.argv.slice(2);
const opt = (name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined; };
const unknown = args.filter((a, i) => !['--bundle', '--prerelease', '--essai'].includes(a) && args[i - 1] !== '--bundle');
if (unknown.length) { console.error(`Option inconnue : ${unknown.join(' ')}`); process.exit(1); }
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

const essai = args.includes('--essai');
const refuse = (msg) => { if (!essai) die(msg); console.log(`Empêcherait la publication : ${msg}`); };
const base = parseVersion(VERSION)?.dev ? 'dev' : 'main';
const branch = run('git', ['rev-parse', '--abbrev-ref', 'HEAD']).trim();
const trial = args.includes('--prerelease');
let plan;
try { plan = releasePlan({ target: 'web', version: VERSION, branch, trial }); } catch (e) {
  refuse(e.message);
  plan = releasePlan({ target: 'web', version: VERSION, branch: base, trial });
}
if (run('git', ['status', '--porcelain', '--untracked-files=all']).trim()) refuse('des fichiers sont modifiés ou non suivis : commite ou range-les.');
if (run('git', ['ls-files', '--others', '--ignored', '--exclude-standard', 'web/public', 'core', 'ui', 'server', 'worker']).trim()) refuse('des fichiers ignorés par git dans web/public, core, ui, server ou worker partiraient dans le paquet : retire-les.');
const head = run('git', ['rev-parse', 'HEAD']).trim();
let remote = null;
try { run('git', ['fetch', '-q', 'origin', base]); remote = run('git', ['rev-parse', 'FETCH_HEAD']).trim(); } catch { refuse(`la branche ${base} n'existe pas sur origin.`); }
if (remote && head !== remote) refuse(`${base} n'est pas identique à origin/${base} : pousse ou tire d'abord.`);
const exists = (tag) => { try { run('gh', ['release', 'view', tag], { stdio: 'ignore' }); return true; } catch (e) { if (e.status === undefined || e.status === null) throw e; return false; } };
if (exists(plan.tag)) refuse(`la release ${plan.tag} existe déjà.`);

const publish = (a) => (essai ? console.log(`Serait lancé : gh ${a.map((x) => (/\s/.test(x) ? JSON.stringify(x) : x)).join(' ')}`) : run('gh', a, { stdio: 'inherit' }));
const b = await buildBundle();
const dir = mkdtempSync(join(tmpdir(), 'ecampus-release-'));
const file = join(dir, 'ecampus-worker.json');
const notesFile = join(dir, 'notes.md');
const how = plan.channel === 'dev'
  ? `Version de développement : proposée aux installations qui ont choisi le canal « Dev » dans les Réglages. Sur Docker, \`git fetch --tags\`, \`git checkout ${plan.tag}\` puis \`docker compose up -d --build\`.`
  : 'Mise à jour : sur Cloudflare, bouton « Mettre à jour » du bandeau (token à donner une fois dans les Réglages) ou `git pull`, `npm install`, `npm run deploy` ; sur Docker, `git pull` puis `docker compose up -d --build`.';
writeFileSync(file, JSON.stringify(b));
writeFileSync(notesFile, `${notes}\n\n${how}\n`);
publish(['release', 'create', plan.tag, file, '--target', head, '--title', plan.tag, '--notes-file', notesFile, plan.prerelease ? '--prerelease' : '--latest']);
// En dernier : une installation du canal dev ne lit ce numéro qu'une fois le paquet en ligne.
if (plan.pointer) {
  const versionFile = join(dir, 'version.json');
  writeFileSync(versionFile, `${JSON.stringify({ version: VERSION })}\n`);
  if (!exists(plan.pointer)) publish(['release', 'create', plan.pointer, '--target', head, '--prerelease', '--title', 'Canal dev (web)', '--notes', 'Fichier lu par les installations du canal « Dev » pour connaître la dernière version de développement. Rien à télécharger ici.']);
  publish(['release', 'upload', plan.pointer, versionFile, '--clobber']);
}
rmSync(dir, { recursive: true, force: true });
console.log(essai ? `\nEssai terminé : rien n'a été publié (${b.assets.length} fichiers dans le paquet).` : `\nRelease ${plan.tag} publiée${plan.prerelease ? ' (préversion)' : ''}, paquet joint (${b.assets.length} fichiers).`);
