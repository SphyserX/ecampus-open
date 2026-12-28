// Contexte de test : base en mémoire, configuration fictive, fetch simulé.
import { initRuntime, rt } from '../server/runtime.mjs';
import { ensureSchema } from '../server/db.mjs';
import { openDb } from '../node/db.mjs';

export function freshRuntime(env = {}) {
  const sql = openDb(':memory:');
  ensureSchema(sql);
  initRuntime({ env: { ECAMPUS_URL: 'https://moodle.test', PAUSE_MS: '0', UPDATE_CHECK: 'off', BROADCAST_CHECK: 'off', ...env }, sql, kick: () => {}, fetchExtra: null, requireAuth: false, calls: 0 });
  return rt;
}
