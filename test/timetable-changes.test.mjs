// Changements d'emploi du temps : ce qui est signalé après une relecture du lien iCal, et ce qui ne doit pas l'être.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { freshRuntime } from './helpers.mjs';

const rt = freshRuntime({ ICAL_RETRY_MS: '0' });
const { sql: db } = rt;
const { getMeta, setMeta } = await import('../server/db.mjs');
const { syncTimetable } = await import('../core/ical.mjs');
const { freshNotices, setPrefs, getPrefs } = await import('../core/reminders.mjs');

const H = 3600, D = 86400;
const URL_A = 'https://edt.example/a.ics';
let feed = '';
rt.net = { ...rt.net, get: async () => ({ status: 200, body: feed }) };

// Heures pleines : deux relectures du même calendrier donnent les mêmes séances.
const base = Math.floor(Date.now() / 1000 / H) * H;
const stamp = (t) => new Date(t * 1000).toISOString().replace(/[-:]|\.\d{3}/g, '');
const s = (title, at, o = {}) => ({ title, at, dur: 2 * H, room: 'B12', code: 'R1.04', type: 'TD', grp: 'G1', ...o });
let serial = 0;
const ics = (list, { uid = (x, i) => `u${i}` } = {}) => `BEGIN:VCALENDAR\r\n${list.map((x, i) => [
  'BEGIN:VEVENT', `UID:${uid(x, i)}`, `DTSTART:${stamp(x.at)}`, `DTEND:${stamp(x.at + x.dur)}`, `SUMMARY:${x.code} - ${x.title}; ${x.type}`,
  `LOCATION:${x.room}`, `DESCRIPTION:DUPONT Alex\\;${x.grp}`, 'END:VEVENT',
].join('\r\n')).join('\r\n')}\r\nEND:VCALENDAR\r\n`;
// UID différents à chaque export.
const read = async (list, opts = { uid: () => `x${serial++}` }) => { feed = ics(list, opts); return syncTimetable(); };
const notices = async () => { const out = []; for await (const n of freshNotices(Math.floor(Date.now() / 1000))) out.push(n); return out.filter((n) => n.key.startsWith('edt:')); };

// Dix séances sur cinq jours, puis une dans un mois (hors de la fenêtre de 7 jours).
const week = () => [
  ...Array.from({ length: 10 }, (_, i) => s(`Cours ${i}`, base + (20 + i * 10) * H)),
  s('Lointain', base + 30 * D),
];

beforeEach(async () => {
  db.exec('DELETE FROM timetable');
  db.exec("DELETE FROM meta WHERE key LIKE 'ical%' OR key = 'notif_prefs'");
  setMeta('ical_url', URL_A);
  await read(week());
  await notices();
});

test('première lecture : aucune alerte', async () => {
  db.exec('DELETE FROM timetable');
  db.exec("DELETE FROM meta WHERE key LIKE 'ical_c%' OR key LIKE 'ical_s%' OR key LIKE 'ical_b%'");
  await read(week());
  assert.deepEqual(await notices(), []);
});

test('même calendrier, UID tous différents : aucune alerte', async () => {
  await read(week());
  assert.deepEqual(await notices(), []);
});

test('cours annulé, signalé une seule fois', async () => {
  await read(week().filter((e) => e.title !== 'Cours 3'));
  const n = await notices();
  assert.equal(n.length, 1);
  assert.equal(n[0].title, 'Cours annulé : Cours 3');
  assert.equal(n[0].route, '#/calendar');
  assert.deepEqual(await notices(), []);
  await read(week().filter((e) => e.title !== 'Cours 3'));
  assert.deepEqual(await notices(), []);
});

test('déplacé et salle changée : deux notifications séparées', async () => {
  const w = week();
  w[2].at += D; w[5].room = 'C03';
  await read(w);
  const n = await notices();
  assert.deepEqual(n.map((x) => x.title).sort(), ['Cours déplacé : Cours 2', 'Salle changée : Cours 5']);
  assert.match(n.find((x) => /Salle/.test(x.title)).body, /B12 → C03/);
  assert.match(n.find((x) => /déplacé/.test(x.title)).body, / → /);
});

test('mêmes salles dans un autre ordre : aucune alerte', async () => {
  const w = week(); w[0].room = 'B12\\, C03';
  await read(w);
  await notices();
  w[0].room = 'C03\\, B12';
  await read(w);
  assert.deepEqual(await notices(), []);
});

test('au-delà de deux changements : une seule notification groupée', async () => {
  const w = week().filter((e) => e.title !== 'Cours 1');
  w[2].at += D; w[5].room = 'C03';
  w.push(s('Nouveau', base + 25 * H));
  await read(w);
  const n = await notices();
  assert.equal(n.length, 1);
  assert.equal(n[0].title, 'Emploi du temps : 4 changements');
  assert.match(n[0].body, /annulé : Cours 1/i);
  assert.match(n[0].body, /ajouté : Nouveau/i);
});

test('au-delà de 7 jours : rien pour un cours, une alerte pour une épreuve', async () => {
  const w = week(); w[10].room = 'Z1';
  await read(w);
  assert.deepEqual(await notices(), []);
  const later = s('Encore après', base + 60 * D);
  await read([...w, s('Partiel de maths', base + 45 * D, { type: 'DS' }), later]);
  assert.deepEqual((await notices()).map((n) => n.title), ['DS ajouté : Partiel de maths']);
  await read([...w, later]);
  assert.deepEqual((await notices()).map((n) => n.title), ['DS annulé : Partiel de maths']);
});

test('nom de la matière : celui choisi par l’utilisateur', async () => {
  db.prepare("INSERT OR REPLACE INTO courses(id,fullname) VALUES(1,'2026_Réseaux_(RT1R04)')").run();
  db.prepare("INSERT OR REPLACE INTO course_alias(course_id,alias) VALUES(1,'Mon réseau')").run();
  await read(week().filter((e) => e.title !== 'Cours 3'));
  assert.equal((await notices())[0].title, 'Cours annulé : Mon réseau');
  db.exec('DELETE FROM course_alias'); db.exec('DELETE FROM courses');
});

test('séance passée qui sort du fichier : pas une annulation', async () => {
  const w = week();
  await read([s('Hier', base - D), ...w]);
  await notices();
  await read(w);
  assert.deepEqual(await notices(), []);
});

// Le fichier est une fenêtre qui glisse : ce qui sort par un bord n'est pas annulé.
test('fin de fenêtre qui recule : une épreuve qui sort n’est pas annulée', async () => {
  const exam = s('Partiel de maths', base + 45 * D, { type: 'DS' });
  await read([...week(), exam]);
  await notices();
  await read(week());
  assert.deepEqual(await notices(), []);
});

test('début de fenêtre qui avance au-delà d’une séance : pas une annulation', async () => {
  await read(week().slice(1));
  assert.deepEqual(await notices(), []);
});

test('plusieurs épreuves qui entrent par la fin de la fenêtre : une seule notification', async () => {
  await read([...week(), ...[40, 41, 42].map((d) => s(`Épreuve ${d}`, base + d * D, { type: 'DS' }))]);
  const n = await notices();
  assert.equal(n.length, 1);
  assert.equal(n[0].title, 'Emploi du temps : 3 changements');
});

test('UID stables : une séance déplacée de plus de deux semaines reste un déplacement', async () => {
  const stable = { uid: (x) => `s-${x.title}` };
  await read(week(), stable);
  await notices();
  const w = week(); w[2].at += 20 * D;
  await read(w, stable);
  assert.deepEqual((await notices()).map((n) => n.title), ['Cours déplacé : Cours 2']);
});

test('nouveau lien : aucune alerte', async () => {
  setMeta('ical_url', 'https://edt.example/autre.ics');
  await read(week().map((e) => ({ ...e, title: `Autre ${e.title}` })));
  assert.deepEqual(await notices(), []);
});

test('changement de groupe sur le même lien : aucune alerte', async () => {
  const tp = (grp, shift) => [1, 2, 3].map((i) => s(`TP ${i}`, base + (15 + i * 20 + shift) * H, { grp, type: 'TP' }));
  await read([...week(), ...tp('TP A1', 0)]);
  await notices();
  await read([...week(), ...tp('TP A2', 4)]);
  assert.deepEqual(await notices(), []);
});

test('calendrier presque entièrement différent : aucune alerte', async () => {
  await read(week().map((e) => ({ ...e, title: `Autre ${e.title}` })));
  assert.deepEqual(await notices(), []);
});

test('calendrier nettement plus court (panne) : aucune alerte, ni au retour du calendrier complet', async () => {
  await read(week().slice(0, 3));
  assert.deepEqual(await notices(), []);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM timetable').get().n, 3, 'l’agenda montre ce que le serveur envoie');
  await read(week());
  assert.deepEqual(await notices(), []);
});

test('après un calendrier court, un vrai changement est signalé par rapport au dernier calendrier complet', async () => {
  await read(week().slice(0, 3));
  await read(week().filter((e) => e.title !== 'Cours 7'));
  assert.deepEqual((await notices()).map((n) => n.title), ['Cours annulé : Cours 7']);
});

test('calendrier qui publie la suite : les nouvelles semaines ne sont pas des ajouts', async () => {
  setMeta('ical_url', 'https://edt.example/glissant.ics');
  await read([s('A', base + 20 * H), s('B', base + 30 * H)]);
  await read([s('A', base + 20 * H), s('B', base + 30 * H), s('C', base + 4 * D), s('Examen surprise', base + 5 * D, { type: 'Examen' })]);
  assert.deepEqual((await notices()).map((n) => n.title), ['Examen ajouté : Examen surprise']);
});

test('alertes coupées : rien, et rien de rejoué à la réactivation', async () => {
  assert.equal((await getPrefs()).edt, true, 'activées par défaut');
  await setPrefs({ edt: false });
  await read(week().filter((e) => e.title !== 'Cours 3'));
  assert.deepEqual(await notices(), []);
  await setPrefs({ edt: true });
  assert.deepEqual(await notices(), []);
});

test('lien retiré : les changements en attente sont abandonnés', async () => {
  await read(week().filter((e) => e.title !== 'Cours 3'));
  const { createApp } = await import('../server/app.mjs');
  setMeta('ical_url', URL_A);
  const r = await createApp().request('http://localhost/api/settings/ical', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ url: '' }) });
  assert.equal(r.status, 200);
  assert.ok(!getMeta('ical_changes'));
  assert.deepEqual(await notices(), []);
});

test('changement jamais annoncé (aucun appareil abonné) : oublié après un jour', async () => {
  await read(week().filter((e) => e.title !== 'Cours 3'));
  const [old] = JSON.parse(getMeta('ical_changes'));
  setMeta('ical_changes', JSON.stringify([{ ...old, at: old.at - 2 * D }]));
  await read(week().filter((e) => e.title !== 'Cours 3'));
  assert.equal(getMeta('ical_changes'), '');
});

test('ICAL_URL en webcals:// : lu en https', async () => {
  setMeta('ical_url', '');
  rt.env.ICAL_URL = 'webcals://edt.example/a.ics';
  const { icalUrl } = await import('../core/ical.mjs');
  assert.equal(await icalUrl(), URL_A);
  delete rt.env.ICAL_URL;
  assert.equal(await icalUrl(), '');
});
