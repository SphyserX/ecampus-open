// Bases créées par le vrai code des versions passées (test/bases/), ouvertes avec le code actuel : rien n'est perdu, et une base du
// web n'est jamais migrée comme une base du mobile (sa migration 4 supprime des tables dont le web se sert), ni l'inverse.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { openDb } from '../node/db.mjs';
import { ensureSchema, getMeta, setMeta } from '../server/db.mjs';
import { initRuntime, rt } from '../server/runtime.mjs';
import { createApp } from '../server/app.mjs';
import { syncAll } from '../server/planner.mjs';
import { runNotifications, setTransport, getVapid } from '../server/notify.mjs';
import { storedCredentials } from '../server/scodoc.mjs';
import { checkSession, issueSession } from '../server/auth.mjs';
import { createDb, createSyncDb } from '../core/db.mjs';
import { getPrefs } from '../core/reminders.mjs';
import { ensureSchema as ensureMobile, MIGRATIONS as MOBILE_MIGRATIONS } from '../mobile/local/schema.mjs';
import { initRuntime as initMobile } from '../mobile/local/runtime.mjs';
import { createApi } from '../mobile/local/routes.mjs';
import { refreshReminders } from '../mobile/local/reminders.mjs';
import { nodeNet } from '../mobile/platform/node.mjs';
import { dumpSql } from './bases/dump.mjs';
import { startMock } from './mock-server.mjs';

const PASSWORD = 'mot-de-passe-des-bases';
const NOTE = 'Ma note : l’énoncé, page 3 ; « revoir »\n- point 1';
const load = (name) => { const sql = openDb(':memory:'); sql.exec(readFileSync(new URL(`./bases/${name}.sql`, import.meta.url), 'utf8')); return sql; };
// Contenu de chaque table, colonne par colonne. `shape` : tables et colonnes de la base d'origine ; ce que les migrations ajoutent ne
// compte pas, tout le reste doit être identique après la mise à jour.
const shapeOf = (sql) => sql.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").all().map(({ name }) => [name, sql.prepare(`PRAGMA table_info(${name})`).all().map((c) => c.name)]);
const content = (sql, shape) => Object.fromEntries(shape.map(([name, cols]) => [name, sql.prepare(`SELECT ${cols.join(',')} FROM ${name}`).all().map((r) => ({ ...r })).filter((r) => !(name === 'meta' && /^schema_/.test(r.key)))]));

for (const version of ['1.0.0', '1.1.0', '1.5.0']) {
  test(`web ${version} : mise à jour sans rien perdre, secrets, réglages et abonnements compris`, async () => {
    const sql = load(`web-${version}`);
    const shape = shapeOf(sql), before = content(sql, shape);
    ensureSchema(sql);
    ensureSchema(sql); // redémarrage
    assert.deepEqual(content(sql, shape), before);
    const mock = await startMock({ courses: 3, assignmentsPerCourse: 3 });
    try {
      initRuntime({ env: { ECAMPUS_URL: mock.url, APP_PASSWORD: PASSWORD, PAUSE_MS: '0', UPDATE_CHECK: 'off', BROADCAST_CHECK: 'off', ALLOW_LOCAL_HTTP: '1', SCODOC_URL: `${mock.url}/scodoc` }, sql });
      assert.equal(getMeta('schema_family'), 'web');
      assert.deepEqual(await storedCredentials(), { user: 'etudiant', password: 'mot-de-passe-fictif' }, 'identifiants chiffrés relus');
      assert.deepEqual(await getPrefs(), { assign: ['2d', '3h'], exam: ['7d'], news: false, grades: true, absences: true, ann: true, msg: true, edt: true });
      assert.equal(getMeta('renew_token'), '1');
      const vapid = getMeta('vapid');
      assert.equal(JSON.stringify(await getVapid()), vapid, 'clés Web Push gardées');
      const app = createApp();
      const login = await app.request('/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ password: PASSWORD }) });
      const cookie = login.headers.getSetCookie().map((x) => x.split(';')[0]).join('; ');
      const get = async (path) => (await app.request(path, { headers: { cookie } })).json();
      assert.equal((await get('/api/assignments/1010')).note, NOTE);
      assert.ok((await get('/api/grades')).bulletin, 'bulletin lisible avant toute synchro');
      assert.equal((await get('/api/courses')).find((c) => c.id === 101).name, 'Réseaux d’Arthur');

      // Synchro complète, puis rappels : aucun devoir ou annonce déjà connu n'est signalé comme nouveau, l'appareil reste abonné.
      const sent = [];
      setTransport(async (sub, payload) => { sent.push([sub.endpoint, JSON.parse(payload).title]); });
      sql.prepare('DELETE FROM meta WHERE key = ?').run('ical_url'); // adresse d'un autre faux eCampus
      const stats = await syncAll();
      assert.equal(stats.errors, 0, JSON.stringify(stats));
      await runNotifications();
      assert.ok(!sent.some(([, t]) => /^(Nouveau devoir|Annonce|Échéance)/.test(t)), JSON.stringify(sent));
      assert.equal(sql.prepare('SELECT endpoint FROM push_subs').get().endpoint, 'https://push.example/appareil-1');
      assert.equal((await get('/api/assignments/1010')).note, NOTE);
      assert.equal(await checkSession((await issueSession()).value), true);
    } finally { mock.close(); }
  });

  test(`web ${version} : refusée par le code du mobile, sans une seule écriture`, async () => {
    const sql = load(`web-${version}`);
    const before = dumpSql(sql);
    await assert.rejects(ensureMobile(createSyncDb(sql)), /autre version de l'appli \(web, attendu mobile\)/);
    assert.equal(dumpSql(sql), before);
    // Une fois marquée, elle l'est aussi sans token ni session.
    ensureSchema(sql);
    sql.exec("DELETE FROM meta WHERE key NOT LIKE 'schema_%'");
    await assert.rejects(ensureMobile(createSyncDb(sql)), /autre version/);
  });
}

test('web : une synchro laissée en plan par la version 1.5.0 est reprise par la nouvelle', async () => {
  const sql = load('web-1.5.0');
  ensureSchema(sql);
  const mock = await startMock({ courses: 3, assignmentsPerCourse: 3 });
  try {
    initRuntime({ env: { ECAMPUS_URL: mock.url, APP_PASSWORD: PASSWORD, PAUSE_MS: '0', ALLOW_LOCAL_HTTP: '1', SCODOC_URL: `${mock.url}/scodoc`, UPDATE_CHECK: 'off', BROADCAST_CHECK: 'off' }, sql });
    const courses = sql.prepare('SELECT id, fullname, shortname, enddate FROM courses').all();
    // Forme de l'état écrit par la 1.5.0 après la tâche « assignments ».
    setMeta('sync_state', JSON.stringify({ t0: Math.floor(Date.now() / 1000) - 60, reason: 'planifiée', queue: ['status:1010', 'contents:101', 'calendar:0', 'calendar_commit', 'grades:101', 'forums', 'notifs', 'scodoc', 'finish'], userid: 4321, courses, groups: { 101: ['B1'] }, events: [], calErrors: 0, stats: { courses: 3, assignments: 9, mine: 6, statuses: 0, contents: 0, timetable: 0, events: 0, grades: 0, announcements: 0, notifications: 0, errors: 0 } }));
    const stats = await syncAll();
    assert.deepEqual([stats.reason, stats.errors, stats.statuses], ['planifiée', 0, 1], JSON.stringify(stats));
    assert.equal(mock.state.byFunction.gradereport_user_get_grade_items, undefined, 'tâche de l’ancienne file, sans appel');
  } finally { mock.close(); }
});

test('mobile 0.9.0 : mise à jour sans rien perdre, dépôt préparé, fichiers hors ligne et clés du natif gardés', async () => {
  const sql = load('mobile-0.9.0');
  const shape = shapeOf(sql), before = content(sql, shape);
  const raw = { exec: async (q) => sql.exec(q), run: async (q, p) => sql.prepare(q).run(...p), all: async (q, p) => sql.prepare(q).all(...p), begin: async () => sql.exec('BEGIN'), commit: async () => sql.exec('COMMIT'), rollback: async () => sql.exec('ROLLBACK') };
  const db = createDb(raw);
  await ensureMobile(db);
  await ensureMobile(db);
  assert.deepEqual(content(sql, shape), before);
  assert.deepEqual(sql.prepare("SELECT value FROM meta WHERE key LIKE 'schema_%' ORDER BY key").all().map((r) => r.value), ['mobile', String(1 + MOBILE_MIGRATIONS.length)]);
  initMobile({ env: { ECAMPUS_URL: 'https://ecampus.test', PAUSE_MS: 0, BROADCAST_URL: 'https://ecampus.test/annonces.json' }, db, net: nodeNet({ fetchImpl: async () => { throw new Error('hors ligne'); } }) });
  const api = createApi();
  const get = async (path) => (await api.fetch(new Request(`http://app${path}`))).json();
  assert.equal((await get('/api/assignments/1010')).note, NOTE);
  assert.equal((await get('/api/assignments/1011/deposit')).pending.files[0].name, 'rapport.pdf');
  assert.equal((await get('/api/files/usage')).count, 1);
  const ov = await get('/api/overview');
  assert.equal(ov.sync.background, 1700000100);
  assert.equal(ov.assignments.find((a) => a.id === 1011).pending, true);
  assert.ok((await get('/api/grades')).bulletin);
  // Rien de déjà connu n'est signalé ; une annonce arrivée depuis l'est, une fois.
  assert.deepEqual((await refreshReminders()).shown, []);
  sql.prepare("INSERT INTO announcements(id,course_id,subject,message,created) VALUES(99999,101,'Salle changée','',1)").run();
  assert.deepEqual((await refreshReminders()).shown.map((n) => n.title), ['Annonce : Salle changée']);
  assert.deepEqual((await refreshReminders()).shown, []);
  assert.equal(rt.options.oneBaseline, true);
});

test('mobile 0.9.0 : refusée par le code du web, sans une seule écriture', () => {
  const sql = load('mobile-0.9.0');
  const before = dumpSql(sql);
  assert.throws(() => ensureSchema(sql), /plus récente que ce code/);
  // Même le jour où le web aura autant de migrations que le mobile.
  const four = [2, 3, 4, 5].map((version) => ({ version, up: [`CREATE TABLE web_${version} (id INTEGER)`] }));
  assert.throws(() => ensureSchema(sql, four), /autre version de l'appli \(mobile, attendu web\)/);
  assert.equal(dumpSql(sql), before);
});
