// Base SQLite asynchrone. Un pilote fournit exec(sql), run(sql, params), all(sql, params), begin(), commit(), rollback().
// Toutes les opérations passent par une file : une transaction ne voit jamais une requête venue d'ailleurs s'intercaler.
// Dans une transaction, on utilise l'objet passé au rappel (t.get, t.run...), jamais db : db attendrait la fin de la transaction.
import { rt } from './runtime.mjs';
import { SCHEMA, MIGRATIONS } from './schema.mjs';

export function createDb(driver) {
  let chain = Promise.resolve();
  const queued = (fn) => {
    const p = chain.then(fn);
    chain = p.catch(() => {});
    return p;
  };
  const direct = {
    exec: (sql) => driver.exec(sql),
    run: (sql, ...params) => driver.run(sql, params),
    all: (sql, ...params) => driver.all(sql, params),
    get: async (sql, ...params) => (await driver.all(sql, params))[0],
  };
  return {
    exec: (sql) => queued(() => direct.exec(sql)),
    run: (sql, ...params) => queued(() => direct.run(sql, ...params)),
    all: (sql, ...params) => queued(() => direct.all(sql, ...params)),
    get: (sql, ...params) => queued(() => direct.get(sql, ...params)),
    tx: (fn) => queued(async () => {
      await driver.begin();
      try {
        const out = await fn(direct);
        await driver.commit();
        return out;
      } catch (e) {
        await driver.rollback().catch(() => {});
        throw e;
      }
    }),
    close: () => queued(() => driver.close?.()),
  };
}

export async function schemaVersion(db) {
  const raw = (await db.get("SELECT value FROM meta WHERE key = 'schema_version'"))?.value ?? '1';
  const v = Number(raw);
  if (!/^\d+$/.test(String(raw)) || !Number.isSafeInteger(v) || v < 1) throw new Error(`schema_version illisible dans la base : « ${raw} »`);
  return v;
}

export async function ensureSchema(db, migrations = MIGRATIONS) {
  migrations.forEach((m, i) => {
    if (m.version !== i + 2) throw new Error(`liste de migrations incohérente : version ${m.version} à la place de ${i + 2}`);
  });
  const target = 1 + migrations.length;
  await db.exec(SCHEMA[0]); // la table meta d'abord : la version se lit avant de toucher au reste
  const current = await schemaVersion(db);
  if (current > target) {
    throw new Error(`la base est en version ${current}, plus récente que ce code (${target}) : il faut mettre à jour l'appli, pas revenir en arrière`);
  }
  if (current === 1) for (const q of SCHEMA.slice(1)) await db.exec(q);
  await db.run("INSERT INTO meta(key, value) VALUES ('schema_version', '1') ON CONFLICT(key) DO NOTHING");
  for (const m of migrations.filter((x) => x.version > current)) {
    try {
      await db.tx(async (t) => {
        for (const q of m.up) await t.exec(q);
        await t.run("INSERT INTO meta(key, value) VALUES ('schema_version', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", String(m.version));
      });
    } catch (e) {
      throw new Error(`migration ${m.version} en échec, base laissée en version ${m.version - 1} : ${e.message}`, { cause: e });
    }
  }
}

export const getMeta = async (k) => (await rt.db.get('SELECT value FROM meta WHERE key = ?', k))?.value ?? null;
export const setMeta = (k, v) => rt.db.run('INSERT INTO meta(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value', k, String(v));
