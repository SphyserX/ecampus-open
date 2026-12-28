import { test } from 'node:test';
import assert from 'node:assert/strict';
import { syncEnv, forward } from '../server/envheader.mjs';

test('mise à jour en place : valeurs changées, clés supprimées, références conservées', () => {
  const env = { APP_PASSWORD: 'ancien', ICAL_URL: 'https://a.test/x.ics', ECAMPUS_URL: 'https://e.test' };
  const same = env;
  syncEnv(env, { APP_PASSWORD: 'nouveau', ECAMPUS_URL: 'https://e.test', NOMBRE: 3 });
  assert.equal(env, same);
  assert.deepEqual(env, { APP_PASSWORD: 'nouveau', ECAMPUS_URL: 'https://e.test' }, 'ICAL_URL retiré, valeur non textuelle ignorée');
});

test('Worker vers objet : les variables partent avant la requête, hors de ses en-têtes', async () => {
  const log = [];
  const object = { sync: async (vars) => { log.push(['sync', vars]); }, fetch: async (r) => { log.push(['fetch', [...r.headers.keys()], await r.text()]); return new Response('ok'); } };
  const r = await forward(() => object, new Request('https://a.test/api/x', { method: 'POST', body: 'corps' }), { APP_PASSWORD: 'secret' });
  assert.equal(await r.text(), 'ok');
  assert.deepEqual(log, [['sync', { APP_PASSWORD: 'secret' }], ['fetch', ['content-type'], 'corps']]);
});

test('Worker vers objet resté sur une version sans sync : la requête passe, corps compris', async () => {
  let made = 0;
  const old = () => {
    made++;
    return { sync: async () => { throw new TypeError('The RPC receiver does not implement the method "sync".'); }, fetch: async (r) => new Response(await r.text()) };
  };
  const r = await forward(old, new Request('https://a.test/api/x', { method: 'POST', body: 'corps' }), { APP_PASSWORD: 'secret' });
  assert.equal(await r.text(), 'corps');
  assert.equal(made, 2, 'un appel en échec peut casser son stub : la requête en prend un neuf');
});

test('en-tête x-ecampus-env envoyé par un client : jamais transmis (l’objet d’une version antérieure y lirait ses variables)', async () => {
  let seen;
  const old = { sync: async () => { throw new TypeError('absent'); }, fetch: async (r) => { seen = [r.headers.has('x-ecampus-env'), r.headers.get('cookie'), r.method, await r.text()]; return new Response('ok'); } };
  await forward(() => old, new Request('https://a.test/api/auth/login', { method: 'POST', body: 'corps', headers: { 'X-Ecampus-Env': 'eyJ9', cookie: 'a=1' } }), {});
  assert.deepEqual(seen, [false, 'a=1', 'POST', 'corps']);
});
