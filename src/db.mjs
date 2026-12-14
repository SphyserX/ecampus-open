import { rt } from './runtime.mjs';
import { SCHEMA, MIGRATIONS } from './schema.mjs';

// Version du schéma que ce code attend : 1 (SCHEMA) plus une par migration.
export const SCHEMA_VERSION = 1 + MIGRATIONS.length;

// Une base créée avant les migrations n'a pas de version enregistrée : c'est la version 1.
export function schemaVersion(db) {
  const raw = db.prepare("SELECT value FROM meta WHERE key = 'schema_version'").get()?.value ?? '1';
  const v = Number(raw);
  if (!/^\d+$/.test(String(raw)) || !Number.isSafeInteger(v) || v < 1) throw new Error(`schema_version illisible dans la base : « ${raw} »`);
  return v;
}

export function ensureSchema(db, migrations = MIGRATIONS) {
  migrations.forEach((m, i) => {
    if (m.version !== i + 2) throw new Error(`liste de migrations incohérente : version ${m.version} à la place de ${i + 2}`);
  });
  const target = 1 + migrations.length;
  for (const q of SCHEMA) db.exec(q);
  const current = schemaVersion(db);
  if (current > target) {
    throw new Error(`la base est en version ${current}, plus récente que ce code (${target}) : il faut mettre à jour l'appli, pas revenir en arrière`);
  }
  db.prepare("INSERT INTO meta(key, value) VALUES ('schema_version', '1') ON CONFLICT(key) DO NOTHING").run();
  for (const m of migrations.filter((x) => x.version > current)) {
    try {
      db.tx(() => {
        for (const q of m.up) db.exec(q);
        db.prepare("INSERT INTO meta(key, value) VALUES ('schema_version', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(String(m.version));
      });
    } catch (e) {
      throw new Error(`migration ${m.version} en échec, base laissée en version ${m.version - 1} : ${e.message}`, { cause: e });
    }
  }
}

export const getMeta = (k) => rt.db.prepare('SELECT value FROM meta WHERE key = ?').get(k)?.value ?? null;
export const setMeta = (k, v) => rt.db.prepare('INSERT INTO meta(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(k, String(v));
