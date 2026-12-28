import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createDb, createSyncDb } from '../core/db.mjs';
import { openDb } from '../node/db.mjs';
import { runScenarios } from './db-scenarios.mjs';

// Pilote asynchrone au-dessus de node:sqlite : chaque opération attend un délai variable, comme un pont natif chargé.
function slowDriver() {
  const raw = openDb(':memory:');
  const wait = () => new Promise((r) => (Math.random() < 0.5 ? setImmediate(r) : setTimeout(r, Math.random() * 2)));
  const op = (fn) => async (...a) => { await wait(); const r = fn(...a); await wait(); return r; };
  return {
    exec: op((q) => raw.exec(q)), run: op((q, p) => raw.prepare(q).run(...p)), all: op((q, p) => raw.prepare(q).all(...p)),
    begin: op(() => raw.exec('BEGIN')), commit: op(() => raw.exec('COMMIT')), rollback: op(() => raw.exec('ROLLBACK')),
  };
}

for (const [name, open] of [['node:sqlite', () => createSyncDb(openDb(':memory:'))], ['pilote asynchrone lent', () => createDb(slowDriver())]]) {
  for (const r of await runScenarios(open())) test(`${name} : ${r.name}`, () => assert.ok(r.ok, r.error));
}

test('base synchrone : l’opération a eu lieu dès l’appel, avant toute attente', () => {
  const sql = openDb(':memory:');
  const db = createSyncDb(sql);
  db.exec('CREATE TABLE t (v INTEGER)');
  db.run('INSERT INTO t VALUES(1)');
  db.tx(function* (t) { yield t.run('INSERT INTO t VALUES(2)'); });
  assert.equal(sql.prepare('SELECT COUNT(*) n FROM t').get().n, 2);
});
