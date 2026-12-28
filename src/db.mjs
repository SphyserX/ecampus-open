import { rt } from './runtime.mjs';
import { SCHEMA, MIGRATIONS } from './schema.mjs';
import { statementsOf, hasLineComment } from '../core/sqlsplit.mjs';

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
  migrations.forEach((m) => {
    // Le Durable Object découpe et nettoie le texte (sqlsplit.mjs) : une instruction que ce découpage change y serait cassée (déclencheur multi-lignes, ligne « -- »).
    if (m.up.some((q) => statementsOf(q).length !== 1 || hasLineComment(q))) throw new Error(`migration ${m.version} : une instruction contient « ; » suivi d'un retour à la ligne, ou une ligne commençant par « -- » : le Worker la découperait`);
  });
  const target = 1 + migrations.length;
  db.exec(SCHEMA[0]); // la table meta d'abord : la version se lit avant de toucher au reste
  const current = schemaVersion(db);
  if (current > target) {
    throw new Error(`la base est en version ${current}, plus récente que ce code (${target}) : il faut mettre à jour l'appli, pas revenir en arrière`);
  }
  // Le reste de SCHEMA ne sert qu'à une base neuve ou d'avant les migrations : une fois une migration passée, il ne se rejoue plus.
  if (current === 1) for (const q of SCHEMA.slice(1)) db.exec(q);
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
