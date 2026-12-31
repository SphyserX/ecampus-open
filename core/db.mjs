// Accès à la base, commun au web et au mobile. Le cœur ne voit que cette interface asynchrone :
//   await db.get(sql, ...params) | all | run (rend { changes }) | exec
//   await db.tx(function* (t) { const x = yield t.get(sql, id); yield t.run(sql, x.n + 1); return x; })
// Une transaction est un générateur : il décrit ses requêtes (t.get, t.run…) et l'adaptateur les exécute. Il ne peut rien
// attendre d'autre que la base (ni réseau, ni minuterie), et :
//   - sur une base synchrone (Node, Durable Object), elle s'exécute d'un bloc dans transactionSync : rien ne s'intercale ;
//   - sur une base asynchrone (SQLite d'Android, derrière le pont natif), toutes les opérations passent par une file.
import { rt } from './runtime.mjs';
import { SCHEMA } from './schema.mjs';
import { statementsOf, hasLineComment } from './sqlsplit.mjs';

const KINDS = ['get', 'all', 'run', 'exec', 'tx'];
const op = (kind) => (sql, ...params) => ({ kind, sql, params });
// Requêtes d'une transaction, et celles d'un script (suite d'opérations qui peut ouvrir des transactions).
const T = { get: op('get'), all: op('all'), run: op('run'), exec: op('exec') };
const S = { ...T, tx: (fn) => ({ kind: 'tx', fn }) };

function start(fn, api) {
  const gen = fn(api);
  if (typeof gen?.next !== 'function' || typeof gen?.throw !== 'function') throw new TypeError('une transaction doit être un générateur : tx(function* (t) { yield t.run(…) })');
  return gen;
}
function check(o, inTx) {
  if (!o || !KINDS.includes(o.kind)) throw new TypeError('une transaction ne peut attendre que ses propres requêtes (yield t.get, t.all, t.run ou t.exec)');
  if (inTx && o.kind === 'tx') throw new TypeError('transaction imbriquée');
}

// Déroule un générateur d'un bloc. `sql` : base synchrone { prepare(q).get/all/run, exec, tx(fn) }.
function runSync(sql, gen, inTx) {
  let r = gen.next();
  while (!r.done) {
    let value;
    try {
      const o = r.value;
      check(o, inTx);
      if (o.kind === 'tx') value = txSync(sql, o.fn);
      else value = o.kind === 'exec' ? void sql.exec(o.sql) : sql.prepare(o.sql)[o.kind](...o.params);
    } catch (e) { r = gen.throw(e); continue; }
    r = gen.next(value);
  }
  return r.value;
}
const txSync = (sql, fn) => sql.tx(() => runSync(sql, start(fn, T), true));

// Interface asynchrone au-dessus d'une base synchrone. Chaque opération s'exécute pendant l'appel : l'ordre des écritures est
// celui des appels, y compris avec le code du serveur qui emploie la base directement (rt.sql).
export function createSyncDb(sql) {
  return {
    get: async (q, ...p) => sql.prepare(q).get(...p),
    all: async (q, ...p) => sql.prepare(q).all(...p),
    run: async (q, ...p) => sql.prepare(q).run(...p),
    exec: async (q) => { sql.exec(q); },
    tx: async (fn) => txSync(sql, fn),
    script: async (fn) => runSync(sql, start(fn, S), false),
  };
}
export const scriptSync = (sql, fn) => runSync(sql, start(fn, S), false);

// Interface asynchrone au-dessus d'un pilote asynchrone { exec(sql), run(sql, params), all(sql, params), begin, commit, rollback }.
export function createDb(driver) {
  let chain = Promise.resolve();
  const queued = (fn) => {
    const p = chain.then(fn);
    chain = p.catch(() => {});
    return p;
  };
  const direct = {
    exec: async (q) => { await driver.exec(q); },
    run: (q, p) => driver.run(q, p),
    all: (q, p) => driver.all(q, p),
    get: async (q, p) => (await driver.all(q, p))[0],
  };
  async function drive(gen, inTx) {
    let r = gen.next();
    while (!r.done) {
      let value;
      try {
        const o = r.value;
        check(o, inTx);
        value = await (o.kind === 'tx' ? transaction(o.fn) : direct[o.kind](o.sql, o.params));
      } catch (e) { r = gen.throw(e); continue; }
      r = gen.next(value);
    }
    return r.value;
  }
  async function transaction(fn) {
    const gen = start(fn, T);
    await driver.begin();
    try {
      const out = await drive(gen, true);
      await driver.commit();
      return out;
    } catch (e) {
      await driver.rollback().catch(() => {});
      throw e;
    }
  }
  return {
    exec: (q) => queued(() => direct.exec(q)),
    run: (q, ...p) => queued(() => direct.run(q, p)),
    all: (q, ...p) => queued(() => direct.all(q, p)),
    get: (q, ...p) => queued(() => direct.get(q, p)),
    tx: (fn) => queued(() => transaction(fn)),
    script: (fn) => queued(() => drive(start(fn, S), false)),
    close: () => queued(() => driver.close?.()),
  };
}

// ---- Schéma ----
export function parseVersion(raw) {
  const v = Number(raw);
  if (!/^\d+$/.test(String(raw)) || !Number.isSafeInteger(v) || v < 1) throw new Error(`schema_version illisible dans la base : « ${raw} »`);
  return v;
}

// Traces d'une base du web (session, token, notifications…) ou du mobile, pour les bases d'avant la clé schema_family.
const WEB_KEYS = ['ecampus_token', 'session_key', 'secret_key', 'vapid', 'push_seal', 'scodoc_pass', 'selfupdate_token'];

// Met la base à jour. Web et mobile partagent SCHEMA (version 1) mais numérotent leurs migrations à part : la version 4 du
// mobile supprime des tables dont le web se sert. `family` (« web » ou « mobile ») est donc inscrite dans la base, et une base
// de l'autre famille est refusée avant toute écriture.
export const schemaScript = ({ family, migrations }) => function* (s) {
  migrations.forEach((m, i) => {
    if (m.version !== i + 2) throw new Error(`liste de migrations incohérente : version ${m.version} à la place de ${i + 2}`);
    // Le Durable Object découpe et nettoie le texte (sqlsplit.mjs) : une instruction que ce découpage change y serait cassée (déclencheur multi-lignes, ligne « -- »).
    if (m.up.some((q) => statementsOf(q).length !== 1 || hasLineComment(q))) throw new Error(`migration ${m.version} : une instruction contient « ; » suivi d'un retour à la ligne, ou une ligne commençant par « -- » : le Worker la découperait`);
  });
  const target = 1 + migrations.length;
  yield s.exec(SCHEMA[0]); // la table meta d'abord : la version se lit avant de toucher au reste
  const current = parseVersion((yield s.get("SELECT value FROM meta WHERE key = 'schema_version'"))?.value ?? '1');
  let found = (yield s.get("SELECT value FROM meta WHERE key = 'schema_family'"))?.value ?? null;
  if (!found && (yield s.get("SELECT 1 x FROM sqlite_master WHERE type = 'table' AND name = 'offline_files'"))) found = 'mobile';
  if (!found && (yield s.get(`SELECT 1 x FROM meta WHERE key IN (${WEB_KEYS.map(() => '?').join(',')})`, ...WEB_KEYS))) found = 'web';
  // La version d'abord : une base plus récente reste une base plus récente, quelle que soit sa famille.
  if (current > target) {
    throw new Error(`la base est en version ${current}, plus récente que ce code (${target}) : il faut mettre à jour l'appli, pas revenir en arrière`);
  }
  if (found && found !== family) throw new Error(`cette base est celle de l'autre version de l'appli (${found}, attendu ${family}) : rien n'a été modifié`);
  // Le reste de SCHEMA ne sert qu'à une base neuve ou d'avant les migrations : une fois une migration passée, il ne se rejoue plus.
  if (current === 1) for (const q of SCHEMA.slice(1)) yield s.exec(q);
  yield s.run("INSERT INTO meta(key, value) VALUES ('schema_version', '1') ON CONFLICT(key) DO NOTHING");
  yield s.run("INSERT INTO meta(key, value) VALUES ('schema_family', ?) ON CONFLICT(key) DO NOTHING", family);
  for (const m of migrations.filter((x) => x.version > current)) {
    try {
      yield s.tx(function* (t) {
        for (const q of m.up) yield t.exec(q);
        yield t.run("INSERT INTO meta(key, value) VALUES ('schema_version', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", String(m.version));
      });
    } catch (e) {
      throw new Error(`migration ${m.version} en échec, base laissée en version ${m.version - 1} : ${e.message}`, { cause: e });
    }
  }
};
export const ensureSchema = (db, options) => db.script(schemaScript(options));

// ---- Table meta (clé, valeur) ----
// Réserve une alerte dans le journal (rien n'est écrit si la clé y est déjà).
export const CLAIM = 'INSERT OR IGNORE INTO notif_log(key, sent_at) VALUES(?,?)';
export const SET_META = 'INSERT INTO meta(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value';
export const getMeta = async (k) => (await rt.db.get('SELECT value FROM meta WHERE key = ?', k))?.value ?? null;
export const setMeta = async (k, v) => { await rt.db.run(SET_META, k, String(v)); };
