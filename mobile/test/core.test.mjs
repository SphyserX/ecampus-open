import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { mockMoodle, MOCK_TOKEN } from '../mock/mock-moodle.mjs';
import { initRuntime, rt } from '../local/runtime.mjs';
import { createDb, getMeta, setMeta } from '../../core/db.mjs';
import { simulate } from '../../core/simulate.mjs';
import { SCHEMA, MIGRATIONS, ensureSchema } from '../local/schema.mjs';
import { nodeDriver, nodeNet } from '../platform/node.mjs';
import { runSync } from '../../core/sync.mjs';
import { createApi } from '../local/routes.mjs';
import { connect } from '../local/auth.mjs';
import { VERSION } from '../local/version.mjs';
import { versionCode } from '../../core/version.mjs';
import { newsFor, newsToShow } from '../app/src/lib/news.js';
import { checkMessages, cleanMessage } from '../../core/messages.mjs';
import { extractToken, checkSignature } from '../../core/token.mjs';
import { md5 } from '../../core/md5.mjs';
import { planReminders, refreshReminders, notifId } from '../local/reminders.mjs';
import { cleanHtml } from '../../core/html.mjs';
import { knownFiles } from '../local/offline.mjs';
import { parseIcs, matchCourse, examKind, syncTimetable } from '../../core/ical.mjs';
import { markdown } from '../../ui/markdown.js';
import { typeAllowed } from '../../core/moodlefile.mjs';
import { mkdtemp, readFile, rm, mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const SITE = 'http://ecampus.test';
let mock, api, root;
// Le faux eCampus répond en mémoire ; la « WebView » de connexion suit les redirections comme le ferait l'utilisateur
// (identifiant et mot de passe fictifs du faux CAS) et s'arrête sur moodlemobile://.
// Comme un vrai fetch, la requête s'arrête quand son signal d'annulation se déclenche (délai dépassé).
const mockFetch = (url, init = {}) => new Promise((resolve, reject) => {
  init.signal?.addEventListener('abort', () => reject(init.signal.reason));
  mock.handle(new Request(url, { ...init, signal: undefined })).then(resolve, reject);
});
// `capture` reçoit les identifiants tapés (case « Garder mes identifiants ») ; `creds` rejoue des identifiants gardés.
// Un formulaire du CAS qui revient après l'envoi est un refus : la connexion s'arrête là.
async function fakeWebView(launch, { capture = null, creds = null } = {}) {
  let url = launch, cookie = '', sent = false;
  for (let i = 0; i < 20; i++) {
    let res = await mockFetch(url, { headers: { cookie }, redirect: 'manual' });
    const set = res.headers.get('set-cookie'); if (set) cookie = set.split(';')[0];
    if (new URL(url).pathname === '/cas/login' && res.status === 200) {
      if (sent) return null;
      sent = true;
      const user = creds?.user ?? 'etudiant', password = creds?.password ?? 'mot-de-passe-fictif';
      capture?.({ user, password, host: new URL(url).host });
      res = await mockFetch(url, { method: 'POST', body: new URLSearchParams({ username: user, password, execution: 'e1s1', _eventId: 'submit' }), headers: { 'content-type': 'application/x-www-form-urlencoded', cookie }, redirect: 'manual' });
      if (res.status === 200) return null;
    }
    const loc = res.headers.get('location');
    if (loc?.startsWith('moodlemobile://')) return loc;
    if (loc) { url = new URL(loc, url).href; continue; }
    const html = await res.text();
    // Page de connexion d'eCampus : l'utilisateur choisit son établissement.
    const idp = [...html.matchAll(/<a[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/g)].find((m) => /Versailles/.test(m[2]));
    if (idp) { url = new URL(idp[1].replace(/&amp;/g, '&'), url).href; continue; }
    const form = html.match(/<form[^>]*action="([^"]+)"[^>]*>([\s\S]*?)<\/form>/);
    if (!form) return null;
    const fields = Object.fromEntries([...form[2].matchAll(/name="([^"]+)" value="([^"]*)"/g)].map((m) => [m[1], m[2].replace(/&#x2B;/g, '+').replace(/&#x3D;/g, '=')]));
    res = await mockFetch(form[1], { method: 'POST', body: new URLSearchParams(fields), headers: { 'content-type': 'application/x-www-form-urlencoded', cookie }, redirect: 'manual' });
    const set2 = res.headers.get('set-cookie'); if (set2) cookie = set2.split(';')[0];
    url = new URL(res.headers.get('location'), form[1]).href;
  }
  return null;
}

beforeEach(async () => {
  mock = mockMoodle();
  root = await mkdtemp(join(tmpdir(), 'ecampus-files-'));
  initRuntime({ env: { ECAMPUS_URL: SITE, PAUSE_MS: 0, ALLOW_HTTP_ICAL: '1' }, db: createDb(nodeDriver()), net: nodeNet({ fetchImpl: mockFetch, login: fakeWebView, root, scodocBase: `${SITE}/scodoc` }), calls: 0 });
  await ensureSchema(rt.db);
  api = createApi();
});
const get = async (path) => (await api.fetch(new Request(`http://app${path}`))).json();

test('migration 4 : tables web retirées, données gardées', async () => {
  const db = createDb(nodeDriver());
  for (const q of SCHEMA) await db.exec(q);
  for (const m of MIGRATIONS.filter((x) => x.version <= 3)) for (const q of m.up) await db.exec(q);
  await db.run("INSERT INTO meta (key, value) VALUES ('schema_version', '3')");
  await db.run("INSERT INTO course_alias (course_id, alias) VALUES (7, 'Réseaux')");
  await ensureSchema(db, MIGRATIONS.filter((x) => x.version <= 4));
  const tables = (await db.all("SELECT name FROM sqlite_master WHERE type = 'table'")).map((r) => r.name);
  for (const t of ['push_subs', 'scodoc', 'grades']) assert.ok(!tables.includes(t), t);
  assert.equal((await db.get('SELECT alias FROM course_alias WHERE course_id = 7')).alias, 'Réseaux');
  assert.equal((await db.get("SELECT value FROM meta WHERE key = 'schema_version'")).value, '4');
});

test('emploi du temps : formats Celcat, ADE et Hyperplanning, épreuves reconnues', () => {
  const ev = (uid, summary, desc = '') => `BEGIN:VEVENT\r\nUID:${uid}\r\nDTSTART:20270111T080000Z\r\nDTEND:20270111T100000Z\r\nSUMMARY:${summary}\r\nLOCATION:Amphi H\r\nDESCRIPTION:${desc}\r\nEND:VEVENT\r\n`;
  const ics = `BEGIN:VCALENDAR\r\n${[
    ev('c1', 'R2.05 - Signaux; Contrôle continu', 'MARTIN Léa\\;GEII-1A'),
    ev('c2', 'SAE 2.01 - Projet; TD', 'B1'),
    ev('a1', 'Analyse 2 - Examen', '\\n\\nL1 MATH G2\\nMARTIN Léa\\n(Exporté le:01/12/2026 11:10)'),
    ev('a2', 'Partiel de rattrapage Algèbre'),
    ev('h1', 'Algorithmique - DUPONT Alex - DS - B1'),
    ev('h2', 'Soutenance de stage'),
    ev('h3', 'CC2 Anglais'),
    ev('n1', 'Réseaux - CM'),
    ev('n3', 'Mathématiques discrètes - CM'),
    ev('n2', 'Préparation aux études (ds et ct en minuscules)'),
  ].join('')}END:VCALENDAR\r\n`;
  const byUid = Object.fromEntries(parseIcs(ics).map((e) => [e.uid, e]));
  assert.deepEqual([byUid.c1.code, byUid.c1.title, byUid.c1.type, byUid.c1.teacher, byUid.c1.grp], ['R2.05', 'Signaux', 'Examen', 'MARTIN Léa', 'GEII-1A']);
  assert.equal(byUid.c2.type, 'TD');
  assert.deepEqual([byUid.a1.code, byUid.a1.title, byUid.a1.type, byUid.a1.teacher], [null, 'Analyse 2 - Examen', 'Examen', null]);
  assert.equal(byUid.a2.type, 'Examen');
  assert.equal(byUid.h1.type, 'DS');
  assert.equal(byUid.h2.type, 'Soutenance');
  assert.equal(byUid.h3.type, 'Examen');
  assert.equal(byUid.n1.type, null);
  assert.equal(byUid.n2.type, null);
  const courses = [
    { id: 1, fullname: '2026_Signaux_(GEII2R05)' }, { id: 2, fullname: '2026_Analyse 2_(MA1R02)' },
    { id: 3, fullname: '2026_Algorithmique avancée_(INF2R01)' }, { id: 4, fullname: '2026_Algorithmique_(INF1R01)' },
    { id: 5, fullname: '2026_Anglais_(LV1R01)' }, { id: 6, fullname: '2026_Math_(MA1R09)' },
  ];
  assert.equal(matchCourse(byUid.c1, courses)?.id, 1, 'code Celcat, préfixe GEII lu dans les noms des cours');
  assert.equal(matchCourse(byUid.a1, courses)?.id, 2, 'nom du cours dans l\'intitulé (ADE)');
  assert.equal(matchCourse(byUid.h1, courses)?.id, 4, 'mots entiers : « Algorithmique » et non « Algorithmique avancée »');
  assert.equal(matchCourse(byUid.h3, courses)?.id, 5);
  assert.equal(matchCourse(byUid.h2, courses), null);
  assert.equal(matchCourse(byUid.n3, courses), null, '« Math » ne correspond pas à « Mathématiques »');
  assert.equal(examKind('Devoir surveillé n°2'), 'DS');
});

test('emploi du temps : « Contrôle » dans un titre de cours n\'est pas une épreuve, le type de Celcat fait foi', () => {
  const type = (s) => parseIcs(`BEGIN:VCALENDAR\nBEGIN:VEVENT\nUID:x\nDTSTART:20270111T080000Z\nDTEND:20270111T100000Z\nSUMMARY:${s}\nDESCRIPTION:MARTIN Léa\\;B1\nEND:VEVENT\nEND:VCALENDAR`)[0];
  assert.equal(type('R3.05 - Contrôle de gestion; CM').type, 'CM');
  assert.equal(type('R3.05 - Examen clinique; TP').type, 'TP');
  assert.equal(type('R3.05 - Contrôle de gestion; DS').type, 'DS');
  assert.equal(type('R3.05 - Contrôle de gestion; Contrôle').type, 'Examen');
  for (const t of ['Contrôle de gestion', 'Contrôle industriel', 'Droit des contrôles', 'Contrôle de gestion - TD - G2']) assert.equal(examKind(t), null, t);
  for (const t of ['Contrôle', 'Algèbre - Contrôle', 'Contrôle continu Algèbre', 'Contrôle n°2', 'Contrôle 1 - Physique', 'Contrôle terminal']) assert.equal(examKind(t), 'Examen', t);
  const p = type('P1.01 - Portfolio; TD');
  assert.deepEqual([p.code, p.title, p.type, p.teacher, p.grp], ['P1.01', 'Portfolio', 'TD', 'MARTIN Léa', 'B1']);
});

test('emploi du temps : serveur en panne (502) signalé comme panne, pas comme mauvais lien', async () => {
  const r = await api.fetch(new Request('http://app/api/settings/ical', { method: 'PUT', body: JSON.stringify({ url: `${SITE}/cal/panne.ics` }) }));
  const j = await r.json();
  assert.equal(r.status, 400, JSON.stringify(j));
  assert.match(j.error, /en panne \(erreur 502\).*lien n'est pas en cause/);
  assert.doesNotMatch(j.error, /Vérifie le lien/);
});

test('md5 : valeurs de référence', () => {
  assert.equal(md5(''), 'd41d8cd98f00b204e9800998ecf8427e');
  assert.equal(md5('The quick brown fox jumps over the lazy dog'), '9e107d9d372bb6826bd81d3542a419d6');
});

test('signature : liée au site et au passport', () => {
  const sig = md5(`${SITE}abcd1234`);
  const parsed = extractToken(`moodlemobile://token=${btoa(`${sig}:::${MOCK_TOKEN}`)}`);
  assert.equal(parsed.token, MOCK_TOKEN);
  assert.ok(checkSignature(parsed, SITE, 'abcd1234'));
  assert.ok(checkSignature(parsed, `${SITE}/`, 'abcd1234'));
  assert.ok(!checkSignature(parsed, SITE, 'autre'));
  assert.ok(!checkSignature({ token: MOCK_TOKEN, signature: null }, SITE, 'abcd1234'));
});

test('connexion complète puis synchro : devoirs lisibles depuis la base', async () => {
  assert.deepEqual(await connect(), { ok: true });
  assert.ok(await rt.net.hasToken());
  const r = await runSync('test');
  assert.equal(r.fatal, undefined);
  const o = await get('/api/overview');
  assert.ok(o.assignments.length > 0);
  assert.ok(o.sync.finished);
  assert.equal(o.sync.running, false);
  const d = await get(`/api/assignments/${o.assignments[0].id}`);
  assert.match(d.intro, /Consigne/);
});

test('signature fausse : token refusé et non gardé', async () => {
  await mockFetch(`${SITE}/__badsig?on=1`);
  await assert.rejects(connect(), /signature/);
  assert.equal(await rt.net.hasToken(), false);
});

test('mode avion : la lecture marche, la synchro échoue sans rien effacer', async () => {
  await connect(); await runSync('test');
  const before = await get('/api/overview');
  rt.net = { ...rt.net, ws: async () => { throw Object.assign(new Error('x'), { code: 'network' }); } };
  const r = await runSync('test');
  assert.ok(r.fatal);
  const after = await get('/api/overview');
  assert.equal(after.assignments.length, before.assignments.length);
  assert.ok(after.sync.error);
  assert.ok(after.sync.finished, 'heure de la dernière synchro réussie gardée');
});

test('token expiré : données gardées, erreur invalidtoken signalée', async () => {
  await connect(); await runSync('test');
  await mockFetch(`${SITE}/__rotate`);
  const r = await runSync('test');
  assert.equal(r.fatal, 'invalidtoken');
  const o = await get('/api/overview');
  assert.equal(o.sync.error, 'invalidtoken');
  assert.ok(o.assignments.length > 0);
});

test('réseau lent : un appel trop long échoue au délai, sans bloquer', async () => {
  await connect();
  const net = rt.net;
  rt.net = { ...net, ws: (s, f, p) => net.ws(s, f, p, { timeoutMs: 200 }) };
  await mockFetch(`${SITE}/__slow?ms=1000`);
  const t = Date.now();
  const r = await runSync('test');
  assert.ok(r.fatal);
  assert.ok(Date.now() - t < 3000);
});

test('appli tuée pendant la synchro : la file reprend où elle en était', async () => {
  await connect();
  // Après 4 appels, le réseau ne répond plus jamais : la synchro reste figée, comme une appli tuée à cet instant.
  const net = rt.net; let n = 0; let kill;
  rt.net = { ...net, ws: (...a) => (++n > 4 ? new Promise((_, reject) => { kill = reject; }) : net.ws(...a)) };
  const first = runSync('test');
  await new Promise((r) => setTimeout(r, 100));
  const saved = JSON.parse(await getMeta('sync_state') || 'null');
  assert.ok(saved?.queue.length, 'file enregistrée en base');
  // Nouveau processus : module de synchro rechargé, même base.
  rt.net = net;
  const fresh = await import(`../../core/sync.mjs?redemarrage=${Date.now()}`);
  const r = await fresh.runSync('reprise');
  assert.equal(r.fatal, undefined);
  assert.equal(JSON.parse(await getMeta('sync_last')).reason, 'test', 'la synchro reprise est celle qui avait été interrompue');
  const o = await get('/api/overview');
  assert.ok(o.assignments.length > 0);
  // Fin du processus « tué », pour que le test suivant parte d'un état propre.
  kill(Object.assign(new Error('tué'), { code: 'notoken' }));
  await first;
});

test('notes perso : enregistrées tout de suite en local', async () => {
  await connect(); await runSync('test');
  const id = (await get('/api/overview')).assignments[0].id;
  await api.fetch(new Request(`http://app/api/assignments/${id}/note`, { method: 'PUT', body: JSON.stringify({ body: 'à relire' }) }));
  assert.equal((await get(`/api/assignments/${id}`)).note, 'à relire');
});

test('déconnexion : jeton, données et rappels programmés effacés', async () => {
  await connect(); await runSync('test');
  const old = rt.notify;
  let planned = null;
  rt.notify = { schedule: async (items) => { planned = items; } };
  await api.fetch(new Request('http://app/api/auth/logout', { method: 'POST' }));
  rt.notify = old;
  assert.deepEqual(planned, []);
  assert.equal(await rt.net.hasToken(), false);
  const o = await get('/api/overview');
  assert.equal(o.assignments.length, 0);
  assert.equal(o.sync.finished, null);
});

test('étape 2 : synchro complète, tout lisible depuis la base', async () => {
  await connect();
  const put = (path, b) => api.fetch(new Request(`http://app${path}`, { method: 'PUT', body: JSON.stringify(b) }));
  const r = await put('/api/settings/ical', { url: `${SITE}/cal/ical/G1-FICTIF/schedule.ics` });
  assert.equal(r.status, 200, JSON.stringify(await r.clone().json()));
  const s = await runSync('test');
  assert.equal(s.fatal, undefined);
  const last = JSON.parse(await getMeta('sync_last'));
  assert.equal(last.errors, 0, JSON.stringify(last));
  const courses = await get('/api/courses');
  assert.ok(courses.length > 0);
  const course = await get(`/api/courses/${courses[0].id}`);
  assert.ok(course.sections.length > 0);
  const cal = await get('/api/calendar');
  assert.ok(cal.some((e) => e.kind === 'edt'), 'emploi du temps présent');
  const news = await get('/api/news');
  assert.ok(news.announcements.length > 0);
  const o = await get('/api/overview');
  assert.ok(o.exams.some((e) => e.kind === 'DS'), 'DS remonté avec les devoirs');
  assert.ok(o.setup.ical);
  // Hors ligne : tout reste lisible, rien n'est vidé.
  rt.net = { ...rt.net, ws: async () => { throw Object.assign(new Error('x'), { code: 'network' }); }, get: async () => { throw Object.assign(new Error('x'), { code: 'network' }); } };
  await runSync('avion');
  assert.equal((await get('/api/courses')).length, courses.length);
  assert.equal((await get('/api/calendar')).length, cal.length);
  assert.equal((await get('/api/news')).announcements.length, news.announcements.length);
});

test('étape 2 : renommer une matière', async () => {
  await connect(); await runSync('test');
  const [c0] = await get('/api/courses');
  const r = await (await api.fetch(new Request(`http://app/api/courses/${c0.id}/alias`, { method: 'PUT', body: JSON.stringify({ alias: 'Réseaux' }) }))).json();
  assert.equal(r.name, 'Réseaux');
  assert.equal((await get('/api/courses')).find((c) => c.id === c0.id).name, 'Réseaux');
});

const post = async (path, b) => (await api.fetch(new Request(`http://app${path}`, { method: 'POST', body: JSON.stringify(b ?? {}) }))).json();
const fileOf = async () => {
  const [c0] = await get('/api/courses');
  const course = await get(`/api/courses/${c0.id}`);
  const f = course.sections.flatMap((s) => s.modules).flatMap((m) => m.files)[0];
  return { course: c0.id, u: new URL(f.url, 'http://app').searchParams.get('u'), f };
};

test('étape 3 : fichier téléchargé, lisible hors ligne, détection d\'une nouvelle version', async () => {
  await connect(); await runSync('test');
  const { u, f } = await fileOf();
  assert.equal(f.offline, null);
  const r = await post('/api/files/fetch', { u });
  assert.ok(r.ok, JSON.stringify(r));
  assert.equal(await readFile(join(root, r.path), 'utf8'), 'contenu fictif');
  assert.equal((await fileOf()).f.offline, 'ok');
  // Hors ligne : le fichier s'ouvre depuis le téléphone.
  rt.net.net.connected = false;
  const off = await post('/api/files/fetch', { u });
  assert.ok(off.ok && off.cached, JSON.stringify(off));
  rt.net.net.connected = true;
  // Nouvelle version sur eCampus : signalée après la synchro, puis retéléchargée.
  await mockFetch(`${SITE}/__touch`); await runSync('test');
  assert.equal((await fileOf()).f.offline, 'modified');
  const again = await post('/api/files/fetch', { u });
  assert.equal(again.cached, false);
  assert.equal(await readFile(join(root, again.path), 'utf8'), 'contenu fictif (v2)');
  assert.equal((await fileOf()).f.offline, 'ok');
  await rm(root, { recursive: true, force: true });
});

test('étape 3 : Wi-Fi seulement, cours entier, espace utilisé, suppression', async () => {
  await connect(); await runSync('test');
  const { course, u } = await fileOf();
  rt.net.net.metered = true;
  const refused = await (await api.fetch(new Request('http://app/api/files/fetch', { method: 'POST', body: JSON.stringify({ u }) }))).json();
  assert.match(refused.error, /Wi-Fi/);
  assert.ok((await post('/api/files/fetch', { u, force: true })).ok, 'forcé malgré les données mobiles');
  rt.net.net.metered = false;
  await post(`/api/files/course/${course}`);
  for (let i = 0; i < 50 && (await get(`/api/files/course/${course}`)).running; i++) await new Promise((r) => setTimeout(r, 20));
  const st = await get(`/api/files/course/${course}`);
  assert.equal(st.downloaded, st.total);
  const use = await get('/api/files/usage');
  assert.ok(use.count >= 1 && use.bytes > 0, JSON.stringify(use));
  await api.fetch(new Request('http://app/api/files', { method: 'DELETE' }));
  assert.equal((await get('/api/files/usage')).count, 0);
  assert.equal(await rt.net.fileExists((await post('/api/files/fetch', { u })).path), true, 'retéléchargé après suppression');
  await rm(root, { recursive: true, force: true });
});

test('étape 3 : notes perso exportées puis importées (la plus récente gagne)', async () => {
  await connect(); await runSync('test');
  const id = (await get('/api/overview')).assignments[0].id;
  await api.fetch(new Request(`http://app/api/assignments/${id}/note`, { method: 'PUT', body: JSON.stringify({ body: 'version A' }) }));
  const exp = await get('/api/notes/export');
  assert.equal(exp.notes.length, 1);
  assert.equal(exp.notes[0].devoir, (await get(`/api/assignments/${id}`)).name);
  await api.fetch(new Request(`http://app/api/assignments/${id}/note`, { method: 'PUT', body: JSON.stringify({ body: '' }) }));
  const old = { ...exp, notes: [{ ...exp.notes[0], updated_at: 1 }] };
  const r = await post('/api/notes/import', old);
  assert.deepEqual(r, { added: 0, replaced: 0, kept: 1, aliases: 0, tasks: 0 }, 'une note locale plus récente (vide) est gardée');
  const newer = { ...exp, notes: [{ ...exp.notes[0], body: 'version B', updated_at: Math.floor(Date.now() / 1000) + 10 }] };
  assert.deepEqual(await post('/api/notes/import', newer), { added: 0, replaced: 1, kept: 0, aliases: 0, tasks: 0 });
  assert.equal((await get(`/api/assignments/${id}`)).note, 'version B');
  const bad = await api.fetch(new Request('http://app/api/notes/import', { method: 'POST', body: '{"pas":"ça"}' }));
  assert.equal(bad.status, 400);
});

test('étape 4 : rappels programmés d\'après la base, refaits à chaque synchro', async () => {
  const calls = [];
  await connect();
  rt.notify = { cancel: async (ids) => calls.push(['cancel', ids.length]), schedule: async (l) => calls.push(['schedule', l.length]), show: async (l) => calls.push(['show', l.length]) };
  await api.fetch(new Request('http://app/api/settings/ical', { method: 'PUT', body: JSON.stringify({ url: `${SITE}/cal/ical/G1-FICTIF/schedule.ics` }) }));
  await runSync('test');
  const now = Math.floor(Date.now() / 1000);
  const plan = await planReminders(now);
  assert.ok(plan.length > 0 && plan.length <= 64);
  assert.ok(plan.every((r) => r.at > now), 'aucun rappel dans le passé');
  assert.ok(plan.some((r) => /^À rendre demain/.test(r.title)), 'seuil 1 jour présent');
  assert.equal(new Set(plan.map((r) => r.id)).size, plan.length, 'identifiants uniques');
  assert.ok(calls.some(([k, n]) => k === 'schedule' && n === plan.length), JSON.stringify(calls));
  assert.ok(!calls.some(([k, n]) => k === 'show' && n > 0), 'première synchro : pas d\'alerte « nouveau »');
  // Réglage : seulement 3 h avant, DS désactivés.
  await api.fetch(new Request('http://app/api/notif-prefs', { method: 'PUT', body: JSON.stringify({ assign: ['3h'], exam: [] }) }));
  const p2 = await planReminders(now);
  assert.ok(p2.length > 0 && p2.every((r) => /dans 3 heures/.test(r.title)), JSON.stringify(p2.map((r) => r.title)));
  // Devoir rendu : plus de rappel pour lui.
  const target = p2[0].route.split('/').pop();
  await rt.db.run("UPDATE submissions SET status = 'submitted' WHERE assign_id = ?", Number(target));
  assert.ok(!(await planReminders(now)).some((r) => r.route === `#/a/${target}`));
  assert.equal(notifId('x'), notifId('x'));
  rt.notify = null;
});

test('étape 4 : nouveau devoir signalé une seule fois', async () => {
  await connect(); await runSync('test');
  await rt.db.run("DELETE FROM notif_log WHERE key = 'new:1010'");
  const r1 = await refreshReminders();
  assert.equal(r1.shown.filter((n) => n.title === 'Nouveau devoir').length, 1);
  const r2 = await refreshReminders();
  assert.equal(r2.shown.length, 0);
});

test('note d\'un devoir : fiche, fichiers connus hors ligne, une alerte « Devoir noté » sans la note, bulletin laissé au natif', async () => {
  await send('/api/token/login', { keep: true });
  await runSync('test');
  await refreshReminders();
  mock.state.feedback.set(1010, { grade: '14,00 / 20,00', comment: '<p>Bien</p>', files: true });
  mock.state.extraGrade = true;
  await rt.db.run('UPDATE submissions SET synced_at = 0');
  await runSync('test');
  const d = await get('/api/assignments/1010');
  assert.equal(d.feedback.grade, '14,00 / 20,00');
  assert.deepEqual(d.feedback.files.map((f) => [f.name, f.offline]), [['corrige.pdf', null], ['annote.pdf', null]]);
  const fb = JSON.parse((await rt.db.get('SELECT feedback_json FROM submissions WHERE assign_id = 1010')).feedback_json);
  assert.deepEqual((await knownFiles()).get(fb.files[0].url).assign_id, 1010);
  // Les nouveautés montrées par la synchro elle-même sont relues dans le journal : une réservation par note.
  assert.equal((await rt.db.all("SELECT key FROM notif_log WHERE key = 'grade:1010:0'")).length, 1);
  assert.equal((await rt.db.all("SELECT key FROM notif_log WHERE key LIKE 'note:%'")).length, 0);
});

test('note d\'un devoir : l\'alerte du téléphone', async () => {
  await connect(); await runSync('test'); await refreshReminders();
  const shown = [];
  rt.notify = { cancel: async () => {}, schedule: async () => {}, show: async (items) => shown.push(...items) };
  mock.state.feedback.set(1010, { grade: '14,00 / 20,00' });
  await rt.db.run('UPDATE submissions SET synced_at = 0');
  await runSync('test');
  await refreshReminders();
  rt.notify = null;
  assert.deepEqual(shown.map((n) => [n.title, n.route]), [['Devoir noté', '#/a/1010']]);
  assert.match(shown[0].body, /^Devoir 1\.0 · /);
});

test('absences : rangées avec le bulletin, alerte appli ouverte une seule fois, effacées avec « Oublier »', async () => {
  await send('/api/token/login', { keep: true });
  await runSync('test');
  const g = await get('/api/grades');
  assert.deepEqual(g.bulletin.absences.list.map((a) => [a.statut, a.justifie]), [['absent', false], ['retard', false], ['absent', true]]);
  const shown = [];
  rt.notify = { cancel: async () => {}, schedule: async () => {}, show: async (items) => shown.push(...items) };
  await refreshReminders();
  assert.equal(shown.filter((n) => /justifier/.test(n.title)).length, 0, 'première lecture : rien');
  mock.state.extraAbsence = 1;
  await runSync('test');
  await refreshReminders();
  rt.notify = null;
  assert.deepEqual(shown.filter((n) => /justifier/.test(n.title)).map((n) => [n.title, n.body, n.route]), [['Nouvelle absence à justifier', 'ven. 18 déc., 14h – 16h', '#/grades']]);
  await api.fetch(new Request('http://app/api/credentials', { method: 'DELETE' }));
  assert.equal((await rt.db.all('SELECT * FROM scodoc')).length, 0);
  assert.equal((await rt.db.all("SELECT * FROM meta WHERE key LIKE 'absences_%'")).length, 0);
});

// Fichier « choisi » par l'utilisateur : copié dans le dossier de l'appli, comme le ferait le sélecteur natif.
// Le chemin ne reprend pas le nom choisi (comme le sélecteur natif) : un nom long ou piégé reste un nom, pas un chemin.
let picked = 0;
async function pick(id, name, text = 'mon travail') {
  const path = `depots/${id}/${Date.now()}-${picked++}.bin`;
  await mkdir(join(root, `depots/${id}`), { recursive: true });
  await writeFile(join(root, path), text);
  return { path, name, size: Buffer.byteLength(text) };
}
const req = async (method, path, b) => { const r = await api.fetch(new Request(`http://app${path}`, { method, body: b === undefined ? undefined : JSON.stringify(b) })); return { status: r.status, ...(await r.json()) }; };

test('étape 5 : dépôt préparé hors ligne, envoyé sur demande, vérifié', async () => {
  await connect(); await runSync('test');
  const id = 1010;
  // Préparation sans réseau.
  const net0 = rt.net;
  net0.net.connected = false;
  rt.net = { ...net0, ws: async () => { throw Object.assign(new Error('x'), { code: 'network' }); } };
  const prepared = await req('POST', `/api/assignments/${id}/deposit/files`, { files: [await pick(id, 'rapport.pdf')] });
  assert.equal(prepared.pending.files.length, 1);
  assert.ok((await get('/api/overview')).assignments.find((a) => a.id === id).pending, 'marqué « pas encore rendu »');
  assert.ok((await planReminders()).some((r) => /^PAS ENCORE RENDU/.test(r.title)), 'rappel avant échéance');
  const offline = await req('POST', `/api/assignments/${id}/deposit/check`);
  assert.equal(offline.status, 502, 'hors ligne : rien ne part');
  // Retour du réseau : rien n'est envoyé tout seul.
  rt.net = net0; net0.net.connected = true;
  await runSync('retour');
  assert.equal(mock.state.saved.length, 0, 'aucun envoi automatique');
  const check = await req('POST', `/api/assignments/${id}/deposit/check`);
  assert.equal(check.conflict, false);
  const sent = await req('POST', `/api/assignments/${id}/deposit/send`, { seen: check.server.map((f) => f.name) });
  assert.equal(sent.ok, true, JSON.stringify(sent));
  assert.deepEqual(sent.actual.map((f) => f.name), ['rapport.pdf']);
  assert.equal((await req('GET', `/api/assignments/${id}/deposit`)).pending, null, 'dépôt préparé effacé après vérification');
  assert.equal(await rt.net.fileExists(prepared.pending.files[0].path ?? 'x'), false);
});

test('étape 5 : fichiers gardés renvoyés (Moodle remplace toute la zone)', async () => {
  await connect(); await runSync('test');
  const id = 1020;
  await mockFetch(`${SITE}/__setsub?assign=${id}&files=ancien.pdf`);
  await runSync('test');
  await req('POST', `/api/assignments/${id}/deposit/files`, { files: [await pick(id, 'nouveau.pdf')] });
  const check = await req('POST', `/api/assignments/${id}/deposit/check`);
  assert.deepEqual(check.final.sort(), ['ancien.pdf', 'nouveau.pdf']);
  const { download } = rt.net, avant = mock.state.saved.length;
  rt.net.download = async (...a) => { await download(...a); return { size: 5 }; };
  assert.match(JSON.stringify(await req('POST', `/api/assignments/${id}/deposit/send`, { seen: ['ancien.pdf'] })), /pas pu être relu en entier/);
  assert.equal(mock.state.saved.length, avant, 'fichier gardé mal relu : rien envoyé');
  rt.net.download = download;
  const sent = await req('POST', `/api/assignments/${id}/deposit/send`, { seen: ['ancien.pdf'] });
  assert.equal(sent.ok, true, JSON.stringify(sent));
  assert.deepEqual(mock.state.saved.at(-1).files.map((f) => f.name).sort(), ['ancien.pdf', 'nouveau.pdf']);
});

test('devoir d\'équipe rendu par un camarade : rendu, fichiers du groupe, pas en retard', async () => {
  const id = 1010;
  await mockFetch(`${SITE}/__assignopts?assign=${id}&team=1`);
  await mockFetch(`${SITE}/__setsub?assign=${id}&files=compte-rendu.pdf`);
  await connect(); await runSync('test');
  const a = await req('GET', `/api/assignments/${id}`);
  assert.equal(a.state, 'rendu', JSON.stringify(a.submission));
  assert.deepEqual(a.submission.files.map((f) => f.name), ['compte-rendu.pdf']);
  const ev = (await (await api.fetch(new Request('http://app/api/calendar'))).json()).find((e) => e.assignmentId === id);
  assert.equal(ev?.done, true, JSON.stringify(ev));
  assert.equal(ev.overdue, false);
});

test('devoir d\'équipe : dépôt envoyé puis vérifié sur la remise du groupe', async () => {
  const id = 1011;
  await mockFetch(`${SITE}/__assignopts?assign=${id}&team=1`);
  await connect(); await runSync('test');
  await req('POST', `/api/assignments/${id}/deposit/files`, { files: [await pick(id, 'equipe.pdf')] });
  const sent = await req('POST', `/api/assignments/${id}/deposit/send`, { seen: [] });
  assert.equal(sent.ok, true, JSON.stringify(sent));
  assert.deepEqual(sent.actual.map((f) => f.name), ['equipe.pdf']);
});

test('texte en ligne activé : dépôt de fichiers accepté, texte déjà rendu conservé', async () => {
  const id = 1021;
  await mockFetch(`${SITE}/__assignopts?assign=${id}&text=1`);
  await mockFetch(`${SITE}/__setsub?assign=${id}&files=ancien.pdf&text=${encodeURIComponent('<p>Ma réponse</p>')}`);
  await connect(); await runSync('test');
  await req('POST', `/api/assignments/${id}/deposit/files`, { files: [await pick(id, 'nouveau.pdf')] });
  const sent = await req('POST', `/api/assignments/${id}/deposit/send`, { seen: ['ancien.pdf'] });
  assert.equal(sent.ok, true, JSON.stringify(sent));
  assert.equal(mock.state.saved.at(-1).text, '<p>Ma réponse</p>');
});

// Dépôt déjà fait, dont l'utilisateur retire tous les fichiers ; `opts` : options du faux eCampus.
async function withdrawAll(id, { opts = '', text = '' } = {}) {
  if (opts) await mockFetch(`${SITE}/__assignopts?assign=${id}&${opts}`);
  await mockFetch(`${SITE}/__setsub?assign=${id}&files=a.pdf,b.pdf&text=${encodeURIComponent(text)}`);
  await connect(); await runSync('test');
  const prepared = await req('PUT', `/api/assignments/${id}/deposit`, { keep: [] });
  assert.deepEqual(prepared.pending.keep, []);
  const check = await req('POST', `/api/assignments/${id}/deposit/check`);
  return { check, send: (more = {}) => req('POST', `/api/assignments/${id}/deposit/send`, { seen: check.server.map((f) => f.name), withdraw: check.withdraw, keepsText: check.keepsText, ...more }) };
}
const onServer = (id) => mock.state.saved.filter((s) => s.assign === id).at(-1);

test('retirer tous les fichiers : remise effacée sur eCampus, devoir de nouveau « non rendu »', async () => {
  const id = 1010;
  const { check, send } = await withdrawAll(id);
  assert.deepEqual(check.problems, []);
  assert.deepEqual([check.withdraw, check.keepsText], [true, false]);
  assert.equal(onServer(id).files.length, 2, 'rien ne part avant la confirmation');
  const sent = await send();
  assert.equal(sent.ok, true, JSON.stringify(sent));
  assert.deepEqual(sent.actual, []);
  assert.equal(onServer(id).removed, true);
  const a = await req('GET', `/api/assignments/${id}`);
  assert.deepEqual([a.state, a.submission.files], ['non_rendu', []]);
  assert.equal((await req('GET', `/api/assignments/${id}/deposit`)).pending, null);
});

test('retirer tous les fichiers d\'un devoir qui a aussi un texte : le texte reste rendu', async () => {
  const id = 1021;
  const { check, send } = await withdrawAll(id, { opts: 'text=1', text: '<p>Ma réponse</p>' });
  assert.equal(check.keepsText, true);
  const sent = await send();
  assert.equal(sent.ok, true, JSON.stringify(sent));
  assert.deepEqual([onServer(id).files, onServer(id).text, onServer(id).removed], [[], '<p>Ma réponse</p>', undefined]);
  assert.equal((await req('GET', `/api/assignments/${id}`)).state, 'rendu');
});

test('retirer tous les fichiers, texte en ligne activé mais vide : remise effacée', async () => {
  const id = 1021;
  const { check, send } = await withdrawAll(id, { opts: 'text=1', text: '<p>&nbsp;</p>' });
  assert.equal(check.keepsText, false);
  assert.equal((await send()).ok, true);
  assert.equal(onServer(id).removed, true);
});

test('retirer tous les fichiers d\'une équipe : refusé avant l\'envoi, renvoyé vers eCampus', async () => {
  const id = 1010;
  const { check, send } = await withdrawAll(id, { opts: 'team=1' });
  assert.match(check.problems.join(' '), /équipe.*eCampus/);
  assert.equal((await send()).status, 400);
  assert.equal(onServer(id).files.length, 2);
});

test('retirer tous les fichiers, refusé par eCampus : expliqué, rien d\'effacé, préparation gardée', async () => {
  const id = 1010;
  const { send } = await withdrawAll(id);
  mock.state.noRemove = true;
  const sent = await send();
  assert.equal(sent.status, 422);
  assert.match(sent.error, /depuis le site d'eCampus/);
  assert.equal(onServer(id).files.length, 2);
  assert.ok((await req('GET', `/api/assignments/${id}/deposit`)).pending);
});

// Passe par `hook` les appels web service : hook(fonction, suite) rend la réponse, ou lève l'erreur voulue.
function spyWs(hook) {
  const { ws } = rt.net;
  rt.net.ws = (site, fn, ...rest) => hook(fn, () => ws(site, fn, ...rest));
  return () => { rt.net.ws = ws; };
}
const cut = (code = 'network') => { throw Object.assign(new Error('coupé'), { code }); };

test('fichier ajouté sur le site juste avant le retrait : refusé, rien d\'effacé', async () => {
  for (const [id, opts, text, last] of [[1010, '', '', 'core_webservice_get_site_info'], [1021, 'text=1', '<p>Ma réponse</p>', 'core_files_get_unused_draft_itemid']]) {
    const { send } = await withdrawAll(id, { opts, text });
    const restore = spyWs(async (fn, next) => { const out = await next(); if (fn === last) await mockFetch(`${SITE}/__setsub?assign=${id}&files=a.pdf,b.pdf,c.pdf&text=${encodeURIComponent(text)}`); return out; });
    const sent = await send();
    restore();
    assert.equal(sent.status, 409, JSON.stringify(sent));
    assert.match(sent.error, /a changé sur eCampus/);
    assert.deepEqual(onServer(id).files.map((f) => f.name), ['a.pdf', 'b.pdf', 'c.pdf']);
  }
});

test('retrait impossible sans abîmer autre chose (module d\'un tiers, texte avec images) : dit avant de confirmer', async () => {
  const audio = await withdrawAll(1010, { opts: 'audio=1' });
  assert.match(audio.check.problems.join(' '), /autre chose.*eCampus/);
  assert.equal((await audio.send()).status, 400);
  assert.equal(onServer(1010).files.length, 2);
  const images = await withdrawAll(1021, { opts: 'text=1', text: `<p>Vu</p><img src="${SITE}/webservice/pluginfile.php/1/a.png">` });
  assert.match(images.check.problems.join(' '), /images.*eCampus/);
  assert.equal(onServer(1021).files.length, 2);
});

test('retrait : envoyé seulement si la confirmation montrait bien un retrait, et le même sort du texte', async () => {
  const id = 1010;
  const { send } = await withdrawAll(id);
  for (const more of [{ withdraw: undefined, keepsText: undefined }, { keepsText: true }]) assert.equal((await send(more)).status, 409);
  assert.equal(onServer(id).files.length, 2);
});

test('retrait fait mais réponse perdue : eCampus relu, retrait constaté', async () => {
  const id = 1010;
  const { send } = await withdrawAll(id);
  const restore = spyWs(async (fn, next) => { const out = await next(); return fn === 'mod_assign_remove_submission' ? cut() : out; });
  const sent = await send();
  restore();
  assert.equal(sent.ok, true, JSON.stringify(sent));
  assert.equal((await req('GET', `/api/assignments/${id}`)).state, 'non_rendu');
});

test('réponse perdue sans retrait : fichiers toujours là, dit ainsi', async () => {
  const id = 1010;
  const { send } = await withdrawAll(id);
  const restore = spyWs((fn, next) => (fn === 'mod_assign_remove_submission' ? cut() : next()));
  const sent = await send();
  restore();
  assert.equal(sent.status, 502);
  assert.match(sent.error, /toujours sur eCampus/);
  assert.equal((await req('GET', `/api/assignments/${id}/deposit`)).pending.state, 'erreur');
});

test('eCampus trop lent, fichiers encore là : le retrait peut aboutir plus tard, donc à vérifier', async () => {
  const id = 1010;
  const { send } = await withdrawAll(id);
  const restore = spyWs((fn, next) => (fn === 'mod_assign_remove_submission' ? cut('timeout') : next()));
  const sent = await send();
  restore();
  assert.match(sent.error, /peut encore aboutir/);
  assert.equal((await req('GET', `/api/assignments/${id}/deposit`)).pending.state, 'interrompu');
  const resumed = await req('POST', `/api/assignments/${id}/deposit/resume`);
  assert.equal(resumed.ok, false);
  assert.match((await req('GET', `/api/assignments/${id}/deposit`)).pending.error, /toujours sur eCampus/);
});

test('déconnexion : un retrait préparé est effacé du téléphone comme les autres dépôts', async () => {
  await withdrawAll(1010);
  await req('POST', '/api/assignments/1020/deposit/files', { files: [await pick(1020, 'a.pdf')] });
  await req('POST', '/api/auth/logout');
  assert.deepEqual([await rt.db.all('SELECT * FROM pending_deposits'), await rt.db.all('SELECT * FROM pending_files')], [[], []]);
});

test('réseau coupé pendant le retrait : issue inconnue, à vérifier ; la vérification hors ligne n\'affirme rien', async () => {
  const id = 1010;
  const { send } = await withdrawAll(id);
  let off = false;
  const restore = spyWs(async (fn, next) => { if (off) cut(); const out = await next(); if (fn === 'mod_assign_remove_submission') { off = true; cut(); } return out; });
  const sent = await send();
  assert.equal(sent.status, 502);
  assert.match(sent.error, /on ne sait pas/);
  const state = async () => (await req('GET', `/api/assignments/${id}/deposit`)).pending?.state;
  assert.equal(await state(), 'interrompu');
  const resumed = await req('POST', `/api/assignments/${id}/deposit/resume`);
  assert.equal(resumed.status, 502);
  assert.match(resumed.error, /Vérification impossible/);
  assert.equal(await state(), 'interrompu');
  restore();
  assert.equal((await req('POST', `/api/assignments/${id}/deposit/resume`)).ok, true);
  assert.equal(await state(), undefined);
  assert.equal((await req('GET', `/api/assignments/${id}`)).state, 'non_rendu');
});

test('retrait confirmé par eCampus mais pas relu : pas annoncé comme vérifié', async () => {
  const id = 1010;
  const { send } = await withdrawAll(id);
  let off = false;
  const restore = spyWs(async (fn, next) => { if (off) cut(); const out = await next(); if (fn === 'mod_assign_remove_submission') off = true; return out; });
  const sent = await send();
  restore();
  assert.deepEqual([sent.ok, sent.verified], [false, false]);
  assert.equal((await req('GET', `/api/assignments/${id}/deposit`)).pending.state, 'interrompu');
});

test('retrait préparé : aucun rappel « PAS ENCORE RENDU » ; retrait fait : rappels refaits, marque « fait » ôtée', async () => {
  const id = 1010;
  const { send } = await withdrawAll(id);
  await rt.db.run("INSERT INTO done_marks(kind, ref, done_at) VALUES('assign', ?, 1)", id);
  const plan = async () => (await planReminders()).filter((r) => r.assignId === id);
  assert.deepEqual(await plan(), []);
  assert.ok(!(await get('/api/overview')).assignments.find((a) => a.id === id).pending);
  let scheduled = null;
  rt.notify = { cancel: async () => {}, schedule: async (list) => { scheduled = list; }, show: async () => {} };
  assert.equal((await send()).ok, true);
  assert.equal((await req('GET', `/api/assignments/${id}`)).state, 'non_rendu');
  assert.ok(scheduled?.some((r) => r.assignId === id && !r.pending), JSON.stringify(scheduled?.length));
});

test('retrait d\'un devoir déjà noté : dit avant de confirmer', async () => {
  const id = 1010;
  assert.equal((await withdrawAll(id)).check.graded, false);
  mock.state.feedback.set(id, { grade: '14,00 / 20,00' });
  await req('DELETE', `/api/assignments/${id}/deposit`);
  assert.equal((await withdrawAll(id)).check.graded, true);
});

test('dépôt préparé sans aucun fichier, rien sur eCampus : rien à envoyer', async () => {
  const id = 1010;
  await connect(); await runSync('test');
  const added = await req('POST', `/api/assignments/${id}/deposit/files`, { files: [await pick(id, 'a.pdf')] });
  await req('DELETE', `/api/assignments/${id}/deposit/files/${added.pending.files[0].id}`);
  const check = await req('POST', `/api/assignments/${id}/deposit/check`);
  assert.equal(check.withdraw, false);
  assert.match(check.problems.join(' '), /au moins un fichier/);
});

test('étape 5 : conflit (dépôt modifié ailleurs) signalé, confirmation demandée', async () => {
  await connect(); await runSync('test');
  const id = 1030;
  await req('POST', `/api/assignments/${id}/deposit/files`, { files: [await pick(id, 'v1.pdf')] });
  await mockFetch(`${SITE}/__setsub?assign=${id}&files=fait-sur-le-site.pdf`);
  await runSync('test');
  assert.equal((await req('GET', `/api/assignments/${id}/deposit`)).pending.changed, true, 'changement vu à la synchro');
  const before = mock.state.saved.length;
  const refused = await req('POST', `/api/assignments/${id}/deposit/send`, { seen: [] });
  assert.equal(refused.status, 409);
  assert.equal(refused.conflict, true);
  assert.equal(mock.state.saved.length, before, 'rien envoyé');
  // L'utilisateur a revu : il garde le fichier du site et ajoute le sien.
  await req('PUT', `/api/assignments/${id}/deposit`, { keep: ['fait-sur-le-site.pdf'] });
  const ok = await req('POST', `/api/assignments/${id}/deposit/send`, { seen: ['fait-sur-le-site.pdf'] });
  assert.equal(ok.ok, true, JSON.stringify(ok));
});

test('étape 5 : appli tuée pendant l\'envoi, reprise vérifiée contre eCampus', async () => {
  await connect(); await runSync('test');
  const id = 1040;
  await req('POST', `/api/assignments/${id}/deposit/files`, { files: [await pick(id, 'tp.pdf')] });
  const check = await req('POST', `/api/assignments/${id}/deposit/check`);
  // L'envoi « meurt » au premier fichier (processus tué).
  const net = rt.net;
  rt.net = { ...net, upload: () => new Promise(() => {}) };
  const sendP = sendDepositViaApi(id, check);
  await new Promise((r) => setTimeout(r, 50));
  // Nouveau processus : module de dépôt rechargé, même base.
  rt.net = net;
  const fresh = await import(`../local/deposit.mjs?redemarrage=${Date.now()}`);
  assert.equal((await fresh.getDeposit(id)).pending.state, 'interrompu');
  const r = await fresh.resumeInterrupted(id);
  assert.equal(r.ok, false, 'rien sur eCampus : pas marqué rendu');
  const after = await fresh.getDeposit(id);
  assert.equal(after.pending.state, 'pret');
  assert.match(after.pending.error, /interrompu/);
  sendP.catch(() => {});
});
async function sendDepositViaApi(id, check) { return api.fetch(new Request(`http://app/api/assignments/${id}/deposit/send`, { method: 'POST', body: JSON.stringify({ seen: check.server.map((f) => f.name) }) })); }

test('étape 5 : règles du devoir (types, taille, nombre)', async () => {
  await connect(); await runSync('test');
  const id = 1050;
  await req('POST', `/api/assignments/${id}/deposit/files`, { files: [await pick(id, 'photo.jpg')] });
  const check = await req('POST', `/api/assignments/${id}/deposit/check`);
  assert.ok(check.problems.some((p) => /type refusé/.test(p)), JSON.stringify(check.problems));
  const r = await req('POST', `/api/assignments/${id}/deposit/send`, { seen: check.server.map((f) => f.name) });
  assert.equal(r.status, 400);
});

test('étape 5 : un fichier apparu sur eCampus après la préparation est gardé par défaut', async () => {
  await connect(); await runSync('test');
  const id = 1060;
  await req('POST', `/api/assignments/${id}/deposit/files`, { files: [await pick(id, 'mien.pdf')] });
  await mockFetch(`${SITE}/__setsub?assign=${id}&files=depuis-le-site.pdf`);
  const check = await req('POST', `/api/assignments/${id}/deposit/check`);
  assert.equal(check.conflict, true);
  assert.deepEqual(check.added, ['depuis-le-site.pdf']);
  assert.deepEqual(check.removed, []);
  assert.deepEqual(check.final.sort(), ['depuis-le-site.pdf', 'mien.pdf']);
  const sent = await req('POST', `/api/assignments/${id}/deposit/send`, { seen: ['depuis-le-site.pdf'] });
  assert.equal(sent.ok, true, JSON.stringify(sent));
  assert.deepEqual(mock.state.saved.at(-1).files.map((f) => f.name).sort(), ['depuis-le-site.pdf', 'mien.pdf'], 'rien de retiré sans le vouloir');
});

test('chasse : noms de fichiers nettoyés comme Moodle dès la préparation, dépôt vérifié sans écart', async () => {
  await connect(); await runSync('test');
  const id = 1011;
  const names = ["Capture d'écran.pdf", 'Capture d’écran 2.pdf', 'rapport "final".pdf'];
  const prepared = await req('POST', `/api/assignments/${id}/deposit/files`, { files: await Promise.all(names.map((n) => pick(id, n))) });
  assert.deepEqual(prepared.pending.files.map((f) => f.name), ['Capture décran.pdf', 'Capture d’écran 2.pdf', 'rapport final.pdf'], 'nom final affiché');
  assert.deepEqual(prepared.renamed, [{ from: "Capture d'écran.pdf", to: 'Capture décran.pdf' }, { from: 'rapport "final".pdf', to: 'rapport final.pdf' }]);
  const check = await req('POST', `/api/assignments/${id}/deposit/check`);
  const sent = await req('POST', `/api/assignments/${id}/deposit/send`, { seen: check.server.map((f) => f.name) });
  assert.equal(sent.ok, true, JSON.stringify(sent));
  assert.equal((await req('GET', `/api/assignments/${id}/deposit`)).pending, null, 'rendu, pas « écart »');
});

test('chasse : noms piégés (vide, deux-points, très long, emoji, doublons après nettoyage)', async () => {
  await connect(); await runSync('test');
  const id = 1012;
  const long = `${'é'.repeat(300)}.pdf`;
  const prepared = await req('POST', `/api/assignments/${id}/deposit/files`, { files: await Promise.all([':::.pdf', '"<>|', 'TP:1.pdf', 'TP1.pdf', long, 'cours 📚 été.pdf', 'dossier/sous.pdf'].map((n) => pick(id, n).then((f) => ({ ...f, name: n })))) });
  const got = prepared.pending.files.map((f) => f.name);
  assert.equal(got[0], '.pdf');
  assert.equal(got[1], 'fichier', 'nom vide remplacé');
  assert.equal(got[2], 'TP1.pdf');
  assert.equal(got[3], 'TP1 (2).pdf', 'doublon après nettoyage renommé');
  assert.ok([...got[4]].length <= 255 && got[4].endsWith('.pdf') && !/[\uD800-\uDFFF]/.test(got[4].replace(/[\uD800-\uDBFF][\uDC00-\uDFFF]/g, '')), `nom long tronqué en gardant l'extension : ${got[4].length}`);
  assert.equal(got[5], 'cours 📚 été.pdf', 'emoji et accents gardés');
  assert.equal(got[6], 'sous.pdf', 'chemin retiré comme le fait PHP');
});

test('chasse : un fichier ajouté qui porte le nom d\'un fichier déjà sur eCampus le remplace', async () => {
  await connect(); await runSync('test');
  const id = 1021;
  await mockFetch(`${SITE}/__setsub?assign=${id}&files=rapport.pdf,annexe.pdf`);
  await runSync('test');
  const prepared = await req('POST', `/api/assignments/${id}/deposit/files`, { files: [await pick(id, 'rapport.pdf', 'version 2')] });
  assert.deepEqual(prepared.pending.keep, ['annexe.pdf'], 'ancienne version retirée de la liste à garder');
  const check = await req('POST', `/api/assignments/${id}/deposit/check`);
  assert.deepEqual(check.problems, []);
  assert.deepEqual(check.removed, ['rapport.pdf']);
  const sent = await req('POST', `/api/assignments/${id}/deposit/send`, { seen: check.server.map((f) => f.name) });
  assert.equal(sent.ok, true, JSON.stringify(sent));
  const saved = mock.state.saved.at(-1).files;
  assert.deepEqual(saved.map((f) => f.name).sort(), ['annexe.pdf', 'rapport.pdf']);
  assert.equal(new TextDecoder().decode(saved.find((f) => f.name === 'rapport.pdf').bytes), 'version 2');
});

test('chasse : types autorisés comme Moodle (groupes, types MIME, extensions sans point)', () => {
  const ok = [['Capture.png', 'image'], ['photo.JPG', 'image'], ['a.jpeg', 'web_image'], ['cours.pdf', 'document'], ['x.pdf', '.pdf .zip'],
    ['x.zip', '.pdf,.zip'], ['x.pdf', 'pdf'], ['x.pdf', '*.pdf'], ['x.pdf', 'application/pdf'], ['x.tar.gz', '.gz'], ['x.odt', 'document;image'],
    ['tout.bin', ''], ['tout.bin', '*'], ['x.png ', 'image'], ['x.docx', 'document, .png']];
  const no = [['photo.heic', 'image'], ['notes.txt', 'document'], ['x.pdf', 'image'], ['pdf', '.pdf'], ['x.pdf.exe', '.pdf'], ['x.png', 'web_video']];
  for (const [n, t] of ok) assert.equal(typeAllowed(n, t), true, `${n} / ${t}`);
  for (const [n, t] of no) assert.equal(typeAllowed(n, t), false, `${n} / ${t}`);
});

test('chasse : devoir « images seulement » : capture .png et .jpg acceptées, PDF refusé avant l\'envoi', async () => {
  await connect(); await runSync('test');
  const id = 1031;
  await req('POST', `/api/assignments/${id}/deposit/files`, { files: [await pick(id, 'Capture.png'), await pick(id, 'photo.jpg')] });
  let check = await req('POST', `/api/assignments/${id}/deposit/check`);
  assert.deepEqual(check.problems, [], JSON.stringify(check.problems));
  const sent = await req('POST', `/api/assignments/${id}/deposit/send`, { seen: check.server.map((f) => f.name) });
  assert.equal(sent.ok, true, JSON.stringify(sent));
  await req('POST', `/api/assignments/${id}/deposit/files`, { files: [await pick(id, 'rapport.pdf')] });
  check = await req('POST', `/api/assignments/${id}/deposit/check`);
  assert.ok(check.problems.some((p) => /rapport\.pdf.*type refusé/.test(p)), JSON.stringify(check.problems));
});

test('chasse : un fichier gardé au nom long (accepté par Moodle) ne bloque pas les envois suivants', async () => {
  await connect(); await runSync('test');
  const id = 1022;
  const long = `${'rapport-tres-detaille-'.repeat(11).slice(0, 240)}.pdf`;
  await mockFetch(`${SITE}/__setsub?assign=${id}&files=${encodeURIComponent(long)}`);
  await runSync('test');
  await req('POST', `/api/assignments/${id}/deposit/files`, { files: [await pick(id, 'ajout.pdf')] });
  const check = await req('POST', `/api/assignments/${id}/deposit/check`);
  const sent = await req('POST', `/api/assignments/${id}/deposit/send`, { seen: check.server.map((f) => f.name) });
  assert.equal(sent.ok, true, JSON.stringify(sent).slice(0, 300));
  assert.deepEqual(mock.state.saved.at(-1).files.map((f) => f.name).sort(), ['ajout.pdf', long]);
});

test('chasse : heures de l\'emploi du temps justes autour des changements d\'heure (Europe/Paris)', () => {
  const at = (local) => parseIcs(`BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nUID:x\r\nDTSTART:${local}\r\nDTEND:${local}\r\nSUMMARY:x\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n`)[0].start;
  const iso = (t) => new Date(t * 1000).toISOString().slice(0, 16);
  // Passage à l'heure d'hiver le 25/10/2026 à 03:00 (UTC+2) -> 02:00 (UTC+1) ; à l'heure d'été le 29/03/2026 à 02:00 -> 03:00.
  assert.equal(iso(at('20261025T013000')), '2026-10-24T23:30');
  assert.equal(iso(at('20261025T033000')), '2026-10-25T02:30');
  assert.equal(iso(at('20261025T120000')), '2026-10-25T11:00');
  assert.equal(iso(at('20260329T013000')), '2026-03-29T00:30');
  assert.equal(iso(at('20260329T033000')), '2026-03-29T01:30');
  assert.equal(iso(at('20260329T100000')), '2026-03-29T08:00');
  // Toutes les demi-heures de l'année (sauf l'heure qui n'existe pas en mars) : relues en heure de Paris, identiques.
  const paris = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
  for (let t = Date.UTC(2026, 0, 1); t < Date.UTC(2027, 0, 1); t += 1800e3) {
    const local = paris.format(new Date(t));
    const stamp = local.replace(/[-: ]/g, '').replace(/^(\d{8})(\d{4})$/, '$1T$200');
    assert.equal(paris.format(new Date(at(stamp) * 1000)), local, `${local}`);
  }
});

test('chasse : un envoi raté s\'explique en français (session expirée, réseau, délai), sans code technique', async () => {
  await connect(); await runSync('test');
  const id = 1032;
  const net = rt.net;
  for (const [code, attendu] of [['notoken', /session eCampus a expiré.*reconnecte-toi/i], ['network', /réseau/], ['timeout', /trop de temps|délai/], ['http', /refusé par eCampus/]]) {
    await req('DELETE', `/api/assignments/${id}/deposit`);
    await req('POST', `/api/assignments/${id}/deposit/files`, { files: [await pick(id, 'tp.pdf')] });
    const check = await req('POST', `/api/assignments/${id}/deposit/check`);
    rt.net = { ...net, upload: async () => { throw Object.assign(new Error('x'), { code }); } };
    const r = await req('POST', `/api/assignments/${id}/deposit/send`, { seen: check.server.map((f) => f.name) });
    rt.net = net;
    assert.match(r.error, attendu, `${code} : ${r.error}`);
    assert.doesNotMatch(r.error, /\b(notoken|network|timeout|http)\b/, `${code} : ${r.error}`);
    assert.match(r.error, /dépôt préparé est conservé/);
  }
});

test('chasse : état de dépôt inconnu (pas encore relu) : ni « fermé » à l\'écran, ni préparation bloquée', async () => {
  await connect(); await runSync('test');
  const id = 1010;
  await rt.db.run('DELETE FROM submissions WHERE assign_id = ?', id);
  const d = await get(`/api/assignments/${id}`);
  assert.equal(d.submission.canEdit, null, 'inconnu, pas fermé');
  const prepared = await req('POST', `/api/assignments/${id}/deposit/files`, { files: [await pick(id, 'hors-ligne.pdf')] });
  assert.equal(prepared.pending.files.length, 1);
  await rt.db.run("INSERT INTO submissions(assign_id, status, can_edit, files_json, synced_at) VALUES(?, 'submitted', 0, '[]', 0)", id);
  assert.equal((await get(`/api/assignments/${id}`)).submission.canEdit, false, 'fermé quand eCampus le dit');
});

test('chasse : session expirée à la relecture avant l\'envoi : quoi faire, dit en français', async () => {
  await connect(); await runSync('test');
  const id = 1030;
  await req('POST', `/api/assignments/${id}/deposit/files`, { files: [await pick(id, 'tp.pdf')] });
  await mockFetch(`${SITE}/__rotate`);
  const r = await req('POST', `/api/assignments/${id}/deposit/check`);
  assert.equal(r.status, 502);
  assert.match(r.error, /session eCampus a expiré.*reconnecte-toi/i, r.error);
  assert.match(r.error, /dépôt préparé est conservé/, r.error);
});

// ---- Audit : charges hostiles venues d'eCampus ou d'un fichier de notes ----
const PAYLOADS = [
  '<script>window.__pwned=1</script>', '<img src=x onerror="window.__pwned=1">', '<svg onload="window.__pwned=1"><circle/></svg>',
  '<a href="javascript:window.__pwned=1">clic</a>', '<a href="JaVaScRiPt:alert(1)">x</a>', '<a href="intent://evil#Intent;scheme=http;end">x</a>',
  '<iframe src="https://evil.example" srcdoc="<script>1</script>"></iframe>', '<p style="background:url(javascript:alert(1))">x</p>',
  '<a href="data:text/html,<script>1</script>">x</a>', '<img src="data:image/svg+xml,<svg onload=alert(1)>">', '<object data="x"></object>',
  '<form action="https://evil.example"><input name=a></form>', '<meta http-equiv="refresh" content="0;url=https://evil.example">',
  '<base href="https://evil.example/">', '<link rel=stylesheet href="https://evil.example/x.css">', '<math><mi xlink:href="javascript:1">x</mi></math>',
  '<a href="https://ok.example" onclick="window.__pwned=1">ok</a>', '<img src="https://tracker.example/pixel.gif">',
  '<p>&lt;img src=x onerror=1&gt;</p>', '<details open ontoggle="window.__pwned=1">x</details>', '<a href=" javascript:alert(1)">x</a>',
];
// Seules les vraies balises comptent : du texte échappé (« &lt;img onerror&gt; ») s'affiche tel quel et ne s'exécute pas.
const tagsOf = (html) => (html.match(/<[^>]*>/g) ?? []).join(' ');
test('audit : le nettoyage du HTML d\'eCampus retire tout ce qui peut s\'exécuter ou sortir', async () => {
  for (const p of PAYLOADS) {
    const out = tagsOf(cleanHtml(p));
    assert.doesNotMatch(out, /<script|<iframe|<object|<form|<meta|<base|<link|<svg|<math|srcdoc|\son\w+=/i, `${p} -> ${out}`);
    assert.doesNotMatch(out, /(href|src)="\s*(javascript|data|intent|vbscript):/i, `${p} -> ${out}`);
    assert.doesNotMatch(out, /style=/i, `${p} -> ${out}`);
    assert.doesNotMatch(out, /src="https?:/i, `image externe chargée : ${p} -> ${out}`);
  }
  assert.match(cleanHtml('<a href="https://ok.example">ok</a>'), /rel="noopener noreferrer"/);
});
test('audit : le Markdown des notes perso (fichier importé compris) ne produit aucun HTML actif', () => {
  for (const p of [...PAYLOADS, '[clic](javascript:alert(1))', '[x](https://a.example" onmouseover="alert(1))', '**<b>gras</b>**', '`<script>`', '- <img src=x onerror=1>']) {
    const out = tagsOf(markdown(p));
    assert.doesNotMatch(out, /<(script|img|svg|iframe|object|form|meta|base|link|math|details|b)\b/i, `${p} -> ${out}`);
    assert.doesNotMatch(out, /\son\w+=|href="(?!https?:\/\/)/i, `${p} -> ${out}`);
  }
});

// ---- Notes ScoDoc et identifiants gardés ----
const send = (path, payload, method = 'POST') => api.fetch(new Request(`http://app${path}`, { method, headers: { 'content-type': 'application/json' }, body: payload == null ? undefined : JSON.stringify(payload) }));

test('agenda : une échéance passée dont le devoir est inconnu (cours terminé, autre activité) n\'est pas en retard', async () => {
  await send('/api/token/login', {});
  await runSync('test');
  const past = Math.floor(Date.now() / 1000) - 86400 * 10;
  await rt.db.run('INSERT INTO calendar_events(id, name, timestart, course_id, kind, module, url) VALUES(?,?,?,?,?,?,?)',
    990001, 'A la fin du TP doit être rendu', past, 999, 'due', 'assign', `${SITE}/mod/assign/view.php?id=777001`);
  await rt.db.run('INSERT INTO calendar_events(id, name, timestart, course_id, kind, module, url) VALUES(?,?,?,?,?,?,?)',
    990002, 'Test fermé', past, 999, 'due', 'quiz', `${SITE}/mod/quiz/view.php?id=777002`);
  const cal = await get('/api/calendar');
  for (const id of [990001, 990002]) {
    const e = cal.find((x) => x.id === id);
    assert.ok(e, `échéance ${id} affichée`);
    assert.equal(e.overdue, false, `échéance ${id} pas en retard`);
  }
});

test('notes : la panne réseau affiche le nom de l\'exception, jamais un texte quelconque du natif', async () => {
  await send('/api/token/login', { keep: true });
  const real = rt.net.scodoc;
  rt.net.scodoc = async () => { throw Object.assign(new Error('x'), { code: 'network', detail: 'ConnectException' }); };
  await send('/api/grades/sync');
  assert.match((await get('/api/grades')).status.error, /injoignable.*\(ConnectException\)$/);
  rt.net.scodoc = async () => { throw Object.assign(new Error('x'), { code: 'network', detail: 'https://site/?ticket=ST-1' }); };
  await send('/api/grades/sync');
  assert.doesNotMatch((await get('/api/grades')).status.error, /ticket|https/);
  rt.net.scodoc = real;
});

test('emploi du temps : une coupure passagère est réessayée, une panne durable signalée', async () => {
  rt.env.ICAL_RETRY_MS = 0;
  await setMeta('ical_url', `${SITE}/cal/ical/G1-FICTIF/schedule.ics`);
  const real = rt.net.get;
  let calls = 0;
  rt.net.get = async (...a) => { if (!calls++) throw Object.assign(new Error('x'), { code: 'network' }); return real(...a); };
  assert.ok((await syncTimetable()).events > 0);
  assert.equal(calls, 2);
  assert.equal(await getMeta('ical_error'), '');
  rt.net.get = async () => { throw Object.assign(new Error('x'), { code: 'network', detail: 'ConnectException' }); };
  await assert.rejects(syncTimetable());
  assert.match(await getMeta('ical_error'), /ConnectException/);
  rt.net.get = real;
});

test('messages : affichés, masqués pour de bon, gardés après une déconnexion', async () => {
  rt.env.BROADCAST_URL = `${SITE}/__annonces`;
  mock.state.annonces = [{ id: 'panne-1', title: 'Panne', body: 'Texte', notify: true }, { id: 'expire', title: 'Vieux', until: '2020-01-01' },
    { id: 'piege', title: 'Piège', link: 'javascript:alert(1)' }, { id: 'MAUVAIS id', title: 'x' }];
  const t = Math.floor(Date.now() / 1000);
  assert.equal(await checkMessages(t), true);
  assert.deepEqual((await get('/api/overview')).messages.map((m) => m.id), ['panne-1']);
  assert.ok((await getMeta('broadcast_notified')).includes('panne-1'), 'vu en bandeau : pas de notification ensuite');
  assert.equal(await checkMessages(t + 3600), false, 'pas de relecture avant 6 h');
  assert.equal((await send('/api/messages/panne-1/dismiss')).status, 200);
  await send('/api/auth/logout');
  assert.equal(await checkMessages(t + 7 * 3600), true);
  assert.deepEqual((await get('/api/overview')).messages, []);
  rt.net.get = async () => { throw new Error('réseau'); };
  assert.equal(await checkMessages(t + 14 * 3600), false);
});

test('fichiers publiés : annonces.json valide, nouveautes.json décrit la version en cours', async () => {
  const read = async (f) => JSON.parse(await readFile(new URL(`../${f}`, import.meta.url), 'utf8'));
  const { messages } = await read('annonces.json');
  for (const m of messages) assert.deepEqual(cleanMessage(m), m, `message invalide : ${m?.id}`);
  assert.equal(new Set(messages.map((m) => m.id)).size, messages.length);
  const news = await read('nouveautes.json');
  assert.equal((await read('package.json')).version, VERSION);
  assert.equal((await read('package-lock.json')).version, VERSION);
  assert.match(await readFile(new URL('../android/app/build.gradle', import.meta.url), 'utf8'), new RegExp(`versionName "${VERSION.replaceAll('.', '\\.')}"`));
  assert.ok(newsFor(news, VERSION)?.length > 0, `nouveautes.json : rien pour ${VERSION}`);
});

test('build.gradle : versionCode calculé depuis versionName, avec la même formule que core/version.mjs', async () => {
  const gradle = await readFile(new URL('../android/app/build.gradle', import.meta.url), 'utf8');
  const poids = Object.fromEntries([...gradle.matchAll(/group\((\d)\)\.toInteger\(\) \* (\d+)/g)].map((m) => [m[1], Number(m[2])]));
  const poidsDe = (v) => versionCode(v) - versionCode('0.0.0');
  assert.deepEqual(poids, { 1: poidsDe('1.0.0'), 2: poidsDe('0.1.0'), 3: poidsDe('0.0.1') });
  assert.match(gradle, new RegExp(`\\?: '${versionCode('0.0.0')}'`), 'une stable se termine comme dans core/version.mjs');
  assert.doesNotMatch(gradle, /ecampusVersionCode'\) \?: '\d+'/, 'plus de numéro écrit à la main');
});

test('canal de mise à jour : stable par défaut, valeur vérifiée, gardé en base même après « Se déconnecter »', async () => {
  const put = (channel) => send('/api/update/channel', { channel }, 'PUT');
  const channel = async () => (await get('/api/update/channel')).channel;
  assert.equal(await channel(), 'stable');
  for (const bad of ['beta', '', null, 'http://exemple.test/']) assert.equal((await put(bad)).status, 400, String(bad));
  assert.equal(await channel(), 'stable');
  const r = await put('dev');
  assert.deepEqual([r.status, await r.json()], [200, { channel: 'dev' }]);
  assert.equal(await channel(), 'dev');
  await send('/api/auth/logout');
  assert.equal(await channel(), 'dev');
  await put('stable');
  assert.equal(await channel(), 'stable');
});

test('nouveautés après une mise à jour : une version dev montre celles de la version qu\'elle prépare', () => {
  const news = { '1.1.0': ['c'], '1.0.1': ['b'], '1.0.0': ['a'] };
  const shown = (version, seen) => newsToShow(news, version, seen).map(([v]) => v);
  assert.deepEqual(shown('1.0.1', '1.0.0'), ['1.0.1']);
  assert.deepEqual(shown('1.1.0', '1.0.0'), ['1.1.0', '1.0.1']);
  assert.deepEqual(shown('1.1.0-dev.1', '1.0.1'), ['1.1.0']);
  assert.deepEqual(shown('1.1.0-dev.2', '1.1.0-dev.1'), ['1.1.0'], 'la liste a pu s\'allonger');
  assert.deepEqual(shown('1.1.0', '1.1.0-dev.2'), ['1.1.0']);
  assert.deepEqual(shown('1.1.0', '1.1.0'), []);
  assert.deepEqual(shown('1.1.0-dev.2', '1.1.0-dev.2'), []);
  assert.deepEqual(shown('1.0.1', 'illisible'), ['1.0.1', '1.0.0'], 'valeur gardée illisible : tout ce qui précède');
  assert.deepEqual(shown('1.0.1', '1.1.0-dev.1'), [], 'jamais les nouveautés d\'une version plus haute que celle installée');
});

test('migration 5 : table du bulletin recréée, données gardées', async () => {
  const db = createDb(nodeDriver());
  for (const q of SCHEMA) await db.exec(q);
  for (const m of MIGRATIONS.filter((x) => x.version <= 4)) for (const q of m.up) await db.exec(q);
  await db.run("INSERT INTO meta (key, value) VALUES ('schema_version', '4')");
  await db.run("INSERT INTO course_alias (course_id, alias) VALUES (7, 'Réseaux')");
  await ensureSchema(db, MIGRATIONS.filter((x) => x.version <= 5));
  const tables = (await db.all("SELECT name FROM sqlite_master WHERE type = 'table'")).map((r) => r.name);
  assert.ok(tables.includes('scodoc'));
  assert.equal((await db.get("SELECT value FROM meta WHERE key = 'schema_version'")).value, '5');
  assert.equal((await db.get('SELECT alias FROM course_alias WHERE course_id = 7')).alias, 'Réseaux');
});

test('notes : connexion sans garder les identifiants, pas de bulletin ni de mot de passe gardé', async () => {
  assert.equal((await send('/api/token/login', {})).status, 200);
  await runSync('test');
  const g = await get('/api/grades');
  assert.equal(g.status.configured, false);
  assert.equal(g.bulletin, null);
  assert.equal((await get('/api/overview')).setup.creds.stored, false);
});

test('notes : identifiants gardés à la connexion, bulletin rangé sans état civil, lisible hors ligne', async () => {
  assert.equal((await send('/api/token/login', { keep: true })).status, 200);
  const ov = await get('/api/overview');
  assert.deepEqual(ov.setup.creds, { stored: true, blocked: false, user: 'etudiant' });
  assert.equal(ov.setup.notes, true);
  await runSync('test');
  const raw = (await rt.db.all('SELECT json FROM scodoc')).map((r) => r.json).join();
  assert.ok(!raw.includes('FICTIF-NOM') && !raw.includes('INE-FICTIF'), 'état civil retiré');
  rt.net.net.connected = false;
  const g = await get('/api/grades');
  assert.equal(g.status.configured, true);
  assert.equal(g.status.error, null);
  assert.equal(g.bulletin.moyenne, 13.5);
  // Simulateur : coefficients gardés au rangement, moyennes retrouvées sauf l'UE 1.3 du faux relevé.
  const s = simulate(g.bulletin);
  assert.deepEqual([s.ues['UE 1.1'].reason, s.ues['UE 1.2'].reason, s.general.reason], ['', '', '']);
  assert.match(s.ues['UE 1.3'].reason, /ne retrouve pas/);
  assert.ok(simulate(g.bulletin, { 'R101/1': 20 }).general.delta > 0);
  const m = g.bulletin.modules.find((x) => x.raw === 'R101');
  assert.equal(m.evaluations[0].note, 14);
  assert.equal(m.evaluations[0].min, 4.5);
  assert.equal(m.evaluations[0].max, 18);
  assert.deepEqual(m.evaluations[0].poids.map((p) => [p.titre, p.value]), [['Administrer les réseaux (fictif)', 1], ['Connecter les entreprises (fictif)', 0.5]]);
  assert.equal(m.moyenne, 14);
  assert.equal(m.computed, true);
  assert.deepEqual(g.semesters.map((x) => x.id), ['101']);
  assert.ok(!g.bulletin.modules.some((x) => x.fresh), 'première lecture : rien de nouveau');
  assert.equal(g.bulletin.modules.find((x) => x.raw === 'R102').evaluations[0].mark, 'Absent');
});

test('notes : une note publiée ensuite est « nouvelle » jusqu\'à ce que l\'écran Notes soit vu', async () => {
  await send('/api/token/login', { keep: true });
  await runSync('test');
  await mock.handle(new Request(`${SITE}/__grade?on=1`));
  await send('/api/grades/sync');
  assert.equal((await get('/api/overview')).setup.notesNew, 1);
  const m = (await get('/api/grades')).bulletin.modules.find((x) => x.raw === 'R101');
  assert.equal(m.fresh, true);
  assert.deepEqual(m.evaluations.map((e) => e.fresh), [false, true]);
  await send('/api/grades/seen');
  assert.equal((await get('/api/overview')).setup.notesNew, 0);
});

test('notes : répartition d\'une évaluation, en totaux par tranche', async () => {
  await send('/api/token/login', { keep: true });
  await runSync('test');
  const r = await get('/api/grades/spread/1');
  assert.deepEqual(Object.keys(r).sort(), ['counts', 'total']);
  assert.equal(r.total, 28);
  assert.deepEqual(await get('/api/grades/spread/3'), { few: true });
  assert.match((await get('/api/grades/spread/999')).error, /introuvable/);
  rt.net.setCredentials({ user: 'etudiant', password: 'ancien-mot-de-passe', host: new URL(SITE).host });
  assert.match((await get('/api/grades/spread/1')).error, /refusé/);
  assert.equal((await rt.net.credentials()).blocked, true, 'un refus bloque tout nouvel envoi');
});

test('notes : mot de passe changé, refus signalé et plus aucun envoi', async () => {
  await send('/api/token/login', { keep: true });
  rt.net.setCredentials({ user: 'etudiant', password: 'ancien-mot-de-passe', host: new URL(SITE).host });
  await runSync('test');
  const g = await get('/api/grades');
  assert.match(g.status.error, /refusé/);
  assert.equal((await get('/api/overview')).setup.notes, false, 'aucun bulletin lu : onglet caché');
  assert.equal(g.status.blocked, true);
  assert.equal((await send('/api/grades/sync')).status, 502);
});

test('notes : oublier les identifiants efface le bulletin, la connexion eCampus reste', async () => {
  await send('/api/token/login', { keep: true });
  await runSync('test');
  assert.ok((await get('/api/grades')).bulletin);
  assert.equal((await send('/api/credentials', null, 'DELETE')).status, 200);
  const g = await get('/api/grades');
  assert.equal(g.status.configured, false);
  assert.equal(g.bulletin, null);
  assert.equal((await get('/api/overview')).setup.tokenSet, true);
});

test('token expiré avec identifiants gardés : reconnexion automatique, synchro menée à bout', async () => {
  await send('/api/token/login', { keep: true });
  await runSync('test');
  await mock.handle(new Request(`${SITE}/__rotate`));
  await runSync('test');
  assert.equal(await getMeta('sync_error'), '');
  assert.ok(Number(await getMeta('sync_finished')) > 0);
  assert.notEqual(await getMeta('token_alert'), '1');
});

test('token expiré, reconnexion automatique refusée : session expirée signalée, pas de nouvel essai', async () => {
  await send('/api/token/login', { keep: true });
  await runSync('test');
  rt.net.setCredentials({ user: 'etudiant', password: 'ancien-mot-de-passe', host: new URL(SITE).host });
  await mock.handle(new Request(`${SITE}/__rotate`));
  await runSync('test');
  assert.equal(await getMeta('sync_error'), 'invalidtoken');
  assert.equal((await rt.net.credentials()).blocked, true);
});

test('déconnexion : identifiants gardés et bulletin effacés', async () => {
  await send('/api/token/login', { keep: true });
  await runSync('test');
  await send('/api/auth/logout');
  assert.equal((await rt.net.credentials()).stored, false);
  assert.equal((await rt.db.all('SELECT * FROM scodoc')).length, 0);
});

test('emploi du temps relu : le changement est notifié sur le téléphone, une seule fois', async () => {
  await connect(); await runSync('test');
  await setMeta('ical_url', `${SITE}/cal/ical/G1-FICTIF/schedule.ics`);
  await syncTimetable();
  assert.deepEqual((await refreshReminders()).shown.filter((n) => /Salle/.test(n.title)), []);
  // Ancienne salle remise en base : la relecture suivante la voit changer.
  await rt.db.run("UPDATE timetable SET location = 'Salle 12' WHERE title = 'Fondamentaux' AND type = 'DS'");
  await syncTimetable();
  const shown = (await refreshReminders()).shown.filter((n) => /Salle/.test(n.title));
  assert.equal(shown.length, 1);
  assert.match(shown[0].body, /Salle 12 → Amphi C/);
  assert.deepEqual((await refreshReminders()).shown.filter((n) => /Salle/.test(n.title)), []);
});

test('recherche : fichiers lus dans la base, avec leur état hors ligne, même sans réseau', async () => {
  await connect(); await runSync('test');
  const first = (await get('/api/search')).items.find((i) => i.type === 'file');
  assert.equal(first.file, 'support.pdf');
  assert.equal((await api.fetch(new Request('http://app/api/files/fetch', { method: 'POST', body: JSON.stringify({ u: new URL(first.url, 'http://app').searchParams.get('u') }) }))).status, 200);
  rt.net = { ...rt.net, ws: async () => { throw Object.assign(new Error('network'), { code: 'network' }); } };
  assert.equal((await get('/api/search')).items.find((i) => i.key === first.key).offline, 'ok');
});
