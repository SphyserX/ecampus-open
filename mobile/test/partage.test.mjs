// Partage depuis une autre appli : devoirs proposés pour recevoir les fichiers, et écrans ouverts depuis le widget.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { initRuntime, rt } from '../local/runtime.mjs';
import { createDb } from '../../core/db.mjs';
import { ensureSchema } from '../local/schema.mjs';
import { nodeDriver, nodeNet } from '../platform/node.mjs';
import { createApi } from '../local/routes.mjs';
import { deepLink } from '../app/src/lib/deeplink.js';

const D = 86400, now = Math.floor(Date.now() / 1000);
let api;
beforeEach(async () => {
  const db = createDb(nodeDriver());
  await ensureSchema(db);
  initRuntime({ env: { ECAMPUS_URL: 'http://ecampus.test' }, db, net: nodeNet({ fetchImpl: async () => new Response('', { status: 500 }) }) });
  api = createApi();
  await rt.db.run("INSERT INTO courses(id,fullname,shortname,enddate,groups_json) VALUES(1,'2026_Réseaux_(R1)','R1',0,'[]')");
});

const assign = async (id, { due = now + D, files = 1, canEdit, cutoff = null, mine = 1, gone = null } = {}) => {
  await rt.db.run('INSERT INTO assignments(id,cmid,course_id,name,duedate,cutoff,file_enabled,mine,gone_at,first_seen,synced_at) VALUES(?,?,1,?,?,?,?,?,?,1,1)', id, id + 1000, `Devoir ${id}`, due, cutoff, files, mine, gone);
  if (canEdit !== undefined) await rt.db.run("INSERT INTO submissions(assign_id,status,can_edit,files_json,synced_at) VALUES(?,'new',?,'[]',1)", id, canEdit);
};
const targets = async () => (await api.fetch(new Request('http://app/api/deposit/targets'))).json();

test('devoirs proposés : fichiers acceptés et pas fermés, la prochaine échéance d’abord', async () => {
  await assign(1, { due: now + 5 * D, canEdit: 1 });
  await assign(2, { due: now + D });
  await assign(3, { due: now - D, canEdit: 1 });
  await assign(4, { due: now - 3 * D });
  await assign(5, { due: 0 });
  await assign(6, { files: 0 });
  await assign(7, { canEdit: 0 });
  await assign(8, { due: now - 3 * D, cutoff: now - D });
  await assign(9, { mine: 0 });
  await assign(10, { gone: now });
  const list = (await targets()).assignments;
  assert.deepEqual(list.map((a) => a.id), [2, 1, 5, 3, 4]);
  assert.deepEqual(Object.keys(list[0]).sort(), ['course', 'duedate', 'id', 'name']);
  assert.equal(list[0].course, 'Réseaux');
  assert.equal(list[2].duedate, null);
});

test('liens du widget : tâche, jour de l’agenda ; le reste est une route ordinaire', () => {
  assert.deepEqual(deepLink('#/task/12'), { task: 12, go: '#/' });
  assert.deepEqual(deepLink('#/calendar/20270104'), { day: '2027-01-04', go: '#/calendar' });
  for (const hash of ['#/', '#/a/12', '#/calendar', '#/task/x', '#/calendar/2027']) assert.equal(deepLink(hash), null, hash);
});
