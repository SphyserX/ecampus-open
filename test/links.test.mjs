// Liens venus d'eCampus : seuls http(s) sortent de l'API (un lien javascript: s'exécuterait dans l'origine de l'appli).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { freshRuntime } from './helpers.mjs';

const rt = freshRuntime({});
const { createApp } = await import('../server/app.mjs');
const app = createApp();
const get = async (p) => { const r = await app.request(p); assert.equal(r.status, 200); return r.json(); };

const BAD = ['javascript:alert(1)', ' JavaScript:alert(1)', 'data:text/html,<script>alert(1)</script>', 'vbscript:x', 'intent://x#Intent;end', '//evil.example/x', 'pas une adresse'];
const GOOD = 'https://moodle.test/mod/page/view.php?id=1';

rt.sql.prepare('INSERT INTO courses(id, fullname) VALUES(101, ?)').run('Cours (RT1R01)');
const modules = [...BAD, GOOD].map((u, i) => ({ id: 8000 + i, name: `m${i}`, modname: i % 2 ? 'url' : 'page', url: u, href: i % 2 ? u : null, desc: '', files: [] }));
rt.sql.prepare('INSERT INTO course_contents(course_id, json, synced_at) VALUES(101, ?, 0)').run(JSON.stringify([{ id: 1, name: 'S', summary: '', modules }]));
const ins = rt.sql.prepare('INSERT INTO calendar_events(id, name, timestart, course_id, kind, module, url) VALUES(?,?,?,101,?,?,?)');
[...BAD, GOOD].forEach((u, i) => ins.run(700 + i, `e${i}`, 2000000000 + i, 'course', 'page', u));
const insN = rt.sql.prepare('INSERT INTO notifications(id, subject, url, created) VALUES(?,?,?,0)');
[...BAD, GOOD].forEach((u, i) => insN.run(1 + i, `n${i}`, u));

const urls = (list, ...keys) => list.flatMap((x) => keys.map((k) => x[k])).filter((u) => u != null);

test('cours : url et href des activités filtrés', async () => {
  const c = await get('/api/courses/101');
  assert.deepEqual(urls(c.sections[0].modules, 'ecampusUrl', 'href'), [GOOD, GOOD]);
});

test('agenda : url des événements filtrée', async () => {
  assert.deepEqual(urls(await get('/api/calendar'), 'url'), [GOOD]);
});

test('annonces : url des notifications filtrée', async () => {
  assert.deepEqual(urls((await get('/api/news')).notifications, 'url'), [GOOD]);
});

test('ecampusLink (interface) : rien d’autre que http(s)', async () => {
  const { ecampusLink } = await import('../web/src/lib/ecampus.js');
  for (const u of BAD) assert.equal(ecampusLink(u).href, '#', u);
  assert.equal(ecampusLink(GOOD).href, GOOD);
});
