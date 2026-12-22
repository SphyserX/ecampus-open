// Contexte de test : base en mémoire, configuration fictive, fetch simulé.
import { initRuntime, rt } from '../src/runtime.mjs';
import { ensureSchema } from '../src/db.mjs';
import { openDb } from '../node/db.mjs';

export function freshRuntime(env = {}) {
  const db = openDb(':memory:');
  ensureSchema(db);
  initRuntime({ env: { ECAMPUS_URL: 'https://moodle.test', PAUSE_MS: '0', UPDATE_CHECK: 'off', BROADCAST_CHECK: 'off', ...env }, db, kick: () => {}, fetchExtra: null, requireAuth: false, calls: 0 });
  return rt;
}
