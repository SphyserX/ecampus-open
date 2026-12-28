// Ce que l'interface de base du cœur (core/db.mjs) garantit, joué à l'identique sur node:sqlite, sur un pilote asynchrone lent
// (comme le pont natif d'Android) et dans un vrai Durable Object (test/db-worker). Chaque scénario lève une erreur s'il échoue.
const eq = (a, b, what) => { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${what} : ${JSON.stringify(a)} au lieu de ${JSON.stringify(b)}`); };
const fails = async (p, re, what) => { try { await p; } catch (e) { if (!re.test(e.message)) throw new Error(`${what} : mauvaise erreur « ${e.message} »`); return; } throw new Error(`${what} : aurait dû échouer`); };
const count = async (db) => (await db.get('SELECT COUNT(*) n FROM essai')).n;

export const scenarios = {
  async 'transactions simultanées : aucun compte perdu'(db) {
    await db.run("INSERT INTO essai(k, v) VALUES('n', 0)");
    await Promise.all(Array.from({ length: 60 }, () => db.tx(function* (t) {
      const { v } = yield t.get("SELECT v FROM essai WHERE k = 'n'");
      yield t.run("UPDATE essai SET v = ? WHERE k = 'n'", v + 1);
    })));
    eq((await db.get("SELECT v FROM essai WHERE k = 'n'")).v, 60, 'compteur');
  },
  async 'une requête lancée pendant une transaction ne s’y mêle pas'(db) {
    const tx = db.tx(function* (t) {
      yield t.run("INSERT INTO essai(k, v) VALUES('a', 1)");
      yield t.run("INSERT INTO essai(k, v) VALUES('b', 2)");
      throw new Error('annulée');
    });
    const other = db.run("INSERT INTO essai(k, v) VALUES('dehors', 3)");
    await fails(tx, /annulée/, 'transaction');
    await other;
    eq((await db.all('SELECT k FROM essai')).map((r) => r.k), ['dehors'], 'lignes gardées');
  },
  async 'ordre des écritures : celui des appels'(db) {
    const jobs = [];
    for (let i = 0; i < 20; i++) jobs.push(i % 3 ? db.run('INSERT INTO essai(k, v) VALUES(?, ?)', `k${i}`, i) : db.tx(function* (t) { yield t.run('INSERT INTO essai(k, v) VALUES(?, ?)', `k${i}`, i); }));
    await Promise.all(jobs);
    eq((await db.all('SELECT v FROM essai ORDER BY rowid')).map((r) => r.v), Array.from({ length: 20 }, (_, i) => i), 'ordre');
  },
  async 'attendre autre chose que la base annule la transaction'(db) {
    await fails(db.tx(function* (t) { yield t.run("INSERT INTO essai(k, v) VALUES('x', 1)"); yield fetch('http://127.0.0.1:9/').catch(() => {}); }), /ne peut attendre que/, 'réseau');
    await fails(db.tx(async (t) => { await t.run("INSERT INTO essai(k, v) VALUES('y', 1)"); }), /générateur/, 'fonction async');
    await fails(db.tx(function* (t) { yield t.run("INSERT INTO essai(k, v) VALUES('z', 1)"); yield { kind: 'tx', fn: function* () {} }; }), /imbriquée/, 'imbrication');
    eq(await count(db), 0, 'rien d’écrit');
  },
  async 'erreur SQL : rattrapable dans la transaction, sinon tout est annulé'(db) {
    const r = await db.tx(function* (t) {
      yield t.run("INSERT INTO essai(k, v) VALUES('u', 1)");
      try { yield t.run("INSERT INTO essai(k, v) VALUES('u', 2)"); } catch { yield t.run("UPDATE essai SET v = 9 WHERE k = 'u'"); }
      return (yield t.all('SELECT v FROM essai')).map((x) => x.v);
    });
    eq(r, [9], 'valeur rendue');
    await fails(db.tx(function* (t) { yield t.exec('DELETE FROM essai'); yield t.run('INSERT INTO inconnue VALUES(1)'); }), /inconnue|no such table/, 'table absente');
    eq(await count(db), 1, 'suppression annulée');
    await db.run("INSERT INTO essai(k, v) VALUES('apres', 1)");
    eq(await count(db), 2, 'la base sert encore après un échec');
  },
  async 'changes : nul quand INSERT OR IGNORE n’écrit rien'(db) {
    const add = () => db.run("INSERT OR IGNORE INTO essai(k, v) VALUES('unique', 1)");
    const r = await Promise.all([add(), add(), add()]);
    eq(r.filter((x) => x.changes > 0).length, 1, 'une seule réservation');
  },
  async 'script : suite d’opérations et transactions, rien ne s’intercale'(db) {
    const script = db.script(function* (s) {
      yield s.run("INSERT INTO essai(k, v) VALUES('s1', 1)");
      yield s.tx(function* (t) { yield t.run("INSERT INTO essai(k, v) VALUES('s2', 2)"); });
      try { yield s.tx(function* (t) { yield t.run("INSERT INTO essai(k, v) VALUES('s3', 3)"); throw new Error('non'); }); } catch { /* annulée seule */ }
    });
    const after = db.run("INSERT INTO essai(k, v) VALUES('fin', 4)");
    await Promise.all([script, after]);
    eq((await db.all('SELECT k FROM essai ORDER BY rowid')).map((r) => r.k), ['s1', 's2', 'fin'], 'lignes');
  },
};

export async function runScenarios(db) {
  const out = [];
  for (const [name, fn] of Object.entries(scenarios)) {
    await db.exec('DROP TABLE IF EXISTS essai');
    await db.exec('CREATE TABLE essai (k TEXT PRIMARY KEY, v INTEGER)');
    try { await fn(db); out.push({ name, ok: true }); } catch (e) { out.push({ name, ok: false, error: e.message }); }
  }
  return out;
}
