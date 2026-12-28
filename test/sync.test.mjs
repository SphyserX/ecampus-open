import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { freshRuntime } from './helpers.mjs';
import { startMock } from './mock-server.mjs';
import { MOCK_TOKEN } from '../scripts/mock-moodle.mjs';

const mock = await startMock({ courses: 15, assignmentsPerCourse: 3 });
after(() => mock.close());
const rt = freshRuntime({ ECAMPUS_URL: mock.url, ECAMPUS_TOKEN: MOCK_TOKEN });
const sync = { ...await import('../core/sync.mjs'), ...await import('../server/planner.mjs') };
const { getMeta } = await import('../server/db.mjs');
const count = (t) => rt.sql.prepare(`SELECT COUNT(*) n FROM ${t}`).get().n;

test('synchro en tranches : jamais plus de 40 appels par tranche, résultat complet', async () => {
  assert.equal(await sync.startSync('test'), true);
  assert.equal(await sync.startSync('doublon'), false, 'une seule synchro à la fois');
  let slices = 0, worst = 0;
  for (;;) {
    const before = mock.state.calls;
    const r = await sync.stepSync({ budget: 40 });
    worst = Math.max(worst, mock.state.calls - before);
    slices++;
    if (r.done) break;
    assert.ok(await sync.isSyncing(), 'état conservé entre deux tranches');
    assert.ok(slices < 40, 'la synchro doit finir');
  }
  assert.ok(slices > 1, `découpée en plusieurs tranches (${slices})`);
  assert.ok(worst <= 40, `tranche la plus lourde : ${worst} appels`);
  assert.equal(count('courses'), 15);
  assert.equal(count('assignments'), 45);
  assert.equal(rt.sql.prepare('SELECT COUNT(*) n FROM assignments WHERE mine = 1').get().n, 30, 'les devoirs du groupe A2 ne sont pas à moi');
  assert.equal(count('submissions'), 30);
  assert.equal(count('course_contents'), 15);
  assert.equal(count('announcements'), 2);
  assert.equal(count('calendar_events'), 1);
  assert.ok(Number(getMeta('sync_finished')) > 0);
  assert.equal(getMeta('sync_error'), '');
  assert.equal(await sync.isSyncing(), false);
});

test('syncAll d’une traite rend les compteurs', async () => {
  const r = await sync.syncAll({ reason: 'direct' });
  assert.equal(r.courses, 15);
  assert.equal(r.errors, 0);
});

test('le renommage et les notes survivent à une synchro', async () => {
  rt.sql.prepare('INSERT INTO course_alias(course_id, alias) VALUES(101, ?)').run('Mon nom');
  rt.sql.prepare('INSERT INTO notes(assign_id, body, updated_at) VALUES(1010, ?, 1)').run('ma note');
  await sync.syncAll();
  assert.equal(rt.sql.prepare('SELECT alias FROM course_alias WHERE course_id = 101').get().alias, 'Mon nom');
  assert.equal(rt.sql.prepare('SELECT body FROM notes WHERE assign_id = 1010').get().body, 'ma note');
});

test('token refusé : synchro arrêtée proprement, erreur enregistrée', async () => {
  const { setMeta } = await import('../server/db.mjs');
  setMeta('ecampus_token', 'ffffffffffffffffffffffffffffffff');
  await sync.syncAll();
  assert.match(getMeta('sync_error'), /invalidtoken/);
  assert.equal(await sync.isSyncing(), false);
  setMeta('ecampus_token', '');
  assert.equal(await sync.startSync('sans token'), true, 'le token de l’environnement reprend la main');
});
