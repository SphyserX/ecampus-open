import { test } from 'node:test';
import assert from 'node:assert/strict';
import { syncEnv } from '../src/envheader.mjs';

test('mise à jour en place : valeurs changées, clés supprimées, références conservées', () => {
  const env = { APP_PASSWORD: 'ancien', ICAL_URL: 'https://a.test/x.ics', ECAMPUS_URL: 'https://e.test' };
  const same = env;
  syncEnv(env, { APP_PASSWORD: 'nouveau', ECAMPUS_URL: 'https://e.test', NOMBRE: 3 });
  assert.equal(env, same);
  assert.deepEqual(env, { APP_PASSWORD: 'nouveau', ECAMPUS_URL: 'https://e.test' }, 'ICAL_URL retiré, valeur non textuelle ignorée');
});
