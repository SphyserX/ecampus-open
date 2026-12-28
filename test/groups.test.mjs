import { test } from 'node:test';
import assert from 'node:assert/strict';
import { groupTokens, isMine } from '../server/groups.mjs';

const mine = new Set(['B1']);
test('jetons de groupe dans les intitulés réels', () => {
  assert.deepEqual([...groupTokens('TP3 Groupe B1')], ['B1']);
  assert.deepEqual([...groupTokens('Dossier Technique GROUPE A2')], ['A2']);
  assert.deepEqual([...groupTokens('Compte-rendu du TP2 - A1')], ['A1']);
  assert.deepEqual([...groupTokens('Controle TP - groupe FI1 - B1 - partie 2')], ['B1']);
  assert.deepEqual([...groupTokens('RT1-FI-B1')], ['B1']);
  assert.equal(groupTokens('Synthèse "Découvrir son champ d\'activité"').size, 0);
  assert.equal(groupTokens('SAE 1.02 - S\'initier aux reseaux').size, 0);
  assert.equal(groupTokens('TP4 noté R1.04').size, 0);
});
test('un devoir est à moi sans groupe ou avec mon groupe', () => {
  assert.equal(isMine('Compte-rendu du TP2 - A1', mine), false);
  assert.equal(isMine('Compte-rendu du TP2 - B1', mine), true);
  assert.equal(isMine('Dépôt sites FI', mine), true);
  assert.equal(isMine('TP1 Groupe B2', mine), false);
});
