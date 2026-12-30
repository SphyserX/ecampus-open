import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { notesFor, parseNotes } from '../server/changelog.mjs';

const MD = `# Journal des versions

Texte d'introduction ignoré.

## 1.4.0

### Nouveautés
- **Mise à jour en un clic** depuis l'appli.
- Notes de version.

## 1.3.0 (2026-12-22)

- Messages du projet.

## 1.2.10
- Dix.
`;

test('notesFor : rend la section d\'une version, sans son titre', () => {
  assert.equal(notesFor(MD, '1.4.0'), '### Nouveautés\n- **Mise à jour en un clic** depuis l\'appli.\n- Notes de version.');
  assert.equal(notesFor(MD, '1.3.0'), '- Messages du projet.', 'une date après le numéro est permise');
  assert.equal(notesFor(MD, 'v1.3.0'), '- Messages du projet.', 'le v est accepté');
});

test('notesFor : version absente, ou préfixe d\'une autre (1.2.1 contre 1.2.10) : null', () => {
  assert.equal(notesFor(MD, '1.2.1'), null);
  assert.equal(notesFor(MD, '9.9.9'), null);
  assert.equal(notesFor('', '1.4.0'), null);
  assert.equal(notesFor(null, '1.4.0'), null);
  assert.equal(notesFor(MD, '1.2.10'), '- Dix.');
});

test('notesFor : une version dev a les notes de la version qu\'elle prépare, sauf section à son nom', () => {
  assert.equal(notesFor(MD, '1.3.0-dev.2'), '- Messages du projet.');
  assert.equal(notesFor(MD, 'v1.3.0-dev.2'), '- Messages du projet.');
  assert.equal(notesFor(`${MD}\n## 1.3.0-dev.2\n- essai\n`, '1.3.0-dev.2'), '- essai');
  assert.equal(notesFor(MD, '1.3.0-beta'), null);
  assert.equal(notesFor(MD, '9.9.9-dev.1'), null);
});

test('notesFor : texte trop long coupé, retours chariot Windows acceptés', () => {
  const long = `## 2.0.0\n${'- x\n'.repeat(5000)}`;
  assert.ok(notesFor(long, '2.0.0').length <= 8000);
  assert.equal(notesFor('## 1.0.0\r\n- a\r\n- b\r\n', '1.0.0'), '- a\n- b');
});

test('parseNotes : titres, listes, paragraphes, gras et liens https', () => {
  assert.deepEqual(parseNotes('### Nouveautés\n- **Gras** puis [doc](https://exemple.fr/a).\n- Simple\n\nUn paragraphe\nsur deux lignes.'), [
    { type: 'h', text: [{ t: 'Nouveautés' }] },
    { type: 'ul', items: [
      [{ t: 'Gras', b: true }, { t: ' puis ' }, { t: 'doc', href: 'https://exemple.fr/a' }, { t: '.' }],
      [{ t: 'Simple' }],
    ] },
    { type: 'p', text: [{ t: 'Un paragraphe sur deux lignes.' }] },
  ]);
});

test('parseNotes : rien n\'est interprété comme HTML, un lien non https reste du texte', () => {
  const out = parseNotes('- <img src=x onerror=alert(1)> [x](javascript:alert(1)) [y](http://a.fr) `code`');
  assert.deepEqual(out, [{ type: 'ul', items: [[{ t: '<img src=x onerror=alert(1)> [x](javascript:alert(1)) [y](http://a.fr) `code`' }]] }]);
  assert.deepEqual(parseNotes(''), []);
  assert.deepEqual(parseNotes(null), []);
});

test('CHANGELOG.md du dépôt : une section pour la version de package.json', () => {
  const md = readFileSync(new URL('../CHANGELOG.md', import.meta.url), 'utf8');
  const { version } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  assert.ok(notesFor(md, version)?.trim(), `section ## ${version} manquante ou vide dans CHANGELOG.md`);
});
