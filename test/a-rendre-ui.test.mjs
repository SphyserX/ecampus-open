// Tri et comptes de « À rendre », partagés par la liste, le rail, la barre d'onglets et la pastille de l'icône (ui/format.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { groupOf, nextDue, firstShown, toDo, GROUPS } from '../ui/format.js';

const now = 1_800_000_000, D = 86400;
const a = (id, days, state = days < 0 ? 'retard' : 'non_rendu', o = {}) => ({ id, duedate: days == null ? null : now + days * D, state, ...o });

test('carte du haut : la prochaine échéance à venir, jamais un retard tant qu’il reste quelque chose à venir', () => {
  assert.equal(nextDue([a(1, -60), a(2, -1), a(3, 5), a(4, 2), a(5, 1, 'rendu'), a(6, 1, 'fait')], now).id, 4);
  assert.equal(nextDue([a(1, -20), a(2, -1), a(3, -5), a(4, null)], now).id, 2, 'sinon le retard le plus récent');
  assert.equal(nextDue([a(1, -60, 'retard', { old: true }), a(2, null)], now), null, 'un « ancien » n’y vient jamais');
  assert.equal(nextDue([a(1, 0)], now).id, 1, 'à l’heure même de l’échéance');
});

test('fiche ouverte d’office : la prochaine échéance, sinon ce qui reste à rendre, sinon le premier', () => {
  assert.equal(firstShown([a(1, -3), a(2, 4)], now), 2);
  assert.equal(firstShown([a(1, 2, 'rendu'), a(2, null)], now), 2);
  assert.equal(firstShown([a(1, 2, 'rendu')], now), 1);
  assert.equal(firstShown([], now), null);
});

test('groupes : « fait » avec les rendus, les anciens à part et en dernier, hors des comptes', () => {
  assert.deepEqual([a(1, 1, 'rendu'), a(2, 1, 'fait'), a(3, -40, 'retard', { old: true }), a(4, -4), a(5, 3), a(6, null)].map((x) => groupOf(x, now)), ['done', 'done', 'old', 'late', 'week', 'later']);
  assert.equal(GROUPS.at(-1)[0], 'old');
  assert.deepEqual([a(1, 1, 'rendu'), a(2, 1, 'fait'), a(3, -40, 'retard', { old: true }), a(4, -4), a(5, 3, 'brouillon')].map(toDo), [false, false, false, true, true]);
});
