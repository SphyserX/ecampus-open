import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const run = (env) => {
  const dir = mkdtempSync(join(tmpdir(), 'ecampus-guard-'));
  try {
    return spawnSync('node', ['node/index.mjs'], { cwd: ROOT, env: { PATH: process.env.PATH, DATA_DIR: dir, PORT: '0', ...env }, encoding: 'utf8', timeout: 4000 });
  } finally { rmSync(dir, { recursive: true, force: true }); }
};

test('serveur ouvert au réseau sans mot de passe : arrêt avec explication', () => {
  const r = run({ HOST: '0.0.0.0' });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /APP_PASSWORD/);
});

test('avec un mot de passe, ou en local seulement : le serveur démarre', () => {
  // Le serveur reste actif : le délai d'attente le coupe (status null), il n'a donc pas quitté de lui-même.
  assert.equal(run({ HOST: '0.0.0.0', APP_PASSWORD: 'x' }).status, null);
  assert.equal(run({ HOST: '127.0.0.1' }).status, null);
});
