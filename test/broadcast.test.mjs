import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { freshRuntime } from './helpers.mjs';

// Faux dépôt : sert le fichier de messages, compte les requêtes et garde les en-têtes reçus.
let reply = { status: 200, body: { messages: [] } };
const hits = [];
const srv = createServer((req, res) => {
  hits.push({ url: req.url, headers: req.headers });
  res.writeHead(reply.status, { 'content-type': 'application/json' });
  res.end(typeof reply.body === 'string' ? reply.body : JSON.stringify(reply.body));
});
await new Promise((ok) => srv.listen(0, '127.0.0.1', ok));
const BROADCAST_URL = `http://127.0.0.1:${srv.address().port}/messages.json`;
after(() => { srv.closeAllConnections(); srv.close(); });

const n = await import('../server/notify.mjs');
const prefs = await import('../core/reminders.mjs');
const sent = [];
n.setTransport(async (sub, payload) => { sent.push(JSON.parse(payload)); });
const { checkMessages: checkBroadcast, activeMessages, dismissMessage } = await import('../core/messages.mjs');
const { getMeta, setMeta } = await import('../server/db.mjs');
const { createApp } = await import('../server/app.mjs');
const { tick } = await import('../server/planner.mjs');

const HOUR = 3600;
const msg = (o = {}) => ({ id: 'sondage-1', title: 'Ton avis sur l\'appli', body: 'Deux minutes pour répondre.', link: 'https://forms.example/abc', linkLabel: 'Répondre', ...o });
const setup = (env = {}) => {
  hits.length = 0; sent.length = 0;
  reply = { status: 200, body: { messages: [msg()] } };
  const rt = freshRuntime({ BROADCAST_CHECK: 'on', BROADCAST_URL, ...env });
  rt.sql.prepare("INSERT INTO push_subs(endpoint, p256dh, auth, created_at) VALUES ('https://push.example/1', 'k', 'a', 1)").run();
  return rt;
};
// 2026-12-22 12:00 UTC
const NOW = Date.UTC(2026, 11, 22, 12) / 1000;

test('message publié : lu, rendu par activeMessages, sans rien envoyer de l\'utilisateur', async () => {
  setup();
  await checkBroadcast(NOW);
  assert.equal(hits.length, 1);
  assert.equal(hits[0].headers['user-agent'], 'ecampus-open');
  assert.ok(!hits[0].headers.cookie && !hits[0].headers.authorization);
  assert.deepEqual(await activeMessages(NOW), [msg()]);
});

test('par défaut, le fichier lu est announcements.json de la branche main du dépôt officiel', async () => {
  const rt = freshRuntime({ BROADCAST_CHECK: undefined });
  const realFetch = globalThis.fetch;
  const seen = [];
  globalThis.fetch = async (url) => { seen.push(String(url)); return new Response('{"messages":[]}', { status: 200 }); };
  try { await checkBroadcast(NOW); } finally { globalThis.fetch = realFetch; }
  assert.deepEqual(seen, ['https://raw.githubusercontent.com/SphyserX/ecampus-open/main/announcements.json']);
  void rt;
});

test('au plus une lecture toutes les 6 h', async () => {
  setup();
  await checkBroadcast(NOW);
  await checkBroadcast(NOW + 6 * HOUR - 1);
  assert.equal(hits.length, 1);
  await checkBroadcast(NOW + 6 * HOUR);
  assert.equal(hits.length, 2);
});

test('BROADCAST_CHECK=off : aucune requête, aucun message montré, même déjà en base', async () => {
  const rt = setup();
  await checkBroadcast(NOW);
  rt.env.BROADCAST_CHECK = 'off';
  hits.length = 0;
  await checkBroadcast(NOW + 10 * 86400);
  assert.equal(hits.length, 0);
  assert.deepEqual(await activeMessages(NOW), []);
});

test('échec (réseau, 500, JSON cassé, limite de débit) : les messages connus restent, nouvel essai dans l\'heure', async () => {
  for (const bad of [{ status: 500, body: 'oops' }, { status: 200, body: '{cassé' }, { status: 429, body: 'slow' }, { status: 403, body: 'rate' }, { status: 200, body: '"texte"' }]) {
    setup();
    await checkBroadcast(NOW);
    reply = bad;
    const t = NOW + 6 * HOUR;
    await assert.doesNotReject(checkBroadcast(t));
    assert.equal((await activeMessages(t)).length, 1, `${bad.status} ${bad.body} : messages conservés`);
    await checkBroadcast(t + 60);
    assert.equal(hits.length, 2, 'pas de rafale');
    await checkBroadcast(t + HOUR);
    assert.equal(hits.length, 3, 'nouvel essai après une heure');
  }
});

test('fichier retiré (404) ou liste vide : plus aucun message', async () => {
  for (const r of [{ status: 404, body: 'Not Found' }, { status: 200, body: { messages: [] } }]) {
    setup();
    await checkBroadcast(NOW);
    reply = r;
    await checkBroadcast(NOW + 6 * HOUR);
    assert.deepEqual(await activeMessages(NOW + 6 * HOUR), []);
  }
});

test('message expiré (until passé) : plus montré ; until du jour : encore montré', async () => {
  setup();
  reply.body = { messages: [msg({ id: 'a', until: '2026-12-21' }), msg({ id: 'b', until: '2026-12-22' }), msg({ id: 'c' })] };
  await checkBroadcast(NOW);
  assert.deepEqual((await activeMessages(NOW)).map((m) => m.id), ['b', 'c']);
});

test('entrées invalides écartées une par une, les autres gardées', async () => {
  setup();
  reply.body = { messages: [
    msg({ id: 'ok' }),
    msg({ id: '' }), msg({ id: 'a b' }), msg({ id: 'x'.repeat(65) }), msg({ id: 42 }),
    msg({ id: 't1', title: '' }), msg({ id: 't2', title: 'x'.repeat(121) }), msg({ id: 't3', title: 7 }),
    msg({ id: 'b1', body: 'x'.repeat(1001) }), msg({ id: 'b2', body: {} }),
    msg({ id: 'l1', link: 'javascript:alert(1)' }), msg({ id: 'l2', link: 'http://forms.example/x' }), msg({ id: 'l3', link: 'https://' + 'x'.repeat(500) }), msg({ id: 'l4', link: 'pas une adresse' }),
    msg({ id: 'k1', linkLabel: 'x'.repeat(41) }),
    msg({ id: 'u1', until: '22/12/2026' }), msg({ id: 'u2', until: '2026-13-40' }),
    msg({ id: 'n1', notify: 'oui' }),
    'texte', null,
  ] };
  await checkBroadcast(NOW);
  assert.deepEqual((await activeMessages(NOW)).map((m) => m.id), ['ok']);
});

test('champs facultatifs : un titre seul suffit ; les champs inconnus ne sont pas gardés', async () => {
  setup();
  reply.body = { messages: [{ id: 'mini', title: 'Bonjour', html: '<b>x</b>', extra: 1 }] };
  await checkBroadcast(NOW);
  assert.deepEqual(await activeMessages(NOW), [{ id: 'mini', title: 'Bonjour' }]);
});

test('au plus 10 messages gardés', async () => {
  setup();
  reply.body = { messages: Array.from({ length: 15 }, (_, i) => msg({ id: `m${i}` })) };
  await checkBroadcast(NOW);
  assert.equal((await activeMessages(NOW)).length, 10);
});

test('notify : une seule notification par message, jamais renvoyée aux lectures suivantes', async () => {
  setup();
  reply.body = { messages: [msg({ id: 'avec', notify: true }), msg({ id: 'sans' })] };
  await checkBroadcast(NOW);
  assert.deepEqual(sent.map((s) => s.tag), ['msg-avec']);
  assert.equal(sent[0].title, msg().title);
  assert.equal(sent[0].url, '/');
  await checkBroadcast(NOW + 6 * HOUR);
  await checkBroadcast(NOW + 12 * HOUR);
  assert.equal(sent.length, 1);
});

test('notify : pas de notification pour un message déjà expiré ou masqué', async () => {
  setup();
  await dismissMessage('masque');
  reply.body = { messages: [msg({ id: 'vieux', notify: true, until: '2026-01-01' }), msg({ id: 'masque', notify: true })] };
  await checkBroadcast(NOW);
  assert.equal(sent.length, 0);
});

test('notify : coupé par la préférence « msg » des notifications', async () => {
  setup();
  await prefs.setPrefs({ msg: false });
  assert.equal((await prefs.getPrefs()).msg, false);
  reply.body = { messages: [msg({ notify: true })] };
  await checkBroadcast(NOW);
  assert.equal(sent.length, 0);
  assert.equal((await activeMessages(NOW)).length, 1, 'le message reste affiché dans l\'appli');
});

test('masquer un message : il ne revient plus, même relu ; un identifiant inconnu est refusé', async () => {
  setup();
  await checkBroadcast(NOW);
  assert.equal(await dismissMessage('sondage-1'), true);
  assert.deepEqual(await activeMessages(NOW), []);
  setMeta('broadcast_checked', '0');
  await checkBroadcast(NOW + 6 * HOUR);
  assert.deepEqual(await activeMessages(NOW + 6 * HOUR), []);
  assert.equal(await dismissMessage('a b'), false);
});

test('la liste des messages masqués ne grossit pas sans fin', async () => {
  setup();
  for (let i = 0; i < 300; i++) await dismissMessage(`m${i}`);
  assert.ok(JSON.parse(getMeta('broadcast_dismissed')).length <= 200);
});

test('tick() lit les messages', async () => {
  setup();
  await tick({ minutes: 45 });
  assert.equal((await activeMessages(Math.floor(Date.now() / 1000))).length, 1);
});

test('/api/overview rend les messages, /api/messages/:id/dismiss les masque, derrière le mot de passe', async () => {
  setup({ APP_PASSWORD: 'un-mot-de-passe-test' });
  await checkBroadcast(Math.floor(Date.now() / 1000));
  const app = createApp();
  assert.equal((await app.request('/api/messages/sondage-1/dismiss', { method: 'POST' })).status, 401);
  const login = await app.request('/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ password: 'un-mot-de-passe-test' }) });
  const cookie = login.headers.getSetCookie().map((x) => x.split(';')[0]).join('; ');
  const ov = await (await app.request('/api/overview', { headers: { cookie } })).json();
  assert.deepEqual(ov.messages, [msg()]);
  const r = await app.request('/api/messages/sondage-1/dismiss', { method: 'POST', headers: { cookie } });
  assert.equal(r.status, 200);
  const ov2 = await (await app.request('/api/overview', { headers: { cookie } })).json();
  assert.deepEqual(ov2.messages, []);
  assert.equal((await app.request('/api/messages/a%20b/dismiss', { method: 'POST', headers: { cookie } })).status, 400);
});

test('passages qui se chevauchent : une seule requête', async () => {
  setup();
  await Promise.all([checkBroadcast(NOW), checkBroadcast(NOW), checkBroadcast(NOW + 1)]);
  assert.equal(hits.length, 1);
});
