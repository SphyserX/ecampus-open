// Verrouillage de la connexion à l'appli : un inconnu ne doit pas pouvoir bloquer le propriétaire.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { freshRuntime } from './helpers.mjs';

const rt = freshRuntime({ APP_PASSWORD: 'un-mot-de-passe-test' });
// Adresse du client donnée par l'en-tête x-ip (dans l'appli : cf-connecting-ip sur Workers, la socket sous Node).
rt.clientIp = (c) => c.req.header('x-ip') || null;
const { createApp } = await import('../server/app.mjs');
const app = createApp();

const GOOD = 'un-mot-de-passe-test';
const cookiesOf = (r) => Object.fromEntries((r.headers.getSetCookie?.() ?? []).map((s) => s.split(';')[0].split('=')));
const login = (password, { ip = '203.0.113.1', cookie } = {}) => app.request('/api/auth/login', {
  method: 'POST', headers: { 'content-type': 'application/json', 'x-ip': ip, ...(cookie ? { cookie } : {}) }, body: JSON.stringify({ password }),
});
const fail = async (n, ip) => { for (let i = 0; i < n; i++) assert.equal((await login('faux' + i, { ip })).status, 401); };
beforeEach(() => rt.sql.exec("DELETE FROM meta WHERE key LIKE 'login_fail%'"));

async function trustedDevice() {
  const r = await login(GOOD, { ip: '198.51.100.7' });
  assert.equal(r.status, 200);
  const c = cookiesOf(r);
  assert.ok(c.ecampus_device, 'une connexion réussie pose le cookie d’appareil');
  return `ecampus_device=${c.ecampus_device}`;
}

test('cinq échecs d’un inconnu ne bloquent pas un appareil déjà connu', async () => {
  const device = await trustedDevice();
  await fail(5, '198.51.100.7'); // même adresse que le propriétaire (réseau partagé)
  assert.equal((await login(GOOD, { ip: '198.51.100.7' })).status, 429, 'sans cookie d’appareil, l’adresse est bloquée');
  assert.equal((await login(GOOD, { ip: '198.51.100.7', cookie: device })).status, 200, 'avec le cookie d’appareil, la connexion passe');
});

test('cinq échecs bloquent leur adresse, pas les autres', async () => {
  await fail(5, '203.0.113.1');
  assert.equal((await login(GOOD, { ip: '203.0.113.1' })).status, 429);
  assert.equal((await login(GOOD, { ip: '203.0.113.2' })).status, 200);
});

test('échecs répartis sur beaucoup d’adresses : plafond global pour les appareils inconnus, jamais pour un appareil connu', async () => {
  const device = await trustedDevice();
  for (let i = 0; i < 50; i++) await login('faux', { ip: `192.0.2.${i}` });
  assert.equal((await login(GOOD, { ip: '203.0.113.99' })).status, 429, 'nouvel appareil bloqué par le plafond global');
  assert.equal((await login(GOOD, { ip: '203.0.113.99', cookie: device })).status, 200, 'appareil connu non bloqué');
});

test('un appareil connu a son propre verrou', async () => {
  const device = await trustedDevice();
  for (let i = 0; i < 5; i++) assert.equal((await login('faux', { cookie: device })).status, 401);
  assert.equal((await login(GOOD, { cookie: device })).status, 429);
});

test('essais simultanés : pas plus de cinq mots de passe évalués', async () => {
  const rs = await Promise.all(Array.from({ length: 40 }, (_, i) => login('faux' + i, { ip: '203.0.113.50' })));
  assert.equal(rs.filter((r) => r.status === 401).length, 5);
  assert.equal(rs.filter((r) => r.status === 429).length, 35);
});

test('une connexion réussie efface les échecs de son adresse', async () => {
  await fail(4, '203.0.113.60');
  assert.equal((await login(GOOD, { ip: '203.0.113.60' })).status, 200);
  await fail(4, '203.0.113.60');
  assert.equal((await login(GOOD, { ip: '203.0.113.60' })).status, 200);
});

test('cookie d’appareil falsifié ou d’un ancien mot de passe : traité comme un inconnu', async () => {
  const device = await trustedDevice();
  await fail(5, '203.0.113.70');
  const forged = device.replace(/\.(.)/, '.X$1');
  assert.equal((await login(GOOD, { ip: '203.0.113.70', cookie: forged })).status, 429);
  rt.env.APP_PASSWORD = 'autre-mot-de-passe-test';
  assert.equal((await login('autre-mot-de-passe-test', { ip: '203.0.113.70', cookie: device })).status, 429, 'changer le mot de passe retire la confiance');
  rt.env.APP_PASSWORD = GOOD;
});

test('une session déjà ouverte reçoit le cookie d’appareil, et la déconnexion le garde', async () => {
  const r = await login(GOOD);
  const session = `ecampus_session=${cookiesOf(r).ecampus_session}`;
  const auth = await app.request('/api/notif-prefs', { headers: { cookie: session } });
  assert.equal(auth.status, 200);
  assert.ok(cookiesOf(auth).ecampus_device, 'posé sur une requête authentifiée sans cookie d’appareil');
  const out = await app.request('/api/auth/logout', { method: 'POST', headers: { cookie: session } });
  assert.equal(cookiesOf(out).ecampus_device, undefined, 'la déconnexion ne retire pas la confiance');
});

test('essai rendu : ni compté, ni prolongé ; les refus déjà anciens expirent à leur date', async () => {
  const { recordFailure, releaseFailure, lockedFor } = await import('../server/auth.mjs');
  const t = 1_800_000_000;
  for (let i = 0; i < 4; i++) recordFailure(t, 'essai');
  recordFailure(t + 500, 'essai'); releaseFailure('essai'); // panne du réseau, pas un refus
  recordFailure(t + 700, 'essai');
  assert.equal(lockedFor(t + 700, 'essai'), 0, 'plus de dix minutes après les quatre refus : un seul compte');
  releaseFailure('essai');
  for (let i = 0; i < 5; i++) recordFailure(t + 701, 'essai');
  assert.equal(lockedFor(t + 701, 'essai'), 600, 'cinq vrais refus bloquent toujours');
});
