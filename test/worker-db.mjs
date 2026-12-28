// Garanties de l'interface de base dans un vrai Durable Object : workerd local (wrangler dev). Lancé par npm run test:worker.
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const URL_ = 'http://127.0.0.1:8794';
const tmp = mkdtempSync(join(tmpdir(), 'ecampus-db-'));
const wr = spawn('npx', ['wrangler', 'dev', '--config', 'test/db-worker/wrangler.toml', '--port', '8794', '--persist-to', join(tmp, 'state')], { cwd: ROOT, detached: true });
let logs = '';
wr.stdout.on('data', (d) => { logs += d; }); wr.stderr.on('data', (d) => { logs += d; });
const json = async (path) => (await fetch(`${URL_}${path}`)).json();
let failed = 0;
try {
  for (const t = Date.now(); ;) {
    try { await json('/'); break; } catch { if (Date.now() - t > 90000) throw new Error(`wrangler dev ne répond pas\n${logs.slice(-1500)}`); }
    await new Promise((r) => setTimeout(r, 300));
  }
  for (const r of await json('/scenarios')) { if (!r.ok) failed++; console.log(`${r.ok ? 'ok  ' : 'FAIL'} base (Durable Object) : ${r.name}${r.ok ? '' : `\n     ${r.error}`}`); }
  const before = (await json('/')).n;
  await Promise.all([...Array.from({ length: 20 }, () => json('/plus')), json('/rate'), json('/rate')]);
  assert.equal((await json('/')).n, before + 100);
  console.log('ok   base (Durable Object) : vingt requêtes HTTP simultanées, cinq transactions chacune, aucun compte perdu');
} catch (e) { failed++; console.log(`FAIL ${e.message}`); } finally {
  try { process.kill(-wr.pid, 'SIGTERM'); } catch { /* déjà arrêté */ }
  rmSync(tmp, { recursive: true, force: true });
}
process.exit(failed ? 1 : 0);
