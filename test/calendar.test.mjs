import { test } from 'node:test';
import assert from 'node:assert/strict';
import { freshRuntime } from './helpers.mjs';

const { sql: db } = freshRuntime();
const { createApp } = await import('../server/app.mjs');

const now = Math.floor(Date.now() / 1000);
db.prepare("INSERT INTO courses(id,fullname,groups_json) VALUES(1,'2026_Réseaux_(RT1R03)','[\"B1\"]')").run();
const assign = (id, cmid, name, due) => db.prepare('INSERT INTO assignments(id,cmid,course_id,name,duedate,mine,first_seen,synced_at) VALUES(?,?,?,?,?,1,0,0)').run(id, cmid, 1, name, due);
const sub = (id, status) => db.prepare('INSERT INTO submissions(assign_id,status,synced_at) VALUES(?,?,0)').run(id, status);
const ev = (id, cmid, name, start) => db.prepare("INSERT INTO calendar_events(id,name,timestart,course_id,kind,module,url,overdue) VALUES(?,?,?,?,'due','assign',?,1)").run(id, `${name} doit être rendu`, start, 1, `https://x/mod/assign/view.php?id=${cmid}`);

assign(1, 101, 'Rendu en retard de date', now - 86400); sub(1, 'submitted'); ev(11, 101, 'Rendu en retard de date', now - 86400);
assign(2, 102, 'Pas rendu, échéance passée', now - 86400); sub(2, 'new'); ev(12, 102, 'Pas rendu, échéance passée', now - 86400);
assign(3, 103, 'Pas rendu, à venir', now + 86400); sub(3, 'new'); ev(13, 103, 'Pas rendu, à venir', now + 86400);
assign(4, 104, 'Rendu, à venir', now + 86400); sub(4, 'submitted'); ev(14, 104, 'Rendu, à venir', now + 86400);
assign(5, 105, 'Brouillon, échéance passée', now - 3600); sub(5, 'draft'); ev(15, 105, 'Brouillon, échéance passée', now - 3600);

test('agenda : « en retard » vient de l’état réel du dépôt, pas du drapeau de Moodle', async () => {
  const app = createApp();
  const rows = (await (await app.request('/api/calendar')).json()).filter((e) => e.kind === 'due');
  const by = Object.fromEntries(rows.map((e) => [e.name, e]));
  assert.equal(by['Rendu en retard de date'].overdue, false);
  assert.equal(by['Rendu en retard de date'].done, true);
  assert.equal(by['Pas rendu, échéance passée'].overdue, true);
  assert.equal(by['Pas rendu, à venir'].overdue, false);
  assert.equal(by['Rendu, à venir'].done, true);
  assert.equal(by['Brouillon, échéance passée'].overdue, true, 'un brouillon n’est pas un rendu');
});
