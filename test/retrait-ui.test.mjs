// Phrases du retrait de tous les fichiers d'un devoir (ui/retrait.js, web et Android).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { withdrawNotes, withdrawDone } from '../ui/retrait.js';

test('retrait : ce que devient le devoir est dit avant de confirmer', () => {
  const rendu = withdrawNotes({});
  assert.match(rendu, /supprimés d'eCampus.*ne comptera plus comme rendu/);
  assert.match(rendu, /copie/);
  assert.doesNotMatch(rendu, /retard|noté|texte/);
});
test('retrait : texte gardé, le devoir reste rendu, mais daté d\'aujourd\'hui', () => {
  assert.match(withdrawNotes({ keepsText: true }), /texte en ligne y reste.*reste rendu/);
  assert.doesNotMatch(withdrawNotes({ keepsText: true }), /ne comptera plus|retard/);
  assert.match(withdrawNotes({ keepsText: true, duedate: 100, now: 200 }), /daté d'aujourd'hui.*en retard/);
});
test('retrait : brouillon, échéance passée et devoir noté changent la phrase', () => {
  assert.match(withdrawNotes({ draft: true }), /brouillon/);
  assert.doesNotMatch(withdrawNotes({ draft: true }), /rendu/);
  assert.match(withdrawNotes({ duedate: 100, now: 200 }), /échéance est passée.*en retard/);
  assert.doesNotMatch(withdrawNotes({ duedate: 300, now: 200 }), /retard/);
  for (const more of [{}, { keepsText: true }, { draft: true }]) assert.match(withdrawNotes({ graded: true, ...more }), /déjà noté/);
  assert.doesNotMatch(withdrawNotes({ graded: true }), /ne comptera plus/);
});
test('retrait fait : le résultat reprend le mot du bouton', () => {
  assert.equal(withdrawDone(false), "Ton dépôt est retiré d'eCampus.");
  assert.equal(withdrawDone(true), "Tes fichiers sont retirés d'eCampus.");
});
