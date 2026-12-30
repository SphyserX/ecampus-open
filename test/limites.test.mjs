// Cas limites : tâches demandées pendant une synchro, refus du CAS, identifiants refusés ou illisibles, adresses internes, chiffrement, cookies.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { freshRuntime } from './helpers.mjs';
import { startMock } from './mock-server.mjs';
import { MOCK_TOKEN } from '../scripts/mock-moodle.mjs';

const mock = await startMock({ courses: 3 });
after(() => mock.close());
const rt = freshRuntime({ ECAMPUS_URL: mock.url, ECAMPUS_TOKEN: MOCK_TOKEN, ALLOW_LOCAL_HTTP: '1', SCODOC_URL: `${mock.url}/scodoc`, APP_PASSWORD: 'mdp-test' });
const sync = { ...await import('../core/sync.mjs'), ...await import('../server/planner.mjs') };
const { getMeta, setMeta } = await import('../server/db.mjs');
const feed = `${mock.url}/cal/ical/G1-FICTIF/schedule.ics`;
const rows = () => rt.sql.prepare('SELECT COUNT(*) n FROM timetable').get().n;

test('tâche demandée pendant qu’une étape tourne : elle n’est pas perdue', async () => {
  setMeta('ical_url', feed);
  rt.sql.exec('DELETE FROM timetable');
  rt.sql.prepare("DELETE FROM meta WHERE key = 'sync_state'").run();
  assert.equal(await sync.startSync('longue'), true);
  // La synchro en est à son avant-dernière tâche quand le lien arrive : l'étape « ical » est déjà passée.
  const st = JSON.parse(getMeta('sync_state')); st.queue = ['calendar:0', 'finish']; setMeta('sync_state', JSON.stringify(st));
  const running = sync.stepSync();
  assert.equal(await sync.requestTasks('ical', ['ical']), true);
  while (!(await running).done) { /* tranche suivante */ }
  while (await sync.isSyncing()) await sync.stepSync();
  assert.equal(rows(), 3, 'l’emploi du temps a été relu malgré la demande tardive');
});

test('demande de tâche une fois la synchro terminée : une nouvelle file est créée, rien n’est ressuscité', async () => {
  rt.sql.prepare("DELETE FROM meta WHERE key = 'sync_state'").run();
  assert.equal(await sync.isSyncing(), false);
  assert.equal(await sync.requestTasks('ical', ['ical']), true);
  assert.deepEqual(JSON.parse(getMeta('sync_state')).queue, ['ical', 'done']);
  while (await sync.isSyncing()) await sync.stepSync();
  assert.equal(await sync.isSyncing(), false);
});

test('page d’erreur dont le titre contient « refusé » : pas pris pour un mot de passe refusé', async () => {
  const m = await startMock({ samlStyle: 'titre' });
  try {
    freshRuntime({ ECAMPUS_URL: m.url, APP_PASSWORD: 'mdp-test' });
    const { tokenFromCredentials, SsoRefusedError } = await import('../server/sso.mjs');
    await assert.rejects(tokenFromCredentials({ username: 'etudiant', password: 'mot-de-passe-fictif' }), (e) => !(e instanceof SsoRefusedError) && /Accès refusé/.test(e.message));
    await assert.rejects(tokenFromCredentials({ username: 'etudiant', password: 'faux' }), (e) => e instanceof SsoRefusedError, 'un vrai refus du CAS est bien reconnu');
    // Le renouvellement automatique reste actif après une page de maintenance.
    const { setMeta: sm, getMeta: gm } = await import('../server/db.mjs');
    const { saveCredentials } = await import('../server/scodoc.mjs');
    await saveCredentials('etudiant', 'mot-de-passe-fictif'); sm('renew_token', '1');
    const { renewToken } = await import('../server/renew.mjs');
    const r = await renewToken();
    assert.equal(r.ok, false);
    assert.equal(gm('renew_token'), '1', 'renouvellement toujours actif');
    assert.doesNotMatch(gm('renew_error'), /désactivé/);
  } finally { m.close(); freshRuntime({ ECAMPUS_URL: mock.url, ECAMPUS_TOKEN: MOCK_TOKEN, ALLOW_LOCAL_HTTP: '1', SCODOC_URL: `${mock.url}/scodoc`, APP_PASSWORD: 'mdp-test' }); }
});

test('notes : mot de passe refusé = une seule tentative, puis arrêt jusqu’à ce que les identifiants changent', async () => {
  const { saveCredentials } = await import('../server/scodoc.mjs');
  const { syncScodoc } = await import('../core/scodoc.mjs');
  await saveCredentials('etudiant', 'ancien-mot-de-passe');
  setMeta('notes_on', '1');
  await assert.rejects(syncScodoc(), /refusé/);
  assert.match(getMeta('scodoc_error'), /Réglages, Notes/);
  const calls = rt.calls;
  assert.deepEqual(await syncScodoc(), { skipped: true, blocked: true });
  await syncScodoc();
  assert.equal(rt.calls, calls, 'plus aucune tentative sur le CAS');
  await saveCredentials('etudiant', 'mot-de-passe-fictif');
  assert.equal((await syncScodoc()).semestres, 1, 'identifiants corrigés : la synchro repart');
  assert.equal(getMeta('scodoc_error'), '');
  // La répartition d'une évaluation suit la même règle : un refus arrête aussi la synchro, et inversement.
  const { gradeSpread } = await import('../core/scodoc.mjs');
  await saveCredentials('etudiant', 'ancien-mot-de-passe');
  await assert.rejects(gradeSpread('1'), /refusé/);
  const after = rt.calls;
  await assert.rejects(gradeSpread('1'), /refusé/);
  assert.deepEqual(await syncScodoc(), { skipped: true, blocked: true });
  assert.equal(rt.calls, after, 'plus aucune tentative sur le CAS');
  await saveCredentials('etudiant', 'mot-de-passe-fictif');
  assert.equal((await gradeSpread('1')).total, 28);
});

test('notes : lectures simultanées avec un mot de passe refusé = un seul envoi au CAS', async () => {
  const { saveCredentials } = await import('../server/scodoc.mjs');
  const { syncScodoc, gradeSpread } = await import('../core/scodoc.mjs');
  await saveCredentials('etudiant', 'mot-de-passe-fictif');
  setMeta('notes_on', '1');
  await syncScodoc();
  await saveCredentials('etudiant', 'ancien-mot-de-passe');
  const before = mock.state.logins;
  const all = await Promise.allSettled([gradeSpread('1'), gradeSpread('2'), syncScodoc(), gradeSpread('3')]);
  assert.equal(mock.state.logins - before, 1);
  assert.match(all[0].reason.message, /refusé/); assert.match(all[3].reason.message, /refusé/);
  // Une lecture en échec ne bloque pas les suivantes.
  await saveCredentials('etudiant', 'mot-de-passe-fictif');
  assert.equal((await gradeSpread('1')).total, 28);
});

test('notes : répartition en panne, message lisible et bulletin intact', async () => {
  const { saveCredentials } = await import('../server/scodoc.mjs');
  const { gradeSpread } = await import('../core/scodoc.mjs');
  const url = rt.env.SCODOC_URL;
  await saveCredentials('etudiant', 'mot-de-passe-fictif');
  try {
    rt.env.SCODOC_URL = `${mock.url}/absent`;
    setMeta('scodoc_error', '');
    await assert.rejects(gradeSpread('1'), { message: 'Le site des bulletins ne répond pas pour le moment. Réessaie plus tard.' });
    assert.equal(getMeta('scodoc_error') ?? '', '');
  } finally { rt.env.SCODOC_URL = url; }
  const blob = getMeta('scodoc_pass');
  setMeta('scodoc_pass', 'v2.1.x.y.z');
  await assert.rejects(gradeSpread('1'), /ressaisis-les dans Réglages/);
  setMeta('scodoc_pass', blob); setMeta('scodoc_error', '');
});

test('lien iCal vers le réseau interne refusé, redirections contrôlées', async () => {
  const { checkIcal } = await import('../core/ical.mjs');
  for (const bad of ['https://192.168.1.10/x.ics', 'https://10.0.0.5/x.ics', 'https://169.254.169.254/x', 'https://[::1]/x.ics', 'https://localhost.localdomain/x.ics', 'https://serveur.local/x.ics', 'https://intranet/x.ics', 'https://172.20.0.2/x.ics', 'https://100.64.0.1/x.ics']) {
    await assert.rejects(checkIcal(bad), /réseau local|interne/, bad);
  }
  assert.match(await checkIcal(`${mock.url}/cal/redirect-ok`), /BEGIN:VCALENDAR/, 'redirection vers le flux suivie');
  await assert.rejects(checkIcal(`${mock.url}/cal/redirect-interne`), /réseau local|interne/, 'redirection vers une adresse interne refusée');
});

test('notes : une page de maintenance du CAS (sans formulaire) n’est pas un refus d’identifiants', async () => {
  const { saveCredentials, CredentialsRefused, AuthError } = await import('../server/scodoc.mjs');
  const { syncScodoc } = await import('../core/scodoc.mjs');
  await saveCredentials('etudiant', 'maintenance');
  setMeta('notes_on', '1');
  await assert.rejects(syncScodoc(), (e) => e instanceof AuthError && !(e instanceof CredentialsRefused));
  assert.equal(getMeta('scodoc_blocked') ?? '', '', 'pas de blocage');
  const calls = rt.calls;
  await assert.rejects(syncScodoc(), AuthError);
  assert.ok(rt.calls > calls, 'la tentative suivante a bien lieu');
});

test('notes : identifiants vérifiés et enregistrés à nouveau, le blocage est levé même s’ils sont identiques', async () => {
  const { saveCredentials, disableNotes, clearCredentials } = await import('../server/scodoc.mjs');
  const { syncScodoc } = await import('../core/scodoc.mjs');
  await saveCredentials('etudiant', 'mot-de-passe-fictif');
  setMeta('notes_on', '1');
  const { createHash } = await import('node:crypto');
  setMeta('scodoc_blocked', createHash('sha256').update('etudiant\0mot-de-passe-fictif').digest('hex'));
  assert.equal((await syncScodoc()).blocked, true);
  await saveCredentials('etudiant', 'mot-de-passe-fictif');
  assert.equal((await syncScodoc()).semestres, 1, 'même identifiants, saisis et vérifiés : la synchro repart');
  setMeta('scodoc_blocked', 'x'); disableNotes(); assert.equal(getMeta('scodoc_blocked'), '');
  setMeta('scodoc_blocked', 'x'); clearCredentials(); assert.equal(getMeta('scodoc_blocked'), '');
});

test('notes : identifiants gardés mais illisibles : erreur visible, pas de silence', async () => {
  const { syncScodoc } = await import('../core/scodoc.mjs');
  setMeta('scodoc_user', 'etudiant'); setMeta('scodoc_pass', 'v2.1000.AAAA.AAAA.AAAA'); setMeta('notes_on', '1'); setMeta('scodoc_error', '');
  await assert.rejects(syncScodoc(), /illisible/);
  assert.match(getMeta('scodoc_error'), /illisibles.*Réglages, Notes/);
});

test('adresses internes : point final, majuscules, noms qui se résolvent vers le réseau local', async () => {
  const { checkIcal } = await import('../core/ical.mjs');
  const flag = rt.env.ALLOW_LOCAL_HTTP; delete rt.env.ALLOW_LOCAL_HTTP; // comme en production : aucune exception pour localhost
  try { await adressesInternes(checkIcal); } finally { rt.env.ALLOW_LOCAL_HTTP = flag; }
});

async function adressesInternes(checkIcal) {
  for (const bad of ['https://localhost./x.ics', 'https://LOCALHOST/x.ics', 'https://metadata.google.internal./latest', 'https://10.0.0.5./x.ics', 'https://192.168.1.1../x.ics']) {
    await assert.rejects(checkIcal(bad), /réseau local|interne/, bad);
  }
  rt.resolveHost = async (h) => (h === 'nom-public-piege.test' ? ['10.0.0.5'] : h === 'nom-mixte.test' ? ['93.184.216.34', '169.254.169.254'] : ['93.184.216.34']);
  try {
    await assert.rejects(checkIcal('https://nom-public-piege.test/x.ics'), /réseau local|interne/, 'nom public résolu vers une adresse privée');
    await assert.rejects(checkIcal('https://nom-mixte.test/x.ics'), /réseau local|interne/, 'une seule adresse privée suffit à refuser');
    await assert.rejects(checkIcal('https://nom-public.test/x.ics'), (e) => !/réseau local|interne/.test(e.message), 'adresse publique : la connexion est tentée (et échoue ici, hors ligne)');
  } finally { rt.resolveHost = null; }
}

test('identifiants chiffrés : sel propre à chaque secret, nombre d’itérations dans le blob, ancien format toujours lisible', async () => {
  const { encryptSecret, decryptSecret } = await import('../server/secret.mjs');
  rt.env.SECRET_KDF_ITERATIONS = '2000';
  const a = await encryptSecret('valeur'), b = await encryptSecret('valeur');
  assert.match(a, /^v2\.2000\.[\w-]+\.[\w-]+\.[\w-]+$/);
  assert.notEqual(a.split('.')[2], b.split('.')[2], 'sel différent à chaque chiffrement');
  assert.equal(await decryptSecret(a), 'valeur');
  delete rt.env.SECRET_KDF_ITERATIONS;
  assert.equal(await decryptSecret(a), 'valeur', 'le nombre d’itérations vient du blob, pas de la configuration');
  const t0 = Date.now(); const real = await encryptSecret('x'); const ms = Date.now() - t0;
  assert.match(real, /^v2\.100000\./, 'par défaut : 100 000 itérations');
  console.log(`     (dérivation à 600 000 itérations : ${ms} ms)`);
  // ancien format (HKDF, sans sel propre) : déchiffrable
  const enc = new TextEncoder(); const b64u = (x) => Buffer.from(x).toString('base64url');
  const base = await crypto.subtle.importKey('raw', enc.encode(rt.env.APP_PASSWORD), 'HKDF', false, ['deriveKey']);
  const k = await crypto.subtle.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt: enc.encode('ecampus-open/secret/v1'), info: enc.encode('aes-gcm') }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt']);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const legacy = `${b64u(iv)}.${b64u(new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, k, enc.encode('ancien'))))}`;
  assert.equal(await decryptSecret(legacy), 'ancien');
  const old = rt.env.APP_PASSWORD; rt.env.APP_PASSWORD = 'autre'; await assert.rejects(decryptSecret(a), /illisible/); rt.env.APP_PASSWORD = old;
});

test('variables du Worker : seules les valeurs textuelles sont retirées ou remplacées', async () => {
  const { syncEnv } = await import('../server/envheader.mjs');
  const binding = { exemple: true };
  const env = { A: 'a', LIAISON: binding, B: 'b' };
  syncEnv(env, { A: 'a2' });
  assert.deepEqual(env, { A: 'a2', LIAISON: binding });
});

test('cookies : suppressions, expiration et chemin respectés', async () => {
  const { CookieJar } = await import('../server/http-session.mjs');
  const j = new CookieJar();
  j.store('h.test', ['sid=1; Path=/', 'idp=2; Path=/idp', 'vieux=3; Path=/', 'courte=4; Max-Age=60']);
  assert.equal(j.header('h.test', '/idp/login'), 'sid=1; idp=2; vieux=3; courte=4');
  assert.equal(j.header('h.test', '/autre'), 'sid=1; vieux=3; courte=4', 'cookie de chemin /idp non envoyé ailleurs');
  j.store('h.test', ['vieux=; Max-Age=0', 'sid=; Expires=Thu, 01 Jan 1970 00:00:00 GMT; Path=/', 'courte=4; Max-Age=-1']);
  assert.equal(j.header('h.test', '/idp/login'), 'idp=2', 'les cookies supprimés par le serveur ne sont plus renvoyés');
  assert.equal(j.header('autre.test', '/'), '', 'cookies propres à chaque hôte');
});

// ---- Routes : connexion à l'appli pour les tests qui passent par l'API
const { createApp } = await import('../server/app.mjs');
const app = createApp();
const json = (b) => ({ method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) });
const put = (path, b, cookie) => app.request(path, { method: 'PUT', headers: { 'content-type': 'application/json', cookie }, body: JSON.stringify(b) });
const session = async () => (await app.request('/api/auth/login', json({ password: 'mdp-test' }))).headers.get('set-cookie').split(';')[0];

test('notes : une page de maintenance du CAS donne un 502 et ne compte pas dans le blocage', async () => {
  const cookie = await session();
  rt.sql.prepare("DELETE FROM meta WHERE key = 'scodoc_fail'").run();
  for (let i = 0; i < 6; i++) {
    const r = await put('/api/settings/scodoc', { username: 'etudiant', password: 'maintenance' }, cookie);
    assert.equal(r.status, 502, `essai ${i + 1}`);
  }
  assert.equal(JSON.parse(getMeta('scodoc_fail') || '{"n":0}').n, 0, 'aucun échec compté');
  const bad = await put('/api/settings/scodoc', { username: 'etudiant', password: 'mauvais' }, cookie);
  assert.equal(bad.status, 400, 'un vrai refus reste un refus');
  assert.ok(getMeta('scodoc_fail'), 'et lui est compté');
  rt.sql.prepare("DELETE FROM meta WHERE key = 'scodoc_fail'").run();
});

test('renouvellement du token en fin de tranche : reporté à la tranche suivante, sans fausse erreur', async () => {
  const { saveCredentials } = await import('../server/scodoc.mjs');
  const { requestTasks } = await import('../core/sync.mjs');
  await saveCredentials('etudiant', 'mot-de-passe-fictif');
  for (const k of ['renew_error', 'renew_last_try', 'renew_last', 'sync_state', 'notes_on', 'sync_error']) setMeta(k, '');
  setMeta('renew_token', '1');
  setMeta('ical_url', feed);
  await fetch(`${mock.url}/__rotate?to=00112233445566778899aabbccddeeff`);
  assert.notEqual(getMeta('ecampus_token'), '00112233445566778899aabbccddeeff');
  setMeta('ecampus_token', MOCK_TOKEN); // l'ancien token, désormais refusé
  rt.env.ECAMPUS_TOKEN = '';
  // Tranche déjà entamée (la tâche « ical » a consommé un appel) puis token refusé : le renouvellement coûterait trop.
  await requestTasks('test', ['ical', 'calendar:0']);
  const first = await sync.stepSync({ budget: 10 });
  assert.equal(first.done, false, 'la tranche s’arrête proprement');
  assert.equal(getMeta('renew_error') ?? '', '', 'pas de fausse erreur de renouvellement');
  assert.equal(getMeta('renew_last_try') ?? '', '', 'aucune tentative de connexion n’a eu lieu');
  assert.ok(await sync.isSyncing(), 'la synchro continue');
  assert.equal(JSON.parse(getMeta('sync_state')).renewTried, undefined);
  while (!(await sync.stepSync({ budget: 10 })).done);
  assert.equal(getMeta('ecampus_token'), '00112233445566778899aabbccddeeff', 'renouvelé dans la tranche suivante');
  assert.equal(getMeta('sync_error') ?? '', '');
  await fetch(`${mock.url}/__rotate`); await fetch(`${mock.url}/__rotate?to=${MOCK_TOKEN}`);
  setMeta('ecampus_token', MOCK_TOKEN); setMeta('renew_token', ''); setMeta('ical_url', '');
  rt.env.ECAMPUS_TOKEN = MOCK_TOKEN;
});

test('message d’erreur du lien iCal : une seule fois la ponctuation', async () => {
  const { checkIcal } = await import('../core/ical.mjs');
  const flag = rt.env.ALLOW_LOCAL_HTTP; delete rt.env.ALLOW_LOCAL_HTTP;
  try {
    for (const url of ['https://10.0.0.5/x.ics', 'https://localhost/x.ics']) await assert.rejects(checkIcal(url), (e) => !/\.\./.test(e.message), url);
  } finally { rt.env.ALLOW_LOCAL_HTTP = flag; }
  await assert.rejects(checkIcal('https://celcat.invalide.test/x.ics'), (e) => !/\.\./.test(e.message) && /Vérifie le lien/.test(e.message));
});

test('adresses réservées : bancs d’essai, NAT64, 6to4, Teredo, adresses mappées', async () => {
  const { privateAddress } = await import('../server/net.mjs');
  for (const ip of ['198.18.0.1', '198.19.255.254', '192.0.0.8', '192.0.2.1', '198.51.100.7', '203.0.113.9', '64:ff9b::7f00:1', '64:ff9b:1::1', '2002:c000:0204::1', '2001:0:4136:e378:8000:63bf:3fff:fdd2', '2001::1', '::ffff:7f00:1', '::ffff:10.0.0.1', 'fd12:3456::1', 'fe80::1']) {
    assert.equal(privateAddress(ip), true, ip);
  }
  for (const ip of ['93.184.216.34', '8.8.8.8', '198.17.0.1', '198.20.0.1', '2606:4700:4700::1111', '2001:4860:4860::8888']) assert.equal(privateAddress(ip), false, ip);
});

test('notes : « oublier » dit ce qui reste actif, identifiants de la configuration comprise', async () => {
  const { saveCredentials, notesSource } = await import('../server/scodoc.mjs');
  const { renewState } = await import('../server/renew.mjs');
  const cookie = await session();
  const del = () => app.request('/api/settings/scodoc', { method: 'DELETE', headers: { cookie } }).then((r) => r.json());
  // identifiants gardés dans l'appli, renouvellement actif : ils restent pour le token
  await saveCredentials('etudiant', 'mot-de-passe-fictif'); setMeta('notes_on', '1'); setMeta('renew_token', '1');
  assert.equal(notesSource(), 'app');
  assert.deepEqual(await del(), { ok: true, stillOn: false, keptForRenew: true });
  assert.equal(notesSource(), null);
  // identifiants dans la configuration du serveur : oublier ne les retire pas
  setMeta('renew_token', ''); rt.env.UVSQ_USER = 'etudiant'; rt.env.UVSQ_PASSWORD_B64 = Buffer.from('mot-de-passe-fictif').toString('base64');
  assert.equal(notesSource(), 'env');
  assert.deepEqual(await del(), { ok: true, stillOn: true, keptForRenew: false });
  delete rt.env.UVSQ_USER; delete rt.env.UVSQ_PASSWORD_B64;
  const ov = (await (await app.request('/api/overview', { headers: { cookie } })).json()).setup;
  assert.equal(ov.notesFrom, null);
  assert.equal(typeof renewState().on, 'boolean');
});

test('SSO_IDP invalide : message clair et 400 plutôt qu’un 502 générique', async () => {
  rt.env.SSO_IDP = '(';
  try {
    const { tokenFromCredentials, SsoError } = await import('../server/sso.mjs');
    await assert.rejects(tokenFromCredentials({ username: 'etudiant', password: 'mot-de-passe-fictif' }), (e) => e instanceof SsoError && /SSO_IDP/.test(e.message));
    const cookie = await session();
    rt.sql.prepare("DELETE FROM meta WHERE key = 'sso_fail'").run();
    const r = await app.request('/api/token/login', { method: 'POST', headers: { 'content-type': 'application/json', cookie }, body: JSON.stringify({ username: 'etudiant', password: 'mot-de-passe-fictif' }) });
    assert.equal(r.status, 400);
    assert.match((await r.json()).error, /SSO_IDP/);
  } finally { delete rt.env.SSO_IDP; }
});

test('renouvellement : échec passager = nouvel essai au bout de 10 minutes ; l’erreur disparaît quand la synchro réussit', async () => {
  const { renewToken } = await import('../server/renew.mjs');
  const { saveCredentials } = await import('../server/scodoc.mjs');
  await saveCredentials('etudiant', 'mot-de-passe-fictif');
  for (const k of ['renew_last', 'sync_state', 'sync_error']) setMeta(k, '');
  setMeta('renew_token', '1');
  setMeta('renew_error', 'Connexion à eCampus : ECONNRESET'); // échec passager
  setMeta('renew_last_try', Math.floor(Date.now() / 1000) - 120);
  assert.equal((await renewToken()).ok, false, 'trop tôt : pas de nouvel essai (2 min)');
  setMeta('renew_last_try', Math.floor(Date.now() / 1000) - 11 * 60);
  assert.equal((await renewToken()).ok, true, 'dix minutes plus tard : l’essai a lieu');
  assert.equal(getMeta('renew_error'), '');
  // une erreur ancienne reste affichée tant qu'aucune synchro n'a réussi : la fin d'une synchro réussie l'efface
  setMeta('renew_error', 'ancienne erreur');
  setMeta('ecampus_token', MOCK_TOKEN);
  await fetch(`${mock.url}/__rotate?to=${MOCK_TOKEN}`);
  rt.sql.prepare("DELETE FROM meta WHERE key = 'sync_state'").run();
  await sync.syncAll({ reason: 'après erreur' });
  assert.equal(getMeta('renew_error'), '', 'synchro réussie : erreur de renouvellement effacée');
  setMeta('renew_token', '');
});
