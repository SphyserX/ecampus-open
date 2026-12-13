// Cas limites : tâches demandées pendant une synchro, refus du CAS, identifiants refusés ou illisibles, adresses internes, chiffrement, cookies.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { freshRuntime } from './helpers.mjs';
import { startMock } from './mock-server.mjs';
import { MOCK_TOKEN } from '../scripts/mock-moodle.mjs';

const mock = await startMock({ courses: 3 });
after(() => mock.close());
const rt = freshRuntime({ ECAMPUS_URL: mock.url, ECAMPUS_TOKEN: MOCK_TOKEN, ALLOW_LOCAL_HTTP: '1', SCODOC_URL: `${mock.url}/scodoc`, APP_PASSWORD: 'mdp-test' });
const sync = await import('../src/sync.mjs');
const { getMeta, setMeta } = await import('../src/db.mjs');
const feed = `${mock.url}/cal/ical/G1-FICTIF/schedule.ics`;
const rows = () => rt.db.prepare('SELECT COUNT(*) n FROM timetable').get().n;

test('tâche demandée pendant qu’une étape tourne : elle n’est pas perdue', async () => {
  setMeta('ical_url', feed);
  rt.db.exec('DELETE FROM timetable');
  rt.db.prepare("DELETE FROM meta WHERE key = 'sync_state'").run();
  assert.equal(sync.startSync('longue'), true);
  // La synchro en est à son avant-dernière tâche quand le lien arrive : l'étape « ical » est déjà passée.
  const st = JSON.parse(getMeta('sync_state')); st.queue = ['calendar:0', 'finish']; setMeta('sync_state', JSON.stringify(st));
  const running = sync.stepSync();
  assert.equal(sync.requestTasks('ical', ['ical']), true);
  while (!(await running).done) { /* tranche suivante */ }
  while (sync.isSyncing()) await sync.stepSync();
  assert.equal(rows(), 3, 'l’emploi du temps a été relu malgré la demande tardive');
});

test('demande de tâche une fois la synchro terminée : une nouvelle file est créée, rien n’est ressuscité', async () => {
  rt.db.prepare("DELETE FROM meta WHERE key = 'sync_state'").run();
  assert.equal(sync.isSyncing(), false);
  assert.equal(sync.requestTasks('ical', ['ical']), true);
  assert.deepEqual(JSON.parse(getMeta('sync_state')).queue, ['ical', 'done']);
  while (sync.isSyncing()) await sync.stepSync();
  assert.equal(sync.isSyncing(), false);
});

test('page d’erreur dont le titre contient « refusé » : pas pris pour un mot de passe refusé', async () => {
  const m = await startMock({ samlStyle: 'titre' });
  try {
    freshRuntime({ ECAMPUS_URL: m.url, APP_PASSWORD: 'mdp-test' });
    const { tokenFromCredentials, SsoRefusedError } = await import('../src/sso.mjs');
    await assert.rejects(tokenFromCredentials({ username: 'etudiant', password: 'mot-de-passe-fictif' }), (e) => !(e instanceof SsoRefusedError) && /Accès refusé/.test(e.message));
    await assert.rejects(tokenFromCredentials({ username: 'etudiant', password: 'faux' }), (e) => e instanceof SsoRefusedError, 'un vrai refus du CAS est bien reconnu');
    // Le renouvellement automatique reste actif après une page de maintenance.
    const { setMeta: sm, getMeta: gm } = await import('../src/db.mjs');
    const { saveCredentials } = await import('../src/scodoc.mjs');
    await saveCredentials('etudiant', 'mot-de-passe-fictif'); sm('renew_token', '1');
    const { renewToken } = await import('../src/renew.mjs');
    const r = await renewToken();
    assert.equal(r.ok, false);
    assert.equal(gm('renew_token'), '1', 'renouvellement toujours actif');
    assert.doesNotMatch(gm('renew_error'), /désactivé/);
  } finally { m.close(); freshRuntime({ ECAMPUS_URL: mock.url, ECAMPUS_TOKEN: MOCK_TOKEN, ALLOW_LOCAL_HTTP: '1', SCODOC_URL: `${mock.url}/scodoc`, APP_PASSWORD: 'mdp-test' }); }
});

test('notes : mot de passe refusé = une seule tentative, puis arrêt jusqu’à ce que les identifiants changent', async () => {
  const { saveCredentials, syncScodoc } = await import('../src/scodoc.mjs');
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
});

test('lien iCal vers le réseau interne refusé, redirections contrôlées', async () => {
  const { checkIcal } = await import('../src/ical.mjs');
  for (const bad of ['https://192.168.1.10/x.ics', 'https://10.0.0.5/x.ics', 'https://169.254.169.254/x', 'https://[::1]/x.ics', 'https://localhost.localdomain/x.ics', 'https://serveur.local/x.ics', 'https://intranet/x.ics', 'https://172.20.0.2/x.ics', 'https://100.64.0.1/x.ics']) {
    await assert.rejects(checkIcal(bad), /réseau local|interne/, bad);
  }
  assert.match(await checkIcal(`${mock.url}/cal/redirect-ok`), /BEGIN:VCALENDAR/, 'redirection vers le flux suivie');
  await assert.rejects(checkIcal(`${mock.url}/cal/redirect-interne`), /réseau local|interne/, 'redirection vers une adresse interne refusée');
});

test('notes : une page de maintenance du CAS (sans formulaire) n’est pas un refus d’identifiants', async () => {
  const { saveCredentials, syncScodoc, CredentialsRefused, AuthError } = await import('../src/scodoc.mjs');
  await saveCredentials('etudiant', 'maintenance');
  setMeta('notes_on', '1');
  await assert.rejects(syncScodoc(), (e) => e instanceof AuthError && !(e instanceof CredentialsRefused));
  assert.equal(getMeta('scodoc_blocked') ?? '', '', 'pas de blocage');
  const calls = rt.calls;
  await assert.rejects(syncScodoc(), AuthError);
  assert.ok(rt.calls > calls, 'la tentative suivante a bien lieu');
});

test('notes : identifiants vérifiés et enregistrés à nouveau, le blocage est levé même s’ils sont identiques', async () => {
  const { saveCredentials, syncScodoc, disableNotes, clearCredentials } = await import('../src/scodoc.mjs');
  await saveCredentials('etudiant', 'mot-de-passe-fictif');
  setMeta('notes_on', '1');
  const print = async () => { const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode('etudiant\0mot-de-passe-fictif')); return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join(''); };
  setMeta('scodoc_blocked', await print());
  assert.equal((await syncScodoc()).blocked, true);
  await saveCredentials('etudiant', 'mot-de-passe-fictif');
  assert.equal((await syncScodoc()).semestres, 1, 'même identifiants, saisis et vérifiés : la synchro repart');
  setMeta('scodoc_blocked', 'x'); disableNotes(); assert.equal(getMeta('scodoc_blocked'), '');
  setMeta('scodoc_blocked', 'x'); clearCredentials(); assert.equal(getMeta('scodoc_blocked'), '');
});

test('notes : identifiants gardés mais illisibles : erreur visible, pas de silence', async () => {
  const { syncScodoc } = await import('../src/scodoc.mjs');
  setMeta('scodoc_user', 'etudiant'); setMeta('scodoc_pass', 'v2.1000.AAAA.AAAA.AAAA'); setMeta('notes_on', '1'); setMeta('scodoc_error', '');
  await assert.rejects(syncScodoc(), /illisible/);
  assert.match(getMeta('scodoc_error'), /illisibles.*Réglages, Notes/);
});

test('adresses internes : point final, majuscules, noms qui se résolvent vers le réseau local', async () => {
  const { checkIcal } = await import('../src/ical.mjs');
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
  const { encryptSecret, decryptSecret } = await import('../src/secret.mjs');
  rt.env.SECRET_KDF_ITERATIONS = '2000';
  const a = await encryptSecret('valeur'), b = await encryptSecret('valeur');
  assert.match(a, /^v2\.2000\.[\w-]+\.[\w-]+\.[\w-]+$/);
  assert.notEqual(a.split('.')[2], b.split('.')[2], 'sel différent à chaque chiffrement');
  assert.equal(await decryptSecret(a), 'valeur');
  delete rt.env.SECRET_KDF_ITERATIONS;
  assert.equal(await decryptSecret(a), 'valeur', 'le nombre d’itérations vient du blob, pas de la configuration');
  const t0 = Date.now(); const real = await encryptSecret('x'); const ms = Date.now() - t0;
  assert.match(real, /^v2\.600000\./, 'par défaut : 600 000 itérations');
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
  const { syncEnv } = await import('../src/envheader.mjs');
  const binding = { exemple: true };
  const env = { A: 'a', LIAISON: binding, B: 'b' };
  syncEnv(env, { A: 'a2' });
  assert.deepEqual(env, { A: 'a2', LIAISON: binding });
});

test('cookies : suppressions, expiration et chemin respectés', async () => {
  const { CookieJar } = await import('../src/http-session.mjs');
  const j = new CookieJar();
  j.store('h.test', ['sid=1; Path=/', 'idp=2; Path=/idp', 'vieux=3; Path=/', 'courte=4; Max-Age=60']);
  assert.equal(j.header('h.test', '/idp/login'), 'sid=1; idp=2; vieux=3; courte=4');
  assert.equal(j.header('h.test', '/autre'), 'sid=1; vieux=3; courte=4', 'cookie de chemin /idp non envoyé ailleurs');
  j.store('h.test', ['vieux=; Max-Age=0', 'sid=; Expires=Thu, 01 Jan 1970 00:00:00 GMT; Path=/', 'courte=4; Max-Age=-1']);
  assert.equal(j.header('h.test', '/idp/login'), 'idp=2', 'les cookies supprimés par le serveur ne sont plus renvoyés');
  assert.equal(j.header('autre.test', '/'), '', 'cookies propres à chaque hôte');
});
