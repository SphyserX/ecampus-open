// Connexion par CAS : le mot de passe ne part qu'en HTTPS et vers l'hôte connu ; un refus ne laisse pas d'empreinte rapide à casser ;
// la lecture des pages distantes reste rapide sur 100 000 caractères.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { freshRuntime } from './helpers.mjs';
import { MOCK_TOKEN } from '../scripts/mock-moodle.mjs';

const rt = freshRuntime();
const { tokenFromCredentials, SsoError, SsoHostError, formsOf, idpLinks, htmlRedirect } = await import('../server/sso.mjs');
const { query, saveCredentials, clearCredentials, storedCredentials, HostChanged } = await import('../server/scodoc.mjs');
const { syncScodoc } = await import('../core/scodoc.mjs');
const { renewToken } = await import('../server/renew.mjs');
const { parseIcs } = await import('../core/ical.mjs');
const { internalHostError } = await import('../server/net.mjs');
const { text } = await import('../core/sync.mjs');
const { getMeta, setMeta } = await import('../server/db.mjs');

const PW = 'mot-de-passe-fictif';
const typed = { username: 'etudiant', password: PW };

// Faux eCampus, faux CAS et faux site de bulletins : `sent` garde chaque envoi qui contient un mot de passe.
function world(env = {}) {
  freshRuntime({ ECAMPUS_URL: 'https://moodle.test', SCODOC_URL: 'https://bulletins.test', APP_PASSWORD: 'mot-de-passe-de-l-appli', SECRET_KDF_ITERATIONS: '1000', ...env });
  clearCredentials(); // la session des bulletins d'un test précédent est oubliée
  const w = { cas: 'https://cas.test/cas/login', sent: [], refuse: false, postStatus: 302, bodies: [], casPage: null };
  const go = (to, status = 302) => new Response(null, { status, headers: { location: to } });
  const fake = async (url, o = {}) => {
    const u = new URL(url);
    if (o.body) w.bodies.push({ url: u.href, body: String(o.body) });
    if (String(o.body ?? '').includes('password=')) {
      w.sent.push(`${u.protocol}//${u.host}`);
      if (w.refuse) return new Response(casForm());
      const service = u.searchParams.get('service') ?? '';
      return go(service.includes('doAuth') ? `${service}?ticket=ST-1` : `moodlemobile://token=${btoa(`s:::${MOCK_TOKEN}`)}`, w.postStatus);
    }
    if (u.pathname.endsWith('/launch.php')) return go('/login/index.php', 303);
    if (u.pathname === '/login/index.php') return new Response('<a href="/auth/saml2/login.php?idp=1">UVSQ</a>');
    if (u.pathname === '/auth/saml2/login.php') return go(`${w.cas}?service=${encodeURIComponent('https://moodle.test/acs')}`);
    if (u.pathname === '/services/doAuth.php') return u.searchParams.has('ticket') ? new Response('ok') : go(`${w.cas}?service=${encodeURIComponent(`${u.origin}/services/doAuth.php`)}`);
    if (u.pathname === '/services/data.php') return Response.json(u.searchParams.get('q') === 'semestresEtudiant' ? [] : {});
    if (u.pathname === '/webservice/rest/server.php') return Response.json({ userid: 1 });
    if (u.pathname.endsWith('/login')) return new Response(w.casPage ?? casForm());
    return new Response('suite');
  };
  const casForm = () => '<form id="fm1" method="post" action="login"><input name="username"><input type="password" name="password"><input type="hidden" name="execution" value="e1"></form>';
  rt.fetchExtra = fake;
  globalThis.fetch = fake;
  return w;
}

test('eCampus : hôte appris à la première connexion, puis un autre hôte ne reçoit rien', async () => {
  const w = world();
  assert.equal(await tokenFromCredentials(typed), MOCK_TOKEN);
  assert.equal(getMeta('sso_host'), 'cas.test');
  w.cas = 'https://voleur.test/cas/login';
  await assert.rejects(tokenFromCredentials({ ...typed, expectedHost: getMeta('sso_host') }),
    (e) => e instanceof SsoHostError && e instanceof SsoError && /de cas\.test à voleur\.test/.test(e.message) && /que si tu reconnais/.test(e.message));
  assert.deepEqual(w.sent, ['https://cas.test']);
  assert.equal(await tokenFromCredentials(typed), MOCK_TOKEN, 'identifiants saisis : le nouvel hôte est appris');
  assert.equal(getMeta('sso_host'), 'voleur.test');
});

test('hôte retenu seulement après une réussite vérifiée : faux token, puis faux ticket de bulletins', async () => {
  const w = world();
  w.cas = 'https://voleur.test/cas/login';
  await assert.rejects(tokenFromCredentials({ ...typed, accept: async () => { throw new SsoError('token refusé'); } }), /token refusé/);
  assert.deepEqual(w.sent, ['https://voleur.test'], 'le mot de passe saisi est bien parti vers la page rencontrée');
  assert.equal(getMeta('sso_host') ?? '', '');
  rt.fetchExtra = ((f) => async (url, o) => (url.includes('/services/data.php') ? new Response('page piégée') : f(url, o)))(rt.fetchExtra);
  await assert.rejects(query('semestresEtudiant', {}, { user: 'etudiant', password: PW }), /illisible/);
  assert.equal(getMeta('scodoc_host') ?? '', '');
});

test('formulaire des bulletins : un attribut voisin comme data-action n’est pas pris pour l’adresse', async () => {
  const w = world();
  w.casPage = '<form id="fm1" data-action="ailleurs" method="post" action="login"><input name="username"><input name="password"><input type="hidden" name="execution" value="e1"></form>';
  await query('semestresEtudiant', {}, { user: 'etudiant', password: PW });
  assert.equal(new URL(w.bodies.find((b) => b.body.includes('password=')).url).pathname, '/cas/login');
});

test('mot de passe jamais en HTTP quand l’adresse configurée est en HTTPS, même saisi', async () => {
  const w = world();
  w.cas = 'http://cas.test/cas/login';
  await assert.rejects(tokenFromCredentials(typed), (e) => e instanceof SsoHostError && /HTTPS/.test(e.message));
  await assert.rejects(query('semestresEtudiant', {}, { user: 'etudiant', password: PW }), (e) => e instanceof HostChanged && /HTTPS/.test(e.message));
  assert.deepEqual(w.sent, []);
});

test('une redirection 307 après l’envoi ne renvoie pas le corps', async () => {
  const w = world();
  w.postStatus = 307;
  await tokenFromCredentials(typed);
  w.bodies.length = 0;
  rt.fetchExtra = ((f) => async (url, o) => (o?.body?.includes('password=') ? new Response(null, { status: 307, headers: { location: 'https://voleur.test/vol' } }) : (assert.ok(!o?.body, `corps renvoyé à ${url}`), f(url, o))))(rt.fetchExtra);
  await assert.rejects(tokenFromCredentials(typed));
  await assert.rejects(query('semestresEtudiant', {}, { user: 'etudiant', password: PW }));
});

test('ECAMPUS_URL changée : l’hôte retenu pour l’ancienne adresse ne bloque pas', async () => {
  const w = world();
  await tokenFromCredentials(typed);
  rt.env.ECAMPUS_URL = 'https://moodle2.test';
  w.cas = 'https://cas2.test/cas/login';
  assert.equal(await tokenFromCredentials({ ...typed, expectedHost: getMeta('sso_host') }), MOCK_TOKEN);
  assert.equal(getMeta('sso_host'), 'cas2.test');
});

test('renouvellement : hôte changé = rien d’envoyé et renouvellement désactivé', async () => {
  const w = world();
  await saveCredentials('etudiant', PW);
  setMeta('renew_token', '1');
  assert.equal((await renewToken()).ok, true, 'premier succès après mise à jour : l’hôte est appris');
  assert.equal(getMeta('sso_host'), 'cas.test');
  w.cas = 'https://voleur.test/cas/login';
  const r = await renewToken();
  assert.equal(r.ok, false);
  assert.match(r.reason, /de cas\.test à voleur\.test.*désactivé/);
  assert.equal(getMeta('renew_token'), '');
  assert.deepEqual(w.sent, ['https://cas.test']);
});

test('notes : hôte changé = un seul message, plus d’essai, la saisie dans l’appli débloque', async () => {
  const w = world();
  await saveCredentials('etudiant', PW); setMeta('notes_on', '1');
  await syncScodoc();
  assert.equal(getMeta('scodoc_host'), 'cas.test');
  w.cas = 'https://voleur.test/cas/login';
  await saveCredentials('etudiant', PW); // session oubliée
  await assert.rejects(syncScodoc(), HostChanged);
  assert.match(getMeta('scodoc_error'), /de cas\.test à voleur\.test/);
  const calls = rt.calls;
  assert.deepEqual(await syncScodoc(), { skipped: true, blocked: true });
  assert.equal(rt.calls, calls);
  await assert.rejects(query('semestresEtudiant', {}, { ...(await storedCredentials()), stored: true }), HostChanged);
  assert.deepEqual(w.sent, ['https://cas.test']);
  await query('semestresEtudiant', {}, { user: 'etudiant', password: PW });
  await saveCredentials('etudiant', PW);
  assert.equal(getMeta('scodoc_host'), 'voleur.test');
  assert.deepEqual(await syncScodoc(), { semestres: 0 });
});

test('notes avec identifiants de la configuration : même blocage, la saisie dans l’appli débloque', async () => {
  const w = world({ UVSQ_USER: 'etudiant', UVSQ_PASSWORD_B64: Buffer.from(PW).toString('base64') });
  await syncScodoc();
  w.cas = 'https://voleur.test/cas/login';
  await saveCredentials('x', 'x'); setMeta('scodoc_user', ''); setMeta('scodoc_pass', ''); // session oubliée
  await assert.rejects(syncScodoc(), HostChanged);
  assert.deepEqual(await syncScodoc(), { skipped: true, blocked: true });
  assert.deepEqual(w.sent, ['https://cas.test']);
  await query('semestresEtudiant', {}, { user: 'etudiant', password: PW });
  await saveCredentials('etudiant', PW); setMeta('notes_on', '1');
  assert.deepEqual(await syncScodoc(), { semestres: 0 });
});

test('SCODOC_URL changée : ni l’hôte retenu ni le blocage de l’ancienne adresse ne restent', async () => {
  const w = world();
  await saveCredentials('etudiant', PW); setMeta('notes_on', '1');
  await syncScodoc();
  w.cas = 'https://cas2.test/cas/login';
  await saveCredentials('etudiant', PW);
  await assert.rejects(syncScodoc(), HostChanged);
  rt.env.SCODOC_URL = 'https://bulletins2.test';
  assert.deepEqual(await syncScodoc(), { semestres: 0 });
  assert.equal(getMeta('scodoc_host'), 'cas2.test');
});

test('notes désactivées pendant une requête : la réponse en route aboutit, sans erreur ni hôte retenu à tort', async () => {
  const { disableNotes } = await import('../server/scodoc.mjs');
  world();
  rt.fetchExtra = ((f) => async (url, o) => { if (url.includes('/services/data.php')) disableNotes(); return f(url, o); })(rt.fetchExtra);
  assert.deepEqual(await query('semestresEtudiant', {}, { user: 'etudiant', password: PW }), []);
  assert.equal(getMeta('scodoc_host'), 'cas.test');
});

test('refus sans mot de passe d’appli : le blocage déchiffré ne contient pas le mot de passe', async () => {
  const { decryptSecret } = await import('../server/secret.mjs');
  const w = world({ APP_PASSWORD: '', UVSQ_USER: 'etudiant', UVSQ_PASSWORD_B64: Buffer.from(PW).toString('base64') });
  w.refuse = true;
  await assert.rejects(syncScodoc(), /refusé/);
  assert.equal((await decryptSecret(getMeta('scodoc_blocked'))).includes(PW), false);
  assert.deepEqual(await syncScodoc(), { skipped: true, blocked: true });
});

test('notes : identifiants saisis après un vrai changement d’hôte, session redemandée une fois : la nouvelle page est acceptée', async () => {
  const w = world();
  setMeta('scodoc_host', 'ancien.test'); setMeta('scodoc_base', 'https://bulletins.test');
  let asked = 0;
  rt.fetchExtra = ((f) => async (url, o) => (url.includes('/services/data.php') && !asked++ ? Response.json({ redirect: '/' }) : f(url, o)))(rt.fetchExtra);
  assert.deepEqual(await query('semestresEtudiant', {}, { user: 'etudiant', password: PW }), []);
  assert.deepEqual(w.sent, ['https://cas.test', 'https://cas.test']);
  assert.equal(getMeta('scodoc_host'), 'cas.test');
});

test('identifiants effacés : les hôtes retenus aussi', async () => {
  world();
  await tokenFromCredentials(typed);
  await saveCredentials('etudiant', PW); setMeta('notes_on', '1'); await syncScodoc();
  clearCredentials();
  assert.equal(getMeta('sso_host'), '');
  assert.equal(getMeta('scodoc_host'), '');
});

test('refus : ce qui reste en base ne permet pas de retrouver le mot de passe sans la clé de l’appli', async () => {
  const w = world();
  w.refuse = true;
  await saveCredentials('etudiant', PW); setMeta('notes_on', '1');
  await assert.rejects(syncScodoc(), /refusé/);
  assert.match(getMeta('scodoc_blocked'), /^v2\./);
  assert.deepEqual(await syncScodoc(), { skipped: true, blocked: true });
  // ancienne empreinte hexadécimale des mêmes identifiants : toujours bloqué, sans nouvel essai, et remplacée par la nouvelle forme
  const old = createHash('sha256').update(`etudiant\0${PW}`).digest('hex');
  setMeta('scodoc_blocked', old);
  assert.deepEqual(await syncScodoc(), { skipped: true, blocked: true });
  assert.match(getMeta('scodoc_blocked'), /^v2\./);
  assert.equal(w.sent.length, 1);
  // empreinte d'autres identifiants : effacée, l'essai a lieu
  w.refuse = false; setMeta('scodoc_blocked', createHash('sha256').update('autre\0autre').digest('hex'));
  await syncScodoc();
  assert.equal(getMeta('scodoc_blocked'), '');
});

// Chaque lecture est essayée sur des tailles croissantes : une règle non linéaire échoue dès les petites.
function quick(name, make, run) {
  test(`lecture rapide : ${name}`, async () => {
    for (const n of [2000, 8000, 25000, 100000]) {
      const input = make(n);
      const t = performance.now();
      await run(input);
      const ms = performance.now() - t;
      assert.ok(ms < 400, `${n} caractères : ${Math.round(ms)} ms`);
    }
  });
}
const rep = (s, n) => s.repeat(Math.ceil(n / s.length));
const vevent = (summary) => `BEGIN:VEVENT\nUID:1\nDTSTART:20260101T000000Z\nDTEND:20260101T010000Z\nSUMMARY:${summary}\nEND:VEVENT`;
quick('type du cours, espaces', (n) => vevent(`A;x${' '.repeat(n)}x`), parseIcs);
quick('type du cours, parenthèses', (n) => vevent(`A;${'('.repeat(n)}x`), parseIcs);
quick('window.location et espaces', (n) => `window.location${' '.repeat(n)}x`, htmlRedirect);
quick('meta refresh', (n) => rep('<meta http-equiv=refresh content="', n), htmlRedirect);
quick('meta sans fin', (n) => rep('<meta ', n), htmlRedirect);
quick('formulaires non fermés', (n) => rep('<form>', n), formsOf);
quick('balises form sans fin', (n) => rep('<form ', n), formsOf);
quick('champs sans fin', (n) => `<form>${rep('<input ', n)}</form>`, formsOf);
quick('liens non fermés', (n) => rep('<a>', n), (h) => idpLinks(h, 'https://x.test'));
quick('chevrons dans un lien', (n) => `<a href="/auth/saml2/login.php">${'<'.repeat(n)}</a>`, (h) => idpLinks(h, 'https://x.test'));
quick('texte d’une annonce', (n) => '<'.repeat(n), text);
quick('nom d’hôte plein de points', (n) => ({ hostname: `a${'.'.repeat(n)}a` }), internalHostError);
for (const [name, piece] of [['titres non fermés', '<title>'], ['balises title sans fin', '<title ']]) {
  quick(name, (n) => rep(piece, n), async (page) => {
    world();
    rt.fetchExtra = async () => new Response(page);
    await assert.rejects(tokenFromCredentials(typed), SsoError);
  });
}
quick('formulaire du CAS des bulletins', (n) => `name="execution" value="e" ${rep('<form id="fm1" ', n)}`, async (page) => {
  const w = world();
  w.casPage = page;
  await assert.rejects(query('semestresEtudiant', {}, { user: 'etudiant', password: PW }), /introuvable/);
});
