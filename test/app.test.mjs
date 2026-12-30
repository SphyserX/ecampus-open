import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { freshRuntime } from './helpers.mjs';
import { startMock } from './mock-server.mjs';
import { MOCK_TOKEN } from '../scripts/mock-moodle.mjs';

const mock = await startMock({ courses: 3, assignmentsPerCourse: 3 });
after(() => mock.close());
const rt = freshRuntime({ ECAMPUS_URL: mock.url, APP_PASSWORD: 'un-mot-de-passe-test' });
const { createApp } = await import('../server/app.mjs');
const sync = { ...await import('../core/sync.mjs'), ...await import('../server/planner.mjs') };
const { getMeta, setMeta } = await import('../server/db.mjs');
const { saveCredentials: saveCredentialsFor } = await import('../server/scodoc.mjs');
const app = createApp();
const req = (path, init = {}, cookie) => app.request(path, { ...init, headers: { ...(init.headers ?? {}), ...(cookie ? { cookie } : {}) } });
const json = (body) => ({ method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

let cookie;

test('sans connexion : tout /api (sauf auth et santé) est refusé', async () => {
  assert.equal((await req('/api/overview')).status, 401);
  assert.equal((await req('/api/notif-prefs')).status, 401);
  assert.equal((await req('/api/health')).status, 200);
  const st = await (await req('/api/auth/state')).json();
  assert.deepEqual([st.required, st.authenticated], [true, false]);
});

test('mauvais mot de passe refusé, bon mot de passe ouvre une session', async () => {
  const bad = await req('/api/auth/login', json({ password: 'non' }));
  assert.equal(bad.status, 401);
  const ok = await req('/api/auth/login', json({ password: 'un-mot-de-passe-test' }));
  assert.equal(ok.status, 200);
  const set = ok.headers.get('set-cookie');
  assert.match(set, /HttpOnly/i); assert.match(set, /SameSite=Lax/i);
  assert.doesNotMatch(set, /Secure/i, 'requête HTTP : pas de Secure');
  cookie = set.split(';')[0];
  assert.equal((await req('/api/overview', {}, cookie)).status, 200);
  assert.equal((await (await req('/api/auth/state', {}, cookie)).json()).authenticated, true);
});

test('cookie falsifié ou expiré refusé', async () => {
  assert.equal((await req('/api/overview', {}, 'ecampus_session=9999999999.AAAA')).status, 401);
  assert.equal((await req('/api/overview', {}, 'ecampus_session=1.AAAA')).status, 401);
  const forged = cookie.replace(/\.(.)/, '.X$1');
  assert.equal((await req('/api/overview', {}, forged)).status, 401);
});

test('changer le mot de passe de l’appli ferme toutes les sessions déjà ouvertes', async () => {
  const old = rt.env.APP_PASSWORD;
  assert.equal((await req('/api/overview', {}, cookie)).status, 200);
  rt.env.APP_PASSWORD = 'nouveau-mot-de-passe-test';
  assert.equal((await req('/api/overview', {}, cookie)).status, 401, 'l’ancien cookie ne vaut plus rien');
  const r = await req('/api/auth/login', json({ password: 'nouveau-mot-de-passe-test' }));
  assert.equal(r.status, 200);
  assert.equal((await req('/api/overview', {}, r.headers.get('set-cookie').split(';')[0])).status, 200, 'une nouvelle connexion fonctionne');
  rt.env.APP_PASSWORD = old;
  assert.equal((await req('/api/overview', {}, cookie)).status, 200, 'et le retour à l’ancien mot de passe rend l’ancienne session valable (même clé)');
});

test('cinq échecs verrouillent la connexion, même avec le bon mot de passe', async () => {
  for (let i = 0; i < 5; i++) await req('/api/auth/login', json({ password: 'faux' }));
  const r = await req('/api/auth/login', json({ password: 'un-mot-de-passe-test' }));
  assert.equal(r.status, 429);
  rt.sql.prepare("DELETE FROM meta WHERE key LIKE 'login_fail%'").run();
});

test('requête d’écriture venue d’un autre site refusée', async () => {
  const r = await req('/api/sync', { method: 'POST', headers: { origin: 'https://autre-site.test' } }, cookie);
  assert.equal(r.status, 403);
});

test('origine « null » refusée sans erreur, cookie Secure derrière un proxy HTTPS', async () => {
  const r = await req('/api/sync', { method: 'POST', headers: { origin: 'null' } }, cookie);
  assert.equal(r.status, 403);
  const l = await req('/api/auth/login', { ...json({ password: 'un-mot-de-passe-test' }), headers: { 'content-type': 'application/json', 'x-forwarded-proto': 'https' } });
  assert.match(l.headers.get('set-cookie'), /Secure/i);
});

test('token : refusé s’il est faux, enregistré et jamais renvoyé s’il est bon', async () => {
  assert.equal((await req('/api/token', json({ value: 'pas un token' }), cookie)).status, 400);
  const wrong = await req('/api/token', json({ value: 'f'.repeat(32) }), cookie);
  assert.equal(wrong.status, 400);
  assert.equal(getMeta('ecampus_token'), null);
  const ov0 = await (await req('/api/overview', {}, cookie)).json();
  assert.equal(ov0.setup.tokenSet, false);
  const url = `moodlemobile://token=${btoa(`signature:::${MOCK_TOKEN}`)}`;
  const ok = await req('/api/token', json({ value: url }), cookie);
  assert.equal(ok.status, 200);
  assert.equal((await ok.json()).site, 'Faux eCampus');
  const ov = await req('/api/overview', {}, cookie);
  const text = await ov.text();
  assert.equal(JSON.parse(text).setup.tokenSet, true);
  assert.equal(text.includes(MOCK_TOKEN), false, 'le token ne sort jamais');
});

test('connexion automatique : bon identifiant enregistre le token, le mot de passe ne revient jamais', async () => {
  rt.sql.prepare("DELETE FROM meta WHERE key IN ('ecampus_token','sso_fail')").run();
  const r = await req('/api/token/login', json({ username: 'etudiant', password: 'mot-de-passe-fictif' }), cookie);
  const text = await r.text();
  assert.equal(r.status, 200, text);
  assert.equal(JSON.parse(text).site, 'Faux eCampus');
  assert.equal(text.includes('mot-de-passe-fictif'), false);
  assert.equal(getMeta('ecampus_token'), MOCK_TOKEN);
  const stored = rt.sql.prepare('SELECT group_concat(value) v FROM meta').get().v;
  assert.equal(stored.includes('mot-de-passe-fictif'), false, 'le mot de passe n’est écrit nulle part en base');
});

test('connexion automatique : refus clair, puis blocage après cinq échecs', async () => {
  rt.sql.prepare("DELETE FROM meta WHERE key IN ('ecampus_token','sso_fail')").run();
  for (let i = 0; i < 5; i++) {
    const r = await req('/api/token/login', json({ username: 'etudiant', password: 'mauvais' }), cookie);
    assert.equal(r.status, 400);
    assert.match((await r.json()).error, /refusé/);
  }
  assert.equal(getMeta('ecampus_token'), null);
  const locked = await req('/api/token/login', json({ username: 'etudiant', password: 'mot-de-passe-fictif' }), cookie);
  assert.equal(locked.status, 429);
  rt.sql.prepare("DELETE FROM meta WHERE key = 'sso_fail'").run();
  await req('/api/token/login', json({ username: 'etudiant', password: 'mot-de-passe-fictif' }), cookie); // remet un token valide
});

test('lien iCal : webcals:// converti, calendrier vérifié, DS et soutenances dans « À rendre », lien retirable', async () => {
  rt.env.ALLOW_LOCAL_HTTP = '1';
  const put = (url) => req('/api/settings/ical', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ url }) }, cookie);
  const feed = `${mock.url}/cal/ical/G1-FICTIF/schedule.ics`;
  assert.equal((await put('http://exemple.test/cal.ics')).status, 400, 'http distant refusé');
  assert.equal((await put('pas une adresse')).status, 400);
  const page = await put(`${mock.url}/cal/page.html`);
  assert.equal(page.status, 400);
  assert.match((await page.json()).error, /ne renvoie pas un calendrier/);
  const dead = await put('https://celcat.invalide.test/cal/x.ics');
  assert.equal(dead.status, 400, 'adresse injoignable refusée avec un message');
  assert.equal(getMeta('ical_url'), null, 'rien d’enregistré après un refus');
  // le lien d'abonnement d'agenda « webcals:// » est du https
  const { normalizeIcalUrl } = await import('../core/ical.mjs');
  assert.equal(normalizeIcalUrl(' webcals://celcat.exemple.test/cal/ical/G1/schedule.ics '), 'https://celcat.exemple.test/cal/ical/G1/schedule.ics');
  assert.equal(normalizeIcalUrl('WEBCAL://a.test/x.ics'), 'https://a.test/x.ics');
  assert.equal(normalizeIcalUrl('<https://a.test/x.ics>'), 'https://a.test/x.ics');
  assert.equal((await put(feed)).status, 200);
  assert.equal(getMeta('ical_url'), feed);
  while (!(await sync.stepSync()).done);
  const ov = await (await req('/api/overview', {}, cookie)).json();
  assert.equal(ov.setup.ical, true);
  assert.equal(ov.setup.icalError, null);
  assert.equal(ov.setup.icalEvents, 3);
  assert.deepEqual(ov.exams.map((e) => e.kind), ['DS', 'Soutenance'], 'la soutenance figure dans « À rendre », le TD non');
  assert.equal(ov.exams[0].name, 'Fondamentaux', 'sans cours eCampus de ce code (3 cours dans ce test), le titre de l’emploi du temps sert de nom');
  const cal = await (await req('/api/calendar', {}, cookie)).json();
  assert.equal(cal.filter((e) => e.kind === 'edt').length, 3);
  assert.equal((await put('')).status, 200);
  assert.equal((await (await req('/api/overview', {}, cookie)).json()).setup.ical, false);
});

test('lien iCal enregistré pendant une synchro en cours : l’emploi du temps est quand même relu', async () => {
  const { startSync, requestTasks } = await import('../core/sync.mjs');
  rt.sql.prepare("DELETE FROM meta WHERE key IN ('ical_url','sync_state')").run();
  rt.sql.exec('DELETE FROM timetable');
  assert.equal(await startSync('longue'), true);
  // La synchro a déjà dépassé l'étape « ical » quand le lien arrive : la file reçoit la tâche en tête.
  const st = JSON.parse(getMeta('sync_state')); st.queue = ['finish']; (await import('../server/db.mjs')).setMeta('sync_state', JSON.stringify(st));
  (await import('../server/db.mjs')).setMeta('ical_url', `${mock.url}/cal/ical/G1-FICTIF/schedule.ics`);
  assert.equal(await requestTasks('ical', ['ical']), true);
  assert.deepEqual(JSON.parse(getMeta('sync_state')).queue, ['ical', 'finish']);
  assert.equal(await requestTasks('ical', ['ical']), true);
  assert.deepEqual(JSON.parse(getMeta('sync_state')).queue, ['ical', 'finish'], 'pas de doublon');
  while (!(await sync.stepSync()).done);
  assert.equal(rt.sql.prepare('SELECT COUNT(*) n FROM timetable').get().n, 3);
});

test('emploi du temps injoignable : l’erreur est visible dans les réglages, le reste continue', async () => {
  const { setMeta } = await import('../server/db.mjs');
  setMeta('ical_url', 'https://celcat.invalide.test/cal/x.ics');
  const { requestTasks } = await import('../core/sync.mjs');
  rt.sql.prepare("DELETE FROM meta WHERE key = 'sync_state'").run();
  await requestTasks('ical', ['ical']);
  while (!(await sync.stepSync()).done);
  const ov = await (await req('/api/overview', {}, cookie)).json();
  assert.match(ov.setup.icalError, /iCal/);
  setMeta('ical_url', '');
});

test('notes (ScoDoc) : identifiants vérifiés, mot de passe chiffré en base, synchro, puis oubli', async () => {
  rt.env.SCODOC_URL = `${mock.url}/scodoc`;
  const put = (b) => req('/api/settings/scodoc', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) }, cookie);
  assert.equal((await put({ username: 'etudiant', password: 'mauvais' })).status, 400);
  assert.equal(getMeta('scodoc_pass'), null, 'rien d’enregistré après un refus');
  const ok = await put({ username: 'etudiant', password: 'mot-de-passe-fictif' });
  assert.equal(ok.status, 200);
  const dump = rt.sql.prepare('SELECT group_concat(key || value) v FROM meta').get().v;
  assert.equal(dump.includes('mot-de-passe-fictif'), false, 'le mot de passe n’est pas en clair en base');
  assert.ok(getMeta('scodoc_pass').includes('.'), 'enregistré sous forme chiffrée');
  while (!(await sync.stepSync()).done);
  const g = await (await req('/api/grades', {}, cookie)).json();
  assert.equal(g.status.configured, true);
  assert.equal(g.status.error, null);
  assert.equal(g.bulletin.moyenne, 13.5);
  assert.equal(g.bulletin.modules[0].titre, 'Cours fictif 1');
  // Répartition des notes d'une évaluation : totaux par tranche seulement, et uniquement pour une évaluation du bulletin.
  const spreadOf = async (id) => { const r = await req(`/api/grades/spread/${id}`, {}, cookie); return { status: r.status, body: await r.json() }; };
  const seen = await spreadOf(1);
  assert.equal(seen.status, 200);
  assert.deepEqual(Object.keys(seen.body).sort(), ['counts', 'total']);
  assert.equal(seen.body.total, 28);
  assert.deepEqual((await spreadOf(2)).body, { few: true });
  const before = mock.state.spreads;
  assert.equal((await spreadOf(999)).status, 404, 'évaluation absente du bulletin');
  assert.equal((await spreadOf('1%20OR%201')).status, 404);
  assert.equal(mock.state.spreads, before, 'aucun appel au site des bulletins');
  const off = await spreadOf(3);
  assert.equal(off.status, 502);
  assert.match(off.body.error, /désactivé/);
  assert.equal(getMeta('scodoc_error') ?? '', '', 'une répartition ratée ne marque pas le bulletin en erreur');
  assert.equal((await req('/api/grades/spread/1')).status, 401);
  assert.equal((await req('/api/settings/scodoc', { method: 'DELETE' }, cookie)).status, 200);
  const after = await (await req('/api/grades', {}, cookie)).json();
  assert.deepEqual([after.status.configured, after.bulletin], [false, null]);
  assert.equal(getMeta('scodoc_pass'), '');
});

test('notes : le mot de passe chiffré ne se relit pas si APP_PASSWORD change', async () => {
  const { encryptSecret, decryptSecret } = await import('../server/secret.mjs');
  const blob = await encryptSecret('valeur-secrète');
  assert.equal(await decryptSecret(blob), 'valeur-secrète');
  const old = rt.env.APP_PASSWORD;
  rt.env.APP_PASSWORD = 'autre-mot-de-passe';
  await assert.rejects(decryptSecret(blob), /illisible/);
  rt.env.APP_PASSWORD = old;
});

const rotate = (to) => fetch(`${mock.url}/__rotate${to ? `?to=${to}` : ''}`);
const runSync = async (reason = 'test') => { await sync.startSync(reason); while (!(await sync.stepSync()).done); };
const put = (path, b) => req(path, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) }, cookie);

test('renouvellement automatique : proposé à la connexion, identifiants gardés chiffrés, notes toujours à activer', async () => {
  await rotate(MOCK_TOKEN);
  rt.sql.prepare("DELETE FROM meta WHERE key IN ('ecampus_token','scodoc_user','scodoc_pass','notes_on','renew_token','renew_error','renew_last','renew_last_try','sso_fail','sync_state')").run();
  const r = await req('/api/token/login', json({ username: 'etudiant', password: 'mot-de-passe-fictif', keep: true }), cookie);
  assert.equal(r.status, 200);
  const ov = (await (await req('/api/overview', {}, cookie)).json()).setup;
  assert.deepEqual([ov.renew.on, ov.renew.stored, ov.scodoc], [true, true, false], 'renouvellement actif, identifiants gardés, notes non activées');
  assert.equal(rt.sql.prepare('SELECT group_concat(key || value) v FROM meta').get().v.includes('mot-de-passe-fictif'), false);
  await runSync('après connexion');
});

test('renouvellement automatique : token refusé par eCampus, l’appli se reconnecte seule et la synchro aboutit', async () => {
  await rotate('fedcba9876543210fedcba9876543210');
  assert.equal(getMeta('ecampus_token'), MOCK_TOKEN, 'ancien token encore en base');
  await runSync('après expiration');
  assert.equal(getMeta('ecampus_token'), 'fedcba9876543210fedcba9876543210', 'nouveau token enregistré');
  assert.equal(getMeta('sync_error'), '');
  const ov = (await (await req('/api/overview', {}, cookie)).json());
  assert.ok(ov.setup.renew.last > 0 && ov.setup.renew.error === null);
  assert.equal(ov.courses.length, 3, 'la synchro est allée au bout');
});

test('renouvellement automatique : mot de passe devenu faux, renouvellement désactivé et erreur claire, sans réessai en boucle', async () => {
  await rotate('0123456789abcdef0123456789abcdef');
  await saveCredentialsFor('etudiant', 'ancien-mot-de-passe');
  const before = mock.state.calls;
  await runSync('refusé');
  assert.match(getMeta('sync_error'), /renouvellement automatique : Identifiant ou mot de passe refusé/);
  assert.equal(getMeta('renew_token'), '', 'désactivé après un refus');
  const ov = (await (await req('/api/overview', {}, cookie)).json()).setup.renew;
  assert.deepEqual([ov.on, typeof ov.error], [false, 'string']);
  assert.ok(mock.state.calls - before < 15, 'un seul essai de connexion');
});

test('renouvellement automatique : activer depuis les réglages, puis désactiver efface les identifiants', async () => {
  rt.sql.prepare("DELETE FROM meta WHERE key IN ('renew_error','renew_last_try','sync_error','sync_state')").run();
  assert.equal((await put('/api/settings/renew', { enabled: true })).status, 400, 'sans identifiants gardés ni saisis');
  assert.equal((await put('/api/settings/renew', { enabled: true, username: 'etudiant', password: 'faux' })).status, 400);
  const ok = await put('/api/settings/renew', { enabled: true, username: 'etudiant', password: 'mot-de-passe-fictif' });
  assert.equal(ok.status, 200);
  assert.equal((await ok.json()).renew.on, true);
  assert.equal(getMeta('ecampus_token'), MOCK_TOKEN);
  const off = await put('/api/settings/renew', { enabled: false });
  assert.equal((await off.json()).renew.on, false);
  assert.equal(getMeta('scodoc_pass'), '', 'identifiants effacés : les notes n’en ont pas besoin');
});

test('renouvellement et notes partagent les identifiants : chacun peut s’éteindre sans effacer l’autre', async () => {
  rt.env.SCODOC_URL = `${mock.url}/scodoc`;
  assert.equal((await put('/api/settings/scodoc', { username: 'etudiant', password: 'mot-de-passe-fictif' })).status, 200);
  // Notes activées : activer le renouvellement ne redemande rien (identifiants déjà gardés).
  const on = await put('/api/settings/renew', { enabled: true });
  assert.equal(on.status, 200, await on.clone().text());
  assert.equal((await req('/api/settings/scodoc', { method: 'DELETE' }, cookie)).status, 200);
  assert.notEqual(getMeta('scodoc_pass'), '', 'identifiants gardés : le renouvellement en a besoin');
  assert.equal((await (await req('/api/overview', {}, cookie)).json()).setup.scodoc, false, 'notes désactivées');
  await put('/api/settings/renew', { enabled: false });
  assert.equal(getMeta('scodoc_pass'), '', 'plus rien ne les utilise : effacés');
});

test('notes : identifiants gardés pour le renouvellement, activation sans ressaisie', async () => {
  rt.env.SCODOC_URL = `${mock.url}/scodoc`;
  const use = { useStored: true };
  assert.equal((await put('/api/settings/scodoc', use)).status, 400, 'rien de gardé : identifiants requis');
  assert.equal((await put('/api/settings/renew', { enabled: true, username: 'etudiant', password: 'mot-de-passe-fictif' })).status, 200);
  assert.equal((await (await req('/api/overview', {}, cookie)).json()).setup.scodoc, false, 'notes pas encore activées');
  assert.equal((await put('/api/settings/scodoc', {})).status, 400, 'un corps vide ne vaut pas accord : il faut useStored');
  assert.equal((await put('/api/settings/scodoc', { username: 'etudiant' })).status, 400, 'identifiant seul refusé');
  assert.equal(getMeta('notes_on'), '', 'rien activé par les refus');
  const blob = getMeta('scodoc_pass');
  setMeta('scodoc_pass', 'v2.1.x.y.z');
  const bad = await put('/api/settings/scodoc', use);
  assert.equal(bad.status, 400);
  assert.match((await bad.json()).error, /illisibles/);
  setMeta('scodoc_pass', blob);
  const ok = await put('/api/settings/scodoc', use);
  assert.equal(ok.status, 200, await ok.clone().text());
  assert.equal((await (await req('/api/overview', {}, cookie)).json()).setup.scodoc, true, 'notes activées avec les identifiants gardés');
  await req('/api/settings/scodoc', { method: 'DELETE' }, cookie);
  await put('/api/settings/renew', { enabled: false });
  assert.equal(getMeta('scodoc_pass'), '');
});

test('après le token : synchro, aperçu, détail, note, renommage', async () => {
  while (!(await sync.stepSync()).done);
  const ov = await (await req('/api/overview', {}, cookie)).json();
  assert.equal(ov.courses.length, 3);
  assert.equal(ov.assignments.length, 6, '2 devoirs par cours (le 3e vise le groupe A2)');
  const id = ov.assignments[0].id;
  const d = await (await req(`/api/assignments/${id}`, {}, cookie)).json();
  assert.equal(d.rules.maxFiles, 3);
  assert.equal(d.ecampusUrl.startsWith(mock.url), true);
  const put = (path, body) => req(path, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }, cookie);
  assert.equal((await put(`/api/assignments/${id}/note`, { body: 'à relire' })).status, 200);
  assert.equal((await (await req(`/api/assignments/${id}`, {}, cookie)).json()).note, 'à relire');
  const al = await (await put('/api/courses/101/alias', { alias: 'Maths' })).json();
  assert.equal(al.name, 'Maths');
  assert.equal((await (await req('/api/courses', {}, cookie)).json()).find((c) => c.id === 101).name, 'Maths');
  const news = await (await req('/api/news', {}, cookie)).json();
  assert.equal(news.announcements.length >= 1, true);
});

test('réglages des rappels : lecture, écriture, valeurs invalides refusées', async () => {
  const put = (body) => req('/api/notif-prefs', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }, cookie);
  const g = await (await req('/api/notif-prefs', {}, cookie)).json();
  assert.deepEqual(g.exam, ['2d']);
  assert.ok(g.presets.assign.includes('3h'));
  const r = await put({ assign: ['1d', '6h'], exam: ['3d', '1h'], news: false });
  assert.equal(r.status, 200);
  assert.deepEqual(await (await req('/api/notif-prefs', {}, cookie)).json().then((x) => [x.assign, x.exam, x.news, x.ann]), [['1d', '6h'], ['3d', '1h'], false, true]);
  assert.equal((await put({ assign: ['x'] })).status, 400);
  assert.equal((await put({ exam: ['999d'] })).status, 400);
  assert.equal((await put({ assign: 'pas une liste' })).status, 400);
});

test('dépôt de fichiers : relecture, envoi, vérification après coup', async () => {
  const ov = await (await req('/api/overview', {}, cookie)).json();
  const id = ov.assignments[0].id;
  const form = new FormData();
  form.set('keep', '[]'); form.set('base', '[]');
  form.append('file', new Blob(['contenu']), 'rendu.pdf');
  const r = await req(`/api/assignments/${id}/deposit`, { method: 'POST', body: form }, cookie);
  const out = await r.json();
  assert.equal(r.status, 200, JSON.stringify(out));
  assert.equal(out.ok, true);
  assert.deepEqual(out.actual.map((f) => f.name), ['rendu.pdf']);
  const bad = new FormData(); bad.set('keep', '[]'); bad.set('base', '["rendu.pdf"]'); bad.append('file', new Blob(['x']), 'rendu.exe');
  assert.equal((await req(`/api/assignments/${id}/deposit`, { method: 'POST', body: bad }, cookie)).status, 400, 'type refusé');
  // Fichier gardé que le serveur rend mal (erreur JSON en code 200) : rien n'est envoyé, le vrai fichier reste.
  const garde = () => { const f = new FormData(); f.set('keep', '["rendu.pdf"]'); f.set('base', '["rendu.pdf"]'); f.append('file', new Blob(['y']), 'annexe.pdf'); return req(`/api/assignments/${id}/deposit`, { method: 'POST', body: f }, cookie); };
  await fetch(`${mock.url}/__casse?on=1`);
  const casse = await garde();
  await fetch(`${mock.url}/__casse`);
  assert.equal(casse.status, 502);
  assert.match((await casse.json()).error, /rendu\.pdf.*Rien n'a été modifié/);
  assert.deepEqual((await (await req(`/api/assignments/${id}`, {}, cookie)).json()).submission.files.map((f) => f.name), ['rendu.pdf']);
  const stale = new FormData(); stale.set('keep', '[]'); stale.set('base', '[]'); stale.append('file', new Blob(['x']), 'a.pdf');
  assert.equal((await req(`/api/assignments/${id}/deposit`, { method: 'POST', body: stale }, cookie)).status, 409, 'dépôt changé entre-temps');
});

test('fichiers : relais pour eCampus seulement, types actifs forcés en téléchargement', async () => {
  assert.equal((await req('/api/file?u=' + encodeURIComponent('https://evil.test/pluginfile.php/1/x.pdf'), {}, cookie)).status, 400);
  const pdf = await req('/api/file?u=' + encodeURIComponent(`${mock.url}/pluginfile.php/1/mod/c/0/doc.pdf`), {}, cookie);
  assert.equal(pdf.status, 200);
  assert.match(pdf.headers.get('content-disposition'), /^inline/);
  assert.equal(await pdf.text(), 'contenu fictif');
  const html = await req('/api/file?u=' + encodeURIComponent(`${mock.url}/pluginfile.php/1/mod/c/0/page.html`), {}, cookie);
  assert.match(html.headers.get('content-disposition'), /^attachment/);
  assert.equal(html.headers.get('content-security-policy'), 'sandbox');
});

test('push : clé publique, abonnement invalide refusé', async () => {
  const key = await (await req('/api/push/key', {}, cookie)).json();
  assert.equal(key.publicKey.length, 87);
  assert.equal((await req('/api/push/subscribe', json({ endpoint: 'http://non-https', keys: { p256dh: 'a', auth: 'b' } }), cookie)).status, 400);
});

test('Worker sans mot de passe : refus clair, rien d’ouvert', async () => {
  rt.requireAuth = true; rt.env.APP_PASSWORD = '';
  const r = await req('/api/overview');
  assert.equal(r.status, 503);
  assert.equal((await (await req('/api/auth/state')).json()).configured, false);
});

test('abonnement vers une adresse illisible : 400, pas 500', async () => {
  rt.requireAuth = false; rt.env.APP_PASSWORD = 'un-mot-de-passe-test';
  const c = (await req('/api/auth/login', json({ password: 'un-mot-de-passe-test' }))).headers.get('set-cookie').split(';')[0];
  const r = await req('/api/push/subscribe', json({ endpoint: 'https://', keys: { p256dh: 'a', auth: 'b' } }), c);
  assert.equal(r.status, 400);
  assert.equal((await r.json()).error, 'abonnement invalide');
});

test('abonnement silencieux : enregistré sans notification', async () => {
  const c = (await req('/api/auth/login', json({ password: 'un-mot-de-passe-test' }))).headers.get('set-cookie').split(';')[0];
  const { setTransport, subscriptionCount } = await import('../server/notify.mjs');
  const sent = [];
  setTransport(async (sub) => { sent.push(sub.endpoint); });
  const before = subscriptionCount();
  const sub = { endpoint: 'https://push.example/silencieux', keys: { p256dh: 'a', auth: 'b' } };
  assert.equal((await req('/api/push/subscribe', json({ ...sub, silent: true }), c)).status, 200);
  assert.deepEqual([sent.length, subscriptionCount()], [0, before + 1]);
  assert.equal((await req('/api/push/subscribe', json(sub), c)).status, 200);
  assert.equal(sent.length, 1);
});
