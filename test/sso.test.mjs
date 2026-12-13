import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { freshRuntime } from './helpers.mjs';
import { startMock } from './mock-server.mjs';
import { MOCK_TOKEN } from '../scripts/mock-moodle.mjs';
import { formsOf, idpLinks } from '../src/sso.mjs';

const mock = await startMock();
after(() => mock.close());
const rt = freshRuntime({ ECAMPUS_URL: mock.url });
const { tokenFromCredentials, SsoError } = await import('../src/sso.mjs');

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
