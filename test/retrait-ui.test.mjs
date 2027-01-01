// Phrases de la confirmation quand on retire tous les fichiers d'un devoir (ui/retrait.js, web et Android).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { withdrawNotes } from '../ui/retrait.js';

test('retrait : ce que devient le devoir est dit avant de confirmer', () => {
  const rendu = withdrawNotes({});
  assert.match(rendu, /supprimés d'eCampus.*non rendu/);
  assert.match(rendu, /copie/);
  assert.doesNotMatch(rendu, /retard/);
});
test('retrait : un texte en ligne gardé, un brouillon et une échéance passée changent la phrase', () => {
  assert.match(withdrawNotes({ keepsText: true }), /texte en ligne y reste/);
  assert.doesNotMatch(withdrawNotes({ keepsText: true }), /non rendu/);
  assert.match(withdrawNotes({ draft: true }), /brouillon/);
  assert.match(withdrawNotes({ duedate: 100, now: 200 }), /échéance est passée.*en retard/);
  assert.doesNotMatch(withdrawNotes({ duedate: 300, now: 200 }), /retard/);
});
