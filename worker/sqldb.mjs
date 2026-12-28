// Adapte le SQLite synchrone d'un Durable Object (storage.sql) à l'interface du cœur : prepare().get/all/run, exec, tx.
import { statementsOf } from '../core/sqlsplit.mjs';
export function wrapStorage(storage) {
  const sql = storage.sql;
  const rows = (q, a) => sql.exec(q, ...a).toArray();
  return {
    prepare: (q) => ({
      get: (...a) => rows(q, a)[0],
      all: (...a) => rows(q, a),
      run: (...a) => { const c = sql.exec(q, ...a); c.toArray(); return { changes: c.rowsWritten }; },
    }),
    // Une instruction par appel ; les commentaires de ligne sont retirés.
    exec: (q) => { for (const stmt of statementsOf(q)) sql.exec(stmt); },
    tx: (fn) => storage.transactionSync(fn),
  };
}
