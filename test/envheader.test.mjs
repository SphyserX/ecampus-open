import { test } from 'node:test';
import assert from 'node:assert/strict';
import { encodeEnv, decodeEnv, syncEnv } from '../src/envheader.mjs';

test('variables : aller-retour exact, accents et symboles compris', () => {
  const vars = { APP_PASSWORD: 'mot de passe é€ "guillemets" \\ ✓', ECAMPUS_URL: 'https://ecampus.exemple.test' };
  assert.deepEqual(decodeEnv(encodeEnv(vars)), vars);
});

test('en-tête illisible ou de mauvaise forme : ignoré', () => {
  for (const bad of ['', '%%%', btoa('pas du json'), btoa('["liste"]'), btoa('42')]) assert.equal(decodeEnv(bad), null, bad);
});

test('mise à jour en place : valeurs changées, clés supprimées, références conservées', () => {
  const env = { APP_PASSWORD: 'ancien', ICAL_URL: 'https://a.test/x.ics', ECAMPUS_URL: 'https://e.test' };
  const same = env;
  syncEnv(env, { APP_PASSWORD: 'nouveau', ECAMPUS_URL: 'https://e.test', NOMBRE: 3 });
  assert.equal(env, same);
  assert.deepEqual(env, { APP_PASSWORD: 'nouveau', ECAMPUS_URL: 'https://e.test' }, 'ICAL_URL retiré, valeur non textuelle ignorée');
});
