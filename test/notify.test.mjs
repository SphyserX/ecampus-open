import { test } from 'node:test';
import assert from 'node:assert/strict';
import { freshRuntime } from './helpers.mjs';

const rt = freshRuntime();
const { sql: db } = rt;
const { getMeta } = await import('../server/db.mjs');
const n = await import('../server/notify.mjs');
const prefs = await import('../core/reminders.mjs');

const H = 3600, D = 86400;
const sent = [];
n.setTransport(async (sub, payload) => { sent.push(JSON.parse(payload)); });
n.addSubscription({ endpoint: 'https://push.example/1', keys: { p256dh: 'a', auth: 'b' } });

function seed(id, due, status) {
  db.prepare("INSERT OR REPLACE INTO courses(id,fullname) VALUES(1,'2026_Réseaux_(RT1R03)')").run();
  db.prepare('INSERT OR REPLACE INTO assignments(id,course_id,name,duedate,mine,first_seen,synced_at) VALUES(?,?,?,?,1,0,0)').run(id, 1, `Devoir ${id}`, due);
  if (status) db.prepare("INSERT OR REPLACE INTO submissions(assign_id,status,synced_at) VALUES(?,?,0)").run(id, status);
}
const now = 1_800_000_000;

test('seuils : le plus proche franchi seul est notifié', () => {
  const none = () => false, list = prefs.parseReminders('3d,1d,3h');
  assert.equal(n.pickReminder(now + 4 * D, now, none, list), null);
  assert.equal(n.pickReminder(now + 2 * D, now, none, list).latest.tag, 'j3');
  assert.equal(n.pickReminder(now + 20 * H, now, none, list).latest.tag, 'j1');
  assert.equal(n.pickReminder(now + 2 * H, now, none, list).latest.tag, 'h3');
  assert.deepEqual(n.pickReminder(now + 2 * H, now, none, list).skip.map((t) => t.tag), ['j3', 'j1']);
  assert.equal(n.pickReminder(now - 10, now, none, list), null, 'pas de rappel après l’échéance');
});

test('première exécution : devoirs connus sans alerte « nouveau »', async () => {
  seed(1, now + 30 * D, null);
  const r = await n.runNotifications(now);
  assert.equal(r.sent, 0);
  assert.equal(sent.length, 0);
});

test('nouveau devoir : une seule alerte', async () => {
  seed(2, now + 30 * D, null);
  await n.runNotifications(now);
  await n.runNotifications(now + 60);
  assert.equal(sent.filter((m) => m.title === 'Nouveau devoir').length, 1);
});

test('rappels : une fois par seuil, rien pour un devoir rendu', async () => {
  sent.length = 0;
  seed(3, now + 2 * D, 'new');
  seed(4, now + 2 * D, 'submitted');
  await n.runNotifications(now);
  await n.runNotifications(now + 300);
  const j3 = sent.filter((m) => m.title.startsWith('À rendre dans 2 jours')); // seuil de 3 jours, vu 2 jours avant
  assert.equal(j3.length, 1);
  assert.match(j3[0].title, /Devoir 3/);
  assert.equal(sent.some((m) => /Devoir 4/.test(m.title)), false, 'devoir rendu : pas de rappel');
  sent.length = 0;
  await n.runNotifications(now + 2 * D - 2 * H); // le devoir 3 passe à H-2 : seuil h3, pas de j1 rattrapé
  const t = sent.map((m) => m.title).filter((x) => /Devoir 3/.test(x));
  assert.deepEqual(t, ['À rendre dans 2 heures : Devoir 3']);
});

test('abonnement révoqué (410) : supprimé', async () => {
  n.setTransport(async () => { const e = new Error('gone'); e.statusCode = 410; throw e; });
  await n.pushAll({ title: 'x' });
  assert.equal(n.subscriptionCount(), 0);
});

test('annonce : une alerte, jamais pour une annonce d’un autre groupe', async () => {
  n.addSubscription({ endpoint: 'https://push.example/2', keys: { p256dh: 'a', auth: 'b' } });
  n.setTransport(async (sub, payload) => { sent.push(JSON.parse(payload)); });
  sent.length = 0;
  db.prepare("INSERT INTO announcements(id,course_id,subject,message,created,modified) VALUES(9,1,'Mise en ligne du sujet','',1,1)").run();
  db.prepare("INSERT INTO announcements(id,course_id,subject,message,created,modified) VALUES(10,1,'Salle TP Groupe A2','',1,1)").run();
  await n.runNotifications(now);
  await n.runNotifications(now + 60);
  const t = sent.map((m) => m.title).filter((x) => x.startsWith('Annonce'));
  assert.deepEqual(t, ['Annonce : Mise en ligne du sujet']);
});

test('rappels configurables : jours, heures, minutes, valeurs invalides ignorées', () => {
  const t = prefs.parseReminders('2d, 30m, x, 0h, 5H');
  assert.deepEqual(t.map((x) => x.tag), ['j2', 'h5', 'm30']);
  assert.deepEqual(prefs.parseReminders('3d,1d,3h').map((x) => x.tag), ['j3', 'j1', 'h3']);
});

test('DS et soutenance : un seul rappel, deux jours avant, avec le nom du cours', async () => {
  sent.length = 0;
  db.prepare("INSERT OR REPLACE INTO courses(id,fullname) VALUES(4,'2026_Electronique_(RT1R04)')").run();
  const edt = (uid, start, code, title, type) => db.prepare('INSERT INTO timetable(uid,start,end,code,title,type,location) VALUES(?,?,?,?,?,?,?)').run(uid, start, start + 5400, code, title, type, 'Amphi C');
  edt('ds-loin', now + 3 * D, 'R1.04', 'Fondamentaux', 'DS');
  edt('ds-proche', now + 36 * H, 'R1.04', 'Fondamentaux', 'DS');
  edt('sout', now + 20 * H, 'SAE 1.01', 'Hygiène informatique', 'Soutenance');
  edt('td', now + 20 * H, 'R1.04', 'Fondamentaux', 'Travaux Dirigés (TD)');
  await n.runNotifications(now);
  await n.runNotifications(now + 3600);
  const t = sent.map((m) => m.title).filter((x) => /^(DS|Soutenance)/.test(x));
  assert.equal(t.length, 2);
  assert.ok(t.some((x) => x.startsWith('DS ') && x.endsWith(': Electronique')), t.join(' | '));
  assert.ok(t.some((x) => x.startsWith('Soutenance ') && x.endsWith(': Hygiène informatique')), t.join(' | '));
  // Le DS lointain arrive dans la fenêtre plus tard : une alerte, une seule.
  await n.runNotifications(now + 1.5 * D);
  await n.runNotifications(now + 2 * D);
  assert.equal(sent.filter((m) => m.tag === 'exam-ds-loin').length, 1);
});

test('libellé relatif d’un jour', () => {
  const base = Date.UTC(2026, 11, 14, 10) / 1000; // lundi 14 déc., 11 h à Paris
  assert.equal(prefs.relativeDay(base + 2 * D, base), 'dans 2 jours');
  assert.equal(prefs.relativeDay(base + 20 * H, base), 'demain');
  assert.equal(prefs.relativeDay(base + 3 * H, base), "aujourd'hui");
});

test('envoi à un seul abonnement : 410 retire l’abonnement et rend le refus', async () => {
  const sub = { endpoint: 'https://push.example/410', keys: { p256dh: 'a', auth: 'b' } };
  n.addSubscription(sub);
  n.setTransport(async () => { throw Object.assign(new Error('gone'), { statusCode: 410, body: 'push subscription has unsubscribed or expired.\n' }); });
  const r = await n.pushOne(sub, { title: 't' });
  assert.equal(r.ok, false); assert.equal(r.status, 410);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM push_subs WHERE endpoint = ?').get(sub.endpoint).n, 0);
  n.setTransport(async () => {});
  assert.deepEqual(await n.pushOne(sub, { title: 't' }), { ok: true });
});

test('réglages : valeurs par défaut, validation, enregistrement', async () => {
  assert.deepEqual((await prefs.getPrefs()).exam, ['2d']);
  assert.deepEqual((await prefs.getPrefs()).assign, ['3d', '1d', '3h']);
  await assert.rejects(prefs.setPrefs({ assign: ['abc'] }), /invalide/);
  await assert.rejects(prefs.setPrefs({ exam: ['90d'] }), /invalide/);
  const p = await prefs.setPrefs({ assign: ['1d', '1d', '6h'], exam: ['7d', '1d'], ann: false });
  assert.deepEqual(p, { assign: ['1d', '6h'], exam: ['7d', '1d'], news: true, grades: true, absences: true, ann: false, msg: true, edt: true });
  assert.deepEqual(await prefs.getPrefs(), p);
});

test('réglages : DS à plusieurs seuils, annonces coupées, rappel vide', async () => {
  n.setTransport(async (sub, payload) => { sent.push(JSON.parse(payload)); });
  db.prepare('DELETE FROM push_subs').run();
  n.addSubscription({ endpoint: 'https://push.example/3', keys: { p256dh: 'a', auth: 'b' } });
  await prefs.setPrefs({ assign: [], exam: ['2d', '3h'], news: false, ann: false });
  sent.length = 0;
  const edt = (uid, start) => db.prepare('INSERT INTO timetable(uid,start,end,code,title,type,location) VALUES(?,?,?,?,?,?,?)').run(uid, start, start + 5400, 'R1.04', 'Fondamentaux', 'DS', 'Amphi C');
  const t0 = now + 10 * D;
  edt('ds-multi', t0 + 2 * D);
  await n.runNotifications(t0);
  await n.runNotifications(t0 + 600);
  assert.equal(sent.filter((m) => m.tag === 'exam-ds-multi').length, 1, 'seuil 2d');
  await n.runNotifications(t0 + 2 * D - 2 * H);
  const ex = sent.filter((m) => m.tag === 'exam-ds-multi').map((m) => m.title);
  assert.equal(ex.length, 2);
  assert.match(ex[1], /^DS dans 2 heures : Electronique/);
  db.prepare("INSERT INTO announcements(id,course_id,subject,message,created,modified) VALUES(77,1,'Coupée','',1,1)").run();
  seed(90, t0 + 5 * 3600, null);
  await n.runNotifications(t0 + 3 * D);
  assert.equal(sent.some((m) => /Coupée|Nouveau devoir/.test(m.title)), false, 'annonces et nouveaux devoirs coupés');
  assert.equal(sent.some((m) => /Devoir 90/.test(m.title)), false, 'aucun rappel de devoir');
});

const keys = { p256dh: 'a', auth: 'b' };
const endpoints = () => db.prepare('SELECT endpoint FROM push_subs ORDER BY endpoint').all().map((r) => r.endpoint);
function reset(password) {
  db.exec("DELETE FROM push_subs; DELETE FROM meta WHERE key = 'push_seal'");
  rt.env.APP_PASSWORD = password;
  sent.length = 0;
  n.setTransport(async (sub) => { sent.push(sub.endpoint); });
}

test('abonnements : gardés à la mise à jour et au redémarrage, retirés avant tout envoi si le mot de passe change', async () => {
  reset('premier-mot-de-passe');
  n.addSubscription({ endpoint: 'https://push.example/ancien', keys });
  assert.equal(await n.pushAll({ title: 'x' }), 1, 'pas encore de sceau : abonnement gardé');
  assert.ok(getMeta('push_seal'));
  assert.equal(getMeta('push_seal').includes('premier-mot-de-passe'), false);
  assert.equal(await n.pushAll({ title: 'x' }), 1, 'même mot de passe');
  rt.env.APP_PASSWORD = 'second-mot-de-passe';
  sent.length = 0;
  assert.equal(await n.pushAll({ title: 'x' }), 0);
  assert.deepEqual([sent, endpoints()], [[], []]);
  n.addSubscription({ endpoint: 'https://push.example/nouveau', keys });
  assert.equal(await n.pushAll({ title: 'x' }), 1);
});

test('abonnements : le sceau est posé par les rappels, sans attendre un envoi', async () => {
  reset('premier-mot-de-passe');
  n.addSubscription({ endpoint: 'https://push.example/1', keys });
  await n.runNotifications(now);
  assert.ok(getMeta('push_seal'));
});

test('abonnements : sans mot de passe (usage local), rien n’est retiré', async () => {
  reset('premier-mot-de-passe');
  n.addSubscription({ endpoint: 'https://push.example/1', keys });
  await n.pushAll({ title: 'x' });
  rt.env.APP_PASSWORD = '';
  assert.equal(await n.pushAll({ title: 'x' }), 1);
  assert.deepEqual(endpoints(), ['https://push.example/1']);
});

test('abonnements : deux envois simultanés après un changement de mot de passe, un appareil ajouté entre-temps reste', async () => {
  reset('premier-mot-de-passe');
  n.addSubscription({ endpoint: 'https://push.example/ancien', keys });
  await n.pushAll({ title: 'x' });
  rt.env.APP_PASSWORD = 'second-mot-de-passe';
  sent.length = 0;
  const first = n.pushAll({ title: 'a' });
  const second = n.pushAll({ title: 'b' });
  await first;
  n.addSubscription({ endpoint: 'https://push.example/nouveau', keys });
  await second;
  assert.deepEqual(endpoints(), ['https://push.example/nouveau']);
  assert.equal(sent.includes('https://push.example/ancien'), false);
});

test('abonnement : hôte interne ou adresse illisible refusés', () => {
  for (const endpoint of ['https://10.0.0.5/x', 'https://[::1]/x', 'https://nas.local/x', 'https://routeur/x', 'https://', 'https://a b/x', 7]) {
    assert.throws(() => n.addSubscription({ endpoint, keys }), /abonnement invalide/, String(endpoint));
  }
});

test('planificateur : entre deux synchros, chaque passage envoie les rappels et pose le sceau', async () => {
  const { tick } = await import('../server/planner.mjs');
  const { setMeta } = await import('../server/db.mjs');
  reset('premier-mot-de-passe');
  rt.env.UPDATE_CHECK = 'off'; rt.env.BROADCAST_CHECK = 'off';
  await prefs.setPrefs({ assign: ['1h'] });
  const t = Math.floor(Date.now() / 1000);
  seed(500, t + 1800, null);
  n.addSubscription({ endpoint: 'https://push.example/1', keys });
  setMeta('sync_finished', t); setMeta('sync_state', '');
  await tick({ minutes: 45 });
  assert.ok(getMeta('push_seal'));
  assert.ok(sent.length >= 1, 'rappel envoyé sans attendre la synchro suivante');
  const count = sent.length;
  await tick({ minutes: 45 });
  assert.equal(sent.length, count, 'jamais deux fois');
});

test('planificateur : avant la première synchro, rien n’est noté comme déjà connu (pas d’alerte par devoir existant ensuite)', async () => {
  const { tick } = await import('../server/planner.mjs');
  const { setMeta } = await import('../server/db.mjs');
  reset('premier-mot-de-passe');
  db.exec("DELETE FROM meta WHERE key IN ('notif_baseline', 'notif_baseline_ann', 'sync_finished', 'sync_state')");
  n.addSubscription({ endpoint: 'https://push.example/1', keys });
  await tick({ minutes: 45 });
  assert.equal(getMeta('notif_baseline'), null);
  setMeta('sync_finished', Math.floor(Date.now() / 1000));
  await tick({ minutes: 45 });
  assert.ok(getMeta('notif_baseline'));
});

test('planificateur : token expiré, la synchro échoue mais les rappels partent', async () => {
  const { tick } = await import('../server/planner.mjs');
  const { setMeta } = await import('../server/db.mjs');
  reset('premier-mot-de-passe');
  const messages = [];
  n.setTransport(async (sub, payload) => { messages.push(JSON.parse(payload).title); });
  n.addSubscription({ endpoint: 'https://push.example/1', keys });
  const t = Math.floor(Date.now() / 1000);
  await prefs.setPrefs({ assign: ['1h'] });
  seed(501, t + 1800, null);
  setMeta('ecampus_token', 'a'.repeat(32)); setMeta('sync_finished', t - 86400); setMeta('sync_state', '');
  const real = globalThis.fetch;
  globalThis.fetch = async () => Response.json({ exception: 'x', errorcode: 'invalidtoken', message: 'Jeton invalide' });
  try { assert.ok((await tick({ minutes: 45 })).fatal); } finally { globalThis.fetch = real; setMeta('ecampus_token', ''); }
  assert.ok(messages.some((m) => /Devoir 501/.test(m)), messages.join(' | '));
});
