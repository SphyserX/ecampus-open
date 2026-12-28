import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { freshRuntime } from './helpers.mjs';
import { startMock } from './mock-server.mjs';
import { MOCK_TOKEN } from '../scripts/mock-moodle.mjs';
import { formsOf, idpLinks } from '../server/sso.mjs';

const mock = await startMock();
after(() => mock.close());
const rt = freshRuntime({ ECAMPUS_URL: mock.url });
const { tokenFromCredentials, SsoError } = await import('../server/sso.mjs');

test('connexion automatique : identifiants valides, le token d’eCampus est rendu', async () => {
  assert.equal(await tokenFromCredentials({ username: 'etudiant', password: 'mot-de-passe-fictif' }), MOCK_TOKEN);
});

test('mauvais mot de passe : refus clair, le mot de passe n’apparaît nulle part', async () => {
  const bad = 'Secret-Faux-123';
  await assert.rejects(tokenFromCredentials({ username: 'etudiant', password: bad }), (e) => e instanceof SsoError && /refusé/.test(e.message) && !e.message.includes(bad));
});

test('établissement introuvable : le message liste les choix possibles', async () => {
  rt.env.SSO_IDP = 'Nulle part';
  await assert.rejects(tokenFromCredentials({ username: 'etudiant', password: 'x' }), (e) => /introuvable parmi : Université Paris-Saclay, Université de Versailles/.test(e.message));
  rt.env.SSO_IDP = 'Paris-Saclay';
  assert.equal(await tokenFromCredentials({ username: 'etudiant', password: 'mot-de-passe-fictif' }), MOCK_TOKEN, 'SSO_IDP choisit bien le lien de l’autre établissement');
  delete rt.env.SSO_IDP;
});

test('champs vides refusés avant tout appel réseau', async () => {
  const before = mock.state.calls;
  await assert.rejects(tokenFromCredentials({ username: '', password: '' }), /requis/);
  assert.equal(mock.state.calls, before);
});

test('lecture des formulaires : entités HTML décodées (SAMLResponse en base64)', () => {
  const f = formsOf('<form method="POST" action="/a?x=1&amp;y=2"><input type="hidden" name="SAMLResponse" value="ab&#x2B;c&#x3D;&#x3D;"><input name="vide"></form>');
  assert.equal(f[0].action, '/a?x=1&y=2');
  assert.equal(f[0].method, 'post');
  assert.equal(f[0].fields.SAMLResponse, 'ab+c==');
  const l = idpLinks('<a class="x" href="/auth/saml2/login.php?idp=1&amp;wants=2">  UVSQ <b>test</b> </a><a href="/autre">non</a>', 'https://site.test/login/index.php');
  assert.deepEqual(l, [{ name: 'UVSQ test', url: 'https://site.test/auth/saml2/login.php?idp=1&wants=2' }]);
});

// Variantes de passerelle que le vrai CAS peut produire : la connexion doit s'en accommoder, ou expliquer où elle s'arrête.
for (const style of ['single', 'meta', 'js', 'consent']) {
  test(`passerelle « ${style} » : le token est rendu`, async () => {
    const m = await startMock({ samlStyle: style });
    try {
      freshRuntime({ ECAMPUS_URL: m.url });
      assert.equal(await tokenFromCredentials({ username: 'etudiant', password: 'mot-de-passe-fictif' }), MOCK_TOKEN);
    } finally { m.close(); freshRuntime({ ECAMPUS_URL: mock.url }); }
  });
}

test('page sans suite : message avec les étapes et la structure, sans identifiant ni mot de passe', async () => {
  const m = await startMock({ samlStyle: 'dead' });
  try {
    freshRuntime({ ECAMPUS_URL: m.url });
    const pw = 'mot-de-passe-fictif';
    await assert.rejects(tokenFromCredentials({ username: 'etudiant', password: pw }), (e) => {
      assert.match(e.message, /n'a pas renvoyé le token/);
      assert.match(e.message, /Étapes : .*302 127\.0\.0\.1:\d+\/cas\/login.*200 127\.0\.0\.1:\d+\/saml\/bridge/);
      assert.match(e.message, /sans formulaire/);
      assert.equal(e.message.includes(pw), false);
      assert.equal(e.message.includes('ticket='), false, 'aucun paramètre d’adresse dans le diagnostic');
      return true;
    });
  } finally { m.close(); freshRuntime({ ECAMPUS_URL: mock.url }); }
});

test('lecture HTML : guillemets simples, redirections meta et JavaScript', async () => {
  const { htmlRedirect } = await import('../server/sso.mjs');
  const f = formsOf("<form method='POST' action='/a'><input type='hidden' name='SAMLResponse' value='x&#x2B;y'/><input name=sans_guillemets value=1></form>");
  assert.equal(f[0].action, '/a');
  assert.equal(f[0].fields.SAMLResponse, 'x+y');
  assert.equal(f[0].fields.sans_guillemets, '1');
  assert.equal(htmlRedirect('<meta http-equiv="refresh" content="0;URL=/suite?a=1&amp;b=2">'), '/suite?a=1&b=2');
  assert.equal(htmlRedirect("<script>window.location.replace('/vers')</script>"), '/vers');
  assert.equal(htmlRedirect("<script>document.location = \"/ici\"</script>"), '/ici');
  assert.equal(htmlRedirect('<p>rien</p>'), null);
});

test('consentement Shibboleth : cases par défaut, sans mémoriser, jamais le bouton « Refuser »', async () => {
  const { consentBody } = await import('../server/sso.mjs');
  const html = `<form action="/idp/x?execution=e1s2" method="post"><input type="hidden" name="csrf_token" value="abc">
    <input type="checkbox" name="_shib_idp_consentIds" value="a" checked><input type="checkbox" name="_shib_idp_consentIds" value="b">
    <input type="radio" name="_shib_idp_consentOptions" value="_shib_idp_doNotRememberConsent" checked>
    <input type="radio" name="_shib_idp_consentOptions" value="_shib_idp_globalConsent">
    <button name="_eventId_AttributeReleaseRejected" value="Refuser"></button><button name="_eventId_proceed" value="Accepter"></button></form>`;
  const body = consentBody(formsOf(html)[0]);
  assert.deepEqual([...body.entries()], [['csrf_token', 'abc'], ['_shib_idp_consentIds', 'a'], ['_shib_idp_consentOptions', '_shib_idp_doNotRememberConsent'], ['_eventId_proceed', 'Accepter']]);
  assert.equal(consentBody(formsOf('<form><input name="x" value="1"></form>')[0]), null, 'un autre formulaire n’est pas un consentement');
});
