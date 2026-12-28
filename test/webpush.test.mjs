import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createECDH, createPublicKey, createVerify, randomBytes } from 'node:crypto';
import { createRequire } from 'node:module';
import { createServer } from 'node:http';
import { encryptPayload, generateVapid, sendPush, b64u, unb64u } from '../server/webpush.mjs';

// Déchiffrement par http_ece (bibliothèque indépendante, celle de web-push) : le chiffrement maison doit être lisible.
const ece = createRequire(import.meta.url)('http_ece');

function browser() {
  const ecdh = createECDH('prime256v1');
  ecdh.generateKeys();
  const auth = randomBytes(16);
  return { ecdh, auth, sub: { endpoint: 'https://push.example/abc', keys: { p256dh: b64u(ecdh.getPublicKey()), auth: b64u(auth) } } };
}

test('le message chiffré se déchiffre avec http_ece', async () => {
  const b = browser();
  const msg = JSON.stringify({ title: 'À rendre demain : Devoir é€', body: 'x'.repeat(500) });
  const body = await encryptPayload(b.sub, msg);
  const out = ece.decrypt(Buffer.from(body), { version: 'aes128gcm', privateKey: b.ecdh, authSecret: b64u(b.auth) });
  assert.equal(out.toString('utf8'), msg);
});

test('deux envois du même message donnent des corps différents (sel et clé éphémère)', async () => {
  const b = browser();
  const a1 = await encryptPayload(b.sub, 'x'), a2 = await encryptPayload(b.sub, 'x');
  assert.notDeepEqual(a1, a2);
});

test('envoi : en-têtes VAPID valides, signature vérifiable avec la clé publique', async () => {
  const b = browser();
  const vapid = await generateVapid();
  assert.equal(unb64u(vapid.publicKey).length, 65);
  let seen;
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => { seen = { url, init }; return new Response(null, { status: 201 }); };
  try { await sendPush(b.sub, '{"a":1}', { vapid, subject: 'https://exemple.test' }); } finally { globalThis.fetch = realFetch; }
  const h = seen.init.headers;
  assert.equal(h['Content-Encoding'], 'aes128gcm');
  const m = h.Authorization.match(/^vapid t=([^,]+), k=(.+)$/);
  assert.ok(m, 'format de l’en-tête');
  assert.equal(m[2], vapid.publicKey);
  const [head, payload, sig] = m[1].split('.');
  const claims = JSON.parse(Buffer.from(payload, 'base64url'));
  assert.equal(claims.aud, 'https://push.example');
  assert.equal(claims.sub, 'https://exemple.test');
  assert.ok(claims.exp > Date.now() / 1000 && claims.exp - Date.now() / 1000 <= 24 * 3600);
  const pub = createPublicKey({ key: { kty: 'EC', crv: 'P-256', x: b64u(unb64u(vapid.publicKey).slice(1, 33)), y: b64u(unb64u(vapid.publicKey).slice(33)) }, format: 'jwk' });
  const ok = createVerify('SHA256').update(`${head}.${payload}`).verify({ key: pub, dsaEncoding: 'ieee-p1363' }, Buffer.from(sig, 'base64url'));
  assert.equal(ok, true, 'signature ES256');
});

test('refus du service push : exception avec statusCode et body', async () => {
  const b = browser();
  const vapid = await generateVapid();
  const realFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response('gone', { status: 410 });
  try {
    await assert.rejects(sendPush(b.sub, 'x', { vapid, subject: 'https://exemple.test' }), (e) => e.statusCode === 410 && e.body === 'gone');
  } finally { globalThis.fetch = realFetch; }
});

test('envoi : une redirection du service push n’est pas suivie', async () => {
  const hits = [];
  const server = createServer((req, res) => {
    hits.push(`${req.method} ${req.url}`);
    if (req.url === '/admin') return res.end('interne');
    res.writeHead(302, { location: '/admin' }).end();
  });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  try {
    const sub = { ...browser().sub, endpoint: `http://127.0.0.1:${server.address().port}/push` };
    await assert.rejects(sendPush(sub, 'x', { vapid: await generateVapid(), subject: 'https://exemple.test' }), (e) => e.statusCode === 302);
    assert.deepEqual(hits, ['POST /push']);
  } finally { server.close(); }
});
