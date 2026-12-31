import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb } from '../node/db.mjs';
import { SCHEMA, MIGRATIONS } from '../server/schema.mjs';
import { ensureSchema, schemaVersion, SCHEMA_VERSION } from '../server/db.mjs';
import { createSyncDb } from '../core/db.mjs';
import { ensureSchema as ensureMobile } from '../mobile/local/schema.mjs';

const cols = (db, table) => db.prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name);
const version = (db) => db.prepare("SELECT value FROM meta WHERE key = 'schema_version'").get()?.value;

// Une base telle que les installations d'avant les migrations l'ont : le schéma d'origine, aucune version enregistrée.
function legacyDb(path = ':memory:') {
  const db = openDb(path);
  for (const q of SCHEMA) db.exec(q);
  db.prepare('INSERT INTO notes(assign_id, body, updated_at) VALUES (?,?,?)').run(7, 'ma note perso', 1000);
  db.prepare("INSERT INTO meta(key, value) VALUES ('ecampus_token', 'secret-token')").run();
  db.prepare('INSERT INTO course_alias(course_id, alias) VALUES (?,?)').run(3, 'Réseaux');
  return db;
}

const ADD_COLUMN = { version: 2, up: ['ALTER TABLE notes ADD COLUMN pinned INTEGER NOT NULL DEFAULT 0'] };
const ADD_TABLE = { version: 3, up: ['CREATE TABLE tags (id INTEGER PRIMARY KEY, label TEXT NOT NULL)', "INSERT INTO tags(label) VALUES ('a')", "INSERT INTO tags(label) VALUES ('b')"] };

test('la liste livrée est cohérente : versions 2, 3, 4… sans trou, et SCHEMA_VERSION en découle', () => {
  MIGRATIONS.forEach((m, i) => {
    assert.equal(m.version, i + 2, `migration n°${i} : version attendue ${i + 2}`);
    assert.ok(Array.isArray(m.up) && m.up.length > 0 && m.up.every((q) => typeof q === 'string'));
  });
  assert.equal(SCHEMA_VERSION, 1 + MIGRATIONS.length);
});

test('base neuve : toutes les tables, version enregistrée', () => {
  const db = openDb(':memory:');
  ensureSchema(db);
  assert.equal(schemaVersion(db), SCHEMA_VERSION);
  assert.equal(version(db), String(SCHEMA_VERSION));
  assert.ok(cols(db, 'assignments').includes('duedate'));
});

test('base existante sans version : lue comme la version 1, données conservées', () => {
  const db = legacyDb();
  assert.equal(schemaVersion(db), 1);
  ensureSchema(db, []);
  assert.equal(version(db), '1');
  assert.equal(db.prepare('SELECT body FROM notes WHERE assign_id = 7').get().body, 'ma note perso');
  assert.equal(db.prepare("SELECT value FROM meta WHERE key = 'ecampus_token'").get().value, 'secret-token');
});

test('migration : appliquée une fois, dans l\'ordre, données conservées', () => {
  const db = legacyDb();
  ensureSchema(db, [ADD_COLUMN, ADD_TABLE]);
  assert.equal(version(db), '3');
  assert.ok(cols(db, 'notes').includes('pinned'));
  assert.equal(db.prepare('SELECT COUNT(*) n FROM tags').get().n, 2);
  const note = db.prepare('SELECT body, pinned FROM notes WHERE assign_id = 7').get();
  assert.deepEqual({ ...note }, { body: 'ma note perso', pinned: 0 });
  assert.equal(db.prepare('SELECT alias FROM course_alias WHERE course_id = 3').get().alias, 'Réseaux');
});

test('migration : rejouer ensureSchema ne refait rien (pas de colonne en double, pas de ligne en double)', () => {
  const db = legacyDb();
  ensureSchema(db, [ADD_COLUMN, ADD_TABLE]);
  ensureSchema(db, [ADD_COLUMN, ADD_TABLE]);
  ensureSchema(db, [ADD_COLUMN, ADD_TABLE]);
  assert.equal(version(db), '3');
  assert.equal(db.prepare('SELECT COUNT(*) n FROM tags').get().n, 2);
});

test('seules les migrations en attente sont jouées', () => {
  const db = legacyDb();
  ensureSchema(db, [ADD_COLUMN]);
  assert.equal(version(db), '2');
  ensureSchema(db, [ADD_COLUMN, ADD_TABLE]);
  assert.equal(version(db), '3');
  assert.equal(db.prepare('SELECT COUNT(*) n FROM tags').get().n, 2);
});

test('migration en échec : tout est annulé, la version reste, les données sont intactes, l\'erreur nomme la migration', () => {
  const db = legacyDb();
  ensureSchema(db, [ADD_COLUMN]);
  const broken = { version: 3, up: ['CREATE TABLE tags (id INTEGER PRIMARY KEY)', 'ALTER TABLE table_inconnue ADD COLUMN x TEXT'] };
  assert.throws(() => ensureSchema(db, [ADD_COLUMN, broken]), /migration 3/);
  assert.equal(version(db), '2', 'la version ne bouge pas');
  assert.equal(db.prepare("SELECT name FROM sqlite_master WHERE name = 'tags'").get(), undefined, 'la première instruction de la migration est annulée aussi');
  assert.equal(db.prepare('SELECT body FROM notes WHERE assign_id = 7').get().body, 'ma note perso');
  // Une fois corrigée, la migration repart de là où elle s'était arrêtée.
  ensureSchema(db, [ADD_COLUMN, ADD_TABLE]);
  assert.equal(version(db), '3');
});

test('base plus récente que le code : refus explicite, rien n\'est modifié', () => {
  const db = legacyDb();
  ensureSchema(db, [ADD_COLUMN, ADD_TABLE]);
  assert.throws(() => ensureSchema(db, [ADD_COLUMN]), /plus récente|mettre à jour l'appli/i);
  assert.equal(version(db), '3', 'la base d\'une version plus récente n\'est pas rétrogradée');
  assert.equal(db.prepare('SELECT COUNT(*) n FROM tags').get().n, 2);
});

test('base plus récente : le refus vient avant de rejouer SCHEMA (une table retirée par une migration n\'est pas recréée)', () => {
  const db = legacyDb();
  ensureSchema(db, [ADD_COLUMN, { version: 3, up: ['DROP TABLE announcements'] }]);
  assert.equal(db.prepare("SELECT name FROM sqlite_master WHERE name = 'announcements'").get(), undefined);
  assert.throws(() => ensureSchema(db, [ADD_COLUMN]), /plus récente que ce code/);
  assert.equal(db.prepare("SELECT name FROM sqlite_master WHERE name = 'announcements'").get(), undefined, 'rien n\'a été recréé avant le refus');
});

test('instruction qui contient « ; » puis un retour à la ligne : refusée (le Worker la découperait)', () => {
  const db = legacyDb();
  const trigger = { version: 2, up: ['CREATE TRIGGER t AFTER INSERT ON notes BEGIN\n UPDATE notes SET body = body;\n END'] };
  assert.throws(() => ensureSchema(db, [trigger]), /retour à la ligne/);
  assert.equal(version(db), undefined);
  // Un point-virgule final, ou au milieu d'une ligne, reste permis.
  ensureSchema(db, [{ version: 2, up: ['ALTER TABLE notes ADD COLUMN a INTEGER;', "INSERT INTO meta(key, value) VALUES ('x', 'a;b')"] }]);
  assert.equal(version(db), '2');
});

test('liste de migrations incohérente (trou, doublon, ordre) : refusée avant de toucher la base', () => {
  const db = legacyDb();
  assert.throws(() => ensureSchema(db, [ADD_TABLE]), /version/i);
  assert.throws(() => ensureSchema(db, [ADD_COLUMN, ADD_COLUMN]), /version/i);
  assert.equal(version(db), undefined, 'aucune version écrite');
  assert.ok(!cols(db, 'notes').includes('pinned'));
});

test('base sur disque : la version et les données survivent à la fermeture et à la réouverture', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ecampus-mig-'));
  try {
    const path = join(dir, 'ecampus.db');
    const a = legacyDb(path);
    ensureSchema(a, []);
    a.prepare('PRAGMA wal_checkpoint(TRUNCATE)').all();
    // Redémarrage « après mise à jour » : le code connaît maintenant une migration de plus.
    const b = openDb(path);
    ensureSchema(b, [ADD_COLUMN]);
    assert.equal(version(b), '2');
    const c = openDb(path);
    assert.equal(schemaVersion(c), 2);
    assert.deepEqual({ ...c.prepare('SELECT body, pinned FROM notes WHERE assign_id = 7').get() }, { body: 'ma note perso', pinned: 0 });
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('schema_version illisible (texte, vide, zéro, négatif, décimal) : refusé, aucune migration jouée', () => {
  for (const bad of ['abc', '', '0', '-1', '1.5', 'NaN', '2 ']) {
    const db = legacyDb();
    db.prepare("INSERT INTO meta(key, value) VALUES ('schema_version', ?)").run(bad);
    assert.throws(() => ensureSchema(db, [ADD_COLUMN]), /schema_version illisible/, JSON.stringify(bad));
    assert.ok(!cols(db, 'notes').includes('pinned'), `aucune migration pour ${JSON.stringify(bad)}`);
  }
});

test('une fois une migration passée, SCHEMA ne se rejoue plus aux démarrages suivants (table retirée, colonne renommée)', () => {
  const db = legacyDb();
  const list = [{ version: 2, up: ['DROP TABLE announcements', 'DROP INDEX events_time', 'ALTER TABLE calendar_events RENAME COLUMN timestart TO starts_at'] }];
  ensureSchema(db, list);
  for (let i = 0; i < 3; i++) ensureSchema(db, list); // redémarrages
  const names = db.prepare("SELECT name FROM sqlite_master").all().map((r) => r.name);
  assert.ok(!names.includes('announcements'), 'table retirée non recréée');
  assert.ok(!names.includes('events_time'), 'index retiré non recréé');
  assert.ok(cols(db, 'calendar_events').includes('starts_at'));
});

test('le refus suit la vraie découpe du Worker : ligne « -- », « ; » + retour à la ligne dans une chaîne, plusieurs instructions', () => {
  for (const bad of ["ALTER TABLE notes ADD COLUMN a INTEGER\n-- commentaire\n", "INSERT INTO meta(key, value) VALUES ('x', 'a;\nb')", 'ALTER TABLE notes ADD COLUMN b INTEGER;\nALTER TABLE notes ADD COLUMN c INTEGER']) {
    const db = legacyDb();
    assert.throws(() => ensureSchema(db, [{ version: 2, up: [bad] }]), /Worker/, JSON.stringify(bad));
    assert.equal(version(db), undefined);
  }
});

test('retour du professeur : la colonne arrive sur une base existante (web et mobile), les dépôts sont gardés', async () => {
  const web = legacyDb();
  web.prepare("INSERT INTO courses(id, fullname) VALUES (1, 'C')").run();
  web.prepare("INSERT INTO assignments(id, course_id, name, first_seen, synced_at) VALUES (1, 1, 'D', 0, 0)").run();
  web.prepare("INSERT INTO submissions(assign_id, status, synced_at) VALUES (1, 'submitted', 0)").run();
  ensureSchema(web);
  assert.deepEqual({ ...web.prepare('SELECT status, feedback_json FROM submissions').get() }, { status: 'submitted', feedback_json: null });
  const mobile = openDb(':memory:');
  await ensureMobile(createSyncDb(mobile));
  assert.ok(cols(mobile, 'submissions').includes('feedback_json'));
});

// ---- Migrations livrées ----
test('échéances, « fait » et tests : colonnes et tables ajoutées aux bases des deux familles, devoirs et notes gardés', async () => {
  const mobile = await import('../mobile/local/schema.mjs');
  const { createSyncDb } = await import('../core/db.mjs');
  const seed = (db) => {
    db.exec("INSERT INTO courses(id, fullname) VALUES (3, 'Réseaux')");
    db.exec("INSERT INTO assignments(id, course_id, name, duedate, first_seen, synced_at) VALUES (7, 3, 'TP', 1800000000, 1, 1)");
    return db;
  };
  const web = seed(legacyDb());
  ensureSchema(web);
  const old = openDb(':memory:');
  for (const q of mobile.SCHEMA) old.exec(q);
  old.exec("INSERT INTO notes(assign_id, body, updated_at) VALUES (7, 'ma note perso', 1000)");
  await mobile.ensureSchema(createSyncDb(seed(old)));
  for (const db of [web, old]) {
    const a = db.prepare('SELECT name, duedate, extension, gone_at, due_known FROM assignments WHERE id = 7').get();
    assert.deepEqual({ ...a }, { name: 'TP', duedate: 1800000000, extension: null, gone_at: null, due_known: null }, 'rien n’est déclaré lu avant la première synchro');
    assert.equal(db.prepare('SELECT body FROM notes WHERE assign_id = 7').get().body, 'ma note perso');
    db.exec("INSERT INTO done_marks(kind, ref, done_at) VALUES ('assign', 7, 1), ('quiz', 7, 1)");
    assert.throws(() => db.exec("INSERT INTO done_marks(kind, ref, done_at) VALUES ('quiz', 7, 2)"), /UNIQUE/);
    assert.equal(db.prepare('SELECT COUNT(*) n FROM quizzes').get().n, 0);
  }
});

test('tâches personnelles : table ajoutée aux bases des deux familles, numéros jamais repris', async () => {
  const mobile = await import('../mobile/local/schema.mjs');
  const { createSyncDb } = await import('../core/db.mjs');
  const web = legacyDb();
  ensureSchema(web);
  const old = openDb(':memory:');
  for (const q of mobile.SCHEMA) old.exec(q);
  await mobile.ensureSchema(createSyncDb(old), mobile.MIGRATIONS.filter((m) => m.version < 7));
  await mobile.ensureSchema(createSyncDb(old));
  for (const db of [web, old]) {
    const insert = (uid) => db.prepare('INSERT INTO personal_tasks(uid, title, updated_at) VALUES (?, ?, 1)').run(uid, 'x').lastInsertRowid;
    const first = Number(insert('a'));
    db.exec('DELETE FROM personal_tasks');
    assert.equal(Number(insert('b')), first + 1);
    assert.throws(() => insert('b'), /UNIQUE/);
  }
});
