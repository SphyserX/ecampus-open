// Recherche dans les fichiers, liens et sections des cours et dans les annonces : index lu dans la base (core/search.mjs), filtré
// à l'écran (core/match.mjs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { freshRuntime } from './helpers.mjs';

const rt = freshRuntime({ ECAMPUS_URL: 'https://moodle.test' });
const { sql: db } = rt;
const { createApp } = await import('../server/app.mjs');
const app = createApp();
const get = async (path) => (await app.request(`http://localhost${path}`)).json();

const pf = (name) => ({ name, size: 10, url: `https://moodle.test/pluginfile.php/1/mod_resource/content/0/${encodeURIComponent(name)}`, time: 1 });
const mod = (id, modname, name, o = {}) => ({ id, modname, name, url: null, desc: '', badge: null, files: [], href: null, ...o });
db.prepare("INSERT INTO courses(id,fullname,groups_json) VALUES(101,'2026_Réseaux locaux_(RT1R01)','[\"B1\"]')").run();
db.prepare('INSERT INTO course_contents(course_id,json,synced_at) VALUES(101,?,0)').run(JSON.stringify([
  { id: 11, name: 'Séance 1 : Ethernet', summary: '', modules: [
    mod(1, 'resource', 'Énoncé du TP', { files: [pf('tp1.pdf'), pf('image-incluse.png')] }),
    mod(2, 'folder', 'Corrigés', { files: [pf('corrigé_tp1.pdf'), pf('annexe.zip')] }),
    mod(3, 'url', 'Simulateur Éthernet', { href: 'https://exemple.test/sim' }),
    mod(4, 'url', 'Lien piégé ethernet', { href: 'javascript:alert(1)' }),
    mod(5, 'resource', 'Sujet Ethernet TP A2', { files: [pf('autre-groupe.pdf')] }),
    mod(6, 'page', 'Page sur Ethernet', { files: [pf('index.html')] }),
  ] },
  { id: 12, name: 'Ethernet groupe A2', summary: '', modules: [] },
]));
const ann = (id, subject, message, created) => db.prepare('INSERT INTO announcements(id,course_id,subject,message,author,created,modified) VALUES(?,101,?,?,?,?,?)').run(id, subject, message, 'Prof Fictif', created, created);
ann(1, 'Salle du contrôle', '<p>Rendez-vous en amphi &eacute;t&eacute;, avec <b>Ethernet</b></p>', 100);
ann(2, 'Pour le TP A2', '<p>Ethernet</p>', 200);
for (let i = 0; i < 45; i++) ann(100 + i, `Annonce ${i}`, '<p>bruit</p>', 1000 + i);
db.prepare("INSERT INTO course_alias(course_id,alias) VALUES(101,'Câblage')").run();

const { searchItems } = await import('../core/match.mjs');
const found = async (q, opts) => searchItems((await get('/api/search')).items, q, opts);
const names = (groups, type) => (groups.find((g) => g.type === type)?.rows ?? []).map((r) => r.name);

test('sans accents ni casse, groupé par type, groupes de TP respectés', async () => {
  const g = await found('ETHERNET');
  assert.deepEqual(g.map((x) => x.type), ['file', 'link', 'section', 'ann']);
  assert.deepEqual(names(g, 'file'), ['Énoncé du TP', 'corrigé_tp1.pdf', 'annexe.zip'], 'fichiers de la section, sans le devoir d’un autre groupe ni les images d’une ressource');
  assert.deepEqual(names(g, 'link'), ['Simulateur Éthernet'], 'un lien javascript: n’est pas proposé');
  assert.deepEqual(names(g, 'section'), ['Séance 1 : Ethernet']);
  assert.deepEqual(names(g, 'ann'), ['Salle du contrôle']);
});

test('tous les mots, pris aussi dans le nom choisi du cours ; l’élément qui porte les mots passe devant', async () => {
  assert.deepEqual(names(await found('cablage corrige'), 'file'), ['corrigé_tp1.pdf', 'annexe.zip']);
  assert.deepEqual(names(await found('ete controle'), 'ann'), ['Salle du contrôle']);
  assert.deepEqual(await found('ethernet inexistant'), []);
  assert.deepEqual(await found('e'), [], 'une seule lettre : pas de résultat');
  assert.deepEqual(await found('cablage', { course: 999 }), []);
  assert.equal(names(await found('tp1'), 'file')[0], 'Énoncé du TP');
});

test('chaque résultat sait quoi ouvrir', async () => {
  const g = await found('ethernet');
  const rows = Object.fromEntries(g.map((x) => [x.type, x.rows[0]]));
  assert.match(rows.file.url, /^\/api\/file\?u=.*&name=tp1\.pdf$/);
  assert.equal(rows.link.href, 'https://exemple.test/sim');
  assert.deepEqual([rows.section.courseId, rows.section.sectionId], [101, 11]);
  assert.equal(rows.ann.id, 1);
  assert.match(rows.file.where, /Câblage · Séance 1/);
});

test('nombre de résultats limité par type, le total est annoncé', async () => {
  const [g] = await found('bruit', { limit: 6 });
  assert.equal(g.rows.length, 6);
  assert.equal(g.total, 45);
});

test('annonce ancienne trouvée par la recherche : l’écran Annonces la charge', async () => {
  assert.equal((await get('/api/news')).announcements.some((a) => a.id === 1), false);
  const list = (await get('/api/news?id=1')).announcements;
  assert.equal(list.some((a) => a.id === 1), true);
  assert.equal(list.length, 41);
  assert.equal((await get('/api/news?id=2')).announcements.some((a) => a.id === 2), false, 'autre groupe de TP');
});
