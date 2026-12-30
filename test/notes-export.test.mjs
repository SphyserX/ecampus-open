// Export et import des notes perso et des noms de matières (core/notes.mjs), par les routes du web.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { freshRuntime } from './helpers.mjs';

const rt = freshRuntime();
const { sql: db } = rt;
const { createApp } = await import('../server/app.mjs');
const app = createApp();

const send = (body) => app.request('http://localhost/api/notes/import', { method: 'POST', headers: { 'content-type': 'application/json' }, body });
const importing = async (data) => (await send(JSON.stringify(data))).json();
const exporting = async () => (await app.request('http://localhost/api/notes/export')).json();
const file = (notes, aliases) => ({ format: 'ecampus-notes', version: 2, notes, ...(aliases ? { aliases } : {}) });
const note = (assign_id, body, updated_at = 1000) => ({ assign_id, body, updated_at });
const notes = () => db.prepare('SELECT assign_id, body, updated_at FROM notes ORDER BY assign_id').all().map((r) => ({ ...r }));
const aliases = () => db.prepare('SELECT course_id, alias FROM course_alias ORDER BY course_id').all().map((r) => ({ ...r }));

beforeEach(() => {
  db.exec('DELETE FROM notes'); db.exec('DELETE FROM course_alias'); db.exec('DELETE FROM assignments'); db.exec('DELETE FROM courses');
});

test('export puis import dans une base vide : notes et noms de matières retrouvés', async () => {
  db.prepare("INSERT INTO courses(id,fullname) VALUES(1,'2026_Réseaux_(RT1R03)')").run();
  db.prepare("INSERT INTO assignments(id,course_id,name,first_seen,synced_at) VALUES(10,1,'TP câblage',0,0)").run();
  db.prepare("INSERT INTO notes VALUES(10,'penser au schéma',500)").run();
  db.prepare("INSERT INTO notes VALUES(11,'',600)").run();
  db.prepare("INSERT INTO course_alias VALUES(1,'Mon réseau')").run();
  const out = await exporting();
  assert.equal(out.format, 'ecampus-notes');
  assert.deepEqual(out.notes, [{ assign_id: 10, devoir: 'TP câblage', cours: '2026_Réseaux_(RT1R03)', body: 'penser au schéma', updated_at: 500 }]);
  assert.deepEqual(out.aliases, [{ course_id: 1, cours: '2026_Réseaux_(RT1R03)', alias: 'Mon réseau' }]);
  db.exec('DELETE FROM notes'); db.exec('DELETE FROM course_alias'); db.exec('DELETE FROM assignments'); db.exec('DELETE FROM courses');
  assert.deepEqual(await importing(out), { added: 1, replaced: 0, kept: 0, aliases: 1, tasks: 0 });
  assert.deepEqual(notes(), [{ assign_id: 10, body: 'penser au schéma', updated_at: 500 }]);
  assert.deepEqual(aliases(), [{ course_id: 1, alias: 'Mon réseau' }]);
});

test('ajoutées, remplacées, gardées ; un nom de matière déjà choisi ici reste', async () => {
  db.prepare("INSERT INTO notes VALUES(1,'ici, récente',2000)").run();
  db.prepare("INSERT INTO notes VALUES(2,'ici, ancienne',10)").run();
  db.prepare("INSERT INTO course_alias VALUES(5,'Choisi ici')").run();
  const r = await importing(file([note(1, 'fichier'), note(2, 'fichier'), note(3, 'fichier')], [{ course_id: 5, alias: 'Du fichier' }, { course_id: 6, alias: '  Nouveau   nom  ' }]));
  assert.deepEqual(r, { added: 1, replaced: 1, kept: 1, aliases: 1, tasks: 0 });
  assert.deepEqual(notes().map((n) => n.body), ['ici, récente', 'fichier', 'fichier']);
  assert.deepEqual(aliases(), [{ course_id: 5, alias: 'Choisi ici' }, { course_id: 6, alias: 'Nouveau nom' }]);
});

test('ancien fichier (version 1, sans noms de matières)', async () => {
  const r = await importing({ format: 'ecampus-notes', version: 1, exported_at: '2026-12-01T00:00:00.000Z', notes: [{ assign_id: 7, devoir: 'D', cours: null, body: 'ok', updated_at: 5 }] });
  assert.deepEqual(r, { added: 1, replaced: 0, kept: 0, aliases: 0, tasks: 0 });
});

test('fichier hostile : les entrées invalides sont ignorées, rien ne casse', async () => {
  const now = Math.floor(Date.now() / 1000);
  const r = await importing(file([
    null, 4, 'texte', [], {},
    note(0, 'numéro nul'), note(-3, 'négatif'), note('12', 'numéro en texte'), note(1.5, 'à virgule'), note(1e300, 'immense'),
    note(1, { toString: 1 }), note(2, ['a']), note(3, ''), { assign_id: 4, body: 'sans date' }, note(5, 'futur', 1e308), note(6, 'x'.repeat(30000), 'hier'),
  ], [null, { course_id: 'a', alias: 'x' }, { course_id: 1, alias: { toString: 1 } }, { course_id: 2, alias: '   ' }, { course_id: 3, alias: 'y'.repeat(500) }]));
  assert.deepEqual(r, { added: 3, replaced: 0, kept: 0, aliases: 1, tasks: 0 });
  const got = notes();
  assert.deepEqual(got.map((n) => n.assign_id), [4, 5, 6]);
  assert.equal(got[0].updated_at, 0);
  assert.ok(got[1].updated_at <= now + 86400 + 5, 'une date dans le futur est ramenée à maintenant');
  assert.equal(got[2].body.length, 20000);
  assert.equal(aliases()[0].alias.length, 60);
});

test('fichier refusé : pas du JSON, autre format, trop d’entrées, trop gros', async () => {
  for (const body of ['pas du json', 'null', '[]', '{"format":"autre","notes":[]}', '{"format":"ecampus-notes"}', '{"format":"ecampus-notes","notes":{}}', JSON.stringify(file(Array.from({ length: 5001 }, (_, i) => note(i + 1, 'x'))))]) {
    const r = await send(body);
    assert.equal(r.status, 400, body.slice(0, 60));
    assert.doesNotMatch((await r.json()).error, /TypeError|undefined|SQLITE/i);
  }
  assert.equal((await send(JSON.stringify(file([note(1, 'x'.repeat(6 * 1024 * 1024))])))).status, 413);
  assert.deepEqual(notes(), []);
});

test('plus de 256 Ko acceptés à l’import seulement', async () => {
  const big = file(Array.from({ length: 30 }, (_, i) => note(i + 1, 'x'.repeat(19000))));
  assert.equal((await importing(big)).added, 30);
});
