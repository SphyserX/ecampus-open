// Serveur Node : SQLite sur disque, synchro et rappels par minuteries.
import { serve } from '@hono/node-server';
import { serveStatic } from '@hono/node-server/serve-static';
import { readFileSync, existsSync, mkdirSync, readdirSync, chmodSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { initRuntime } from '../server/runtime.mjs';
import { ensureSchema } from '../server/db.mjs';
import { createApp } from '../server/app.mjs';
import { stepSync } from '../core/sync.mjs';
import { tick } from '../server/planner.mjs';
import { openDb } from './db.mjs';
import { fetchWithCa } from './tls.mjs';
import { lookup } from 'node:dns/promises';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

// .env facultatif ; les variables d'environnement l'emportent.
function loadDotEnv() {
  const out = {};
  const p = join(ROOT, '.env');
  if (!existsSync(p)) return out;
  for (const line of readFileSync(p, 'utf8').split('\n')) {
    const m = line.match(/^([A-Z0-9_]+)=(.*)$/);
    if (m) out[m[1]] = m[2].trim();
  }
  return out;
}
const env = { ...loadDotEnv(), ...process.env };

const dataDir = env.DATA_DIR || join(ROOT, 'data');
// La base porte le token et les clés : lisible par le seul compte qui lance le serveur, fichiers déjà présents compris.
process.umask(0o077);
mkdirSync(dataDir, { recursive: true });
for (const f of ['ecampus.db', 'ecampus.db-wal', 'ecampus.db-shm']) try { chmodSync(join(dataDir, f), 0o600); } catch { /* absent, ou Windows */ }
const sql = openDb(join(dataDir, 'ecampus.db'));
ensureSchema(sql);

// Certificats intermédiaires fournis dans certs/ : utilisés pour l'emploi du temps et ScoDoc seulement.
const certDir = join(ROOT, 'certs');
const pems = existsSync(certDir) ? readdirSync(certDir).filter((f) => f.endsWith('.pem')).map((f) => readFileSync(join(certDir, f), 'utf8')) : [];

initRuntime({
  env, sql,
  kick: () => { stepSync().catch((e) => console.warn(`synchro : ${e.message}`)); },
  fetchExtra: pems.length ? fetchWithCa(pems) : null,
  resolveHost: async (host) => (await lookup(host, { all: true })).map((a) => a.address),
  requireAuth: false,
  // Adresse de la connexion TCP (derrière un reverse proxy : celle du proxy, donc un seul verrou pour les appareils inconnus).
  clientIp: (c) => c.env?.incoming?.socket?.remoteAddress || null,
});

// Sans mot de passe, le serveur ne démarre que sur cette machine : ailleurs, n'importe qui sur le réseau lirait les devoirs.
const port = Number(env.PORT || 3000);
const host = env.HOST || '127.0.0.1';
if (!env.APP_PASSWORD && !['127.0.0.1', 'localhost', '::1'].includes(host) && env.ALLOW_NO_PASSWORD !== '1') {
  console.error(`Arrêt : APP_PASSWORD n’est pas défini et le serveur écouterait hors de cette machine (HOST=${host}).\nDéfinis APP_PASSWORD dans l’environnement ou dans .env. Sur un réseau entièrement privé, ALLOW_NO_PASSWORD=1 autorise à s’en passer (déconseillé).`);
  process.exit(1);
}

const app = createApp();
const dist = join(ROOT, 'web', 'dist');
if (existsSync(dist)) {
  const root = relative(process.cwd(), dist) || '.';
  app.use('/*', serveStatic({ root }));
  app.get('*', serveStatic({ root, path: 'index.html' }));
}

serve({ fetch: app.fetch, port, hostname: host });
console.log(`ecampus sur http://${host}:${port}`);

const minutes = Math.max(15, Number(env.SYNC_MINUTES) || 45);
const run = () => tick({ minutes }).catch((e) => console.warn(`planificateur : ${e.message}`));
run();
setInterval(run, 5 * 60 * 1000).unref();
