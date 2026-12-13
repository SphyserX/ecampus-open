import { DatabaseSync } from 'node:sqlite';

// Base SQLite sur disque (ou ':memory:' pour les tests), avec l'interface attendue par le cœur : prepare, exec, tx.
export function openDb(path) {
  const raw = new DatabaseSync(path);
  raw.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');
  return {
    prepare: (q) => raw.prepare(q),
    exec: (q) => raw.exec(q),
    tx(fn) {
      raw.exec('BEGIN');
      try { const r = fn(); raw.exec('COMMIT'); return r; } catch (e) { raw.exec('ROLLBACK'); throw e; }
    },
  };
}
