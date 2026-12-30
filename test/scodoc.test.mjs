import { test } from 'node:test';
import assert from 'node:assert/strict';
import { freshRuntime } from './helpers.mjs';

freshRuntime();
const { keepGrades, normalizeReleve, displayCode, spread } = await import('../core/scodoc.mjs');

// Relevé au format de la passerelle (ScoDoc 9, BUT), valeurs inventées.
const releve = {
  publie: true,
  etudiant: { code_nip: '123', date_naissance: '2008-01-01', email: 'x@y' },
  semestre: { numero: 1, annee_universitaire: '2026-2027', notes: { value: '12.11', min: '03.67', moy: '11.19', max: '16.27' }, rang: { value: '21', total: 41 }, absences: { total: 3 } },
  ues: { BRT1UE1: { titre: 'C1 - Administrer', color: '#b80004', moyenne: { value: '12.66', moy: '11.00', rang: '10', total: 41 } } },
  ressources: {
    RT1R04: { titre: 'Électronique', moyenne: {}, evaluations: [
      { id: 1, coef: '01.00', description: 'DS', date: '2026-12-08T09:30:00+01:00', note: { value: '14.00', moy: '10.50' } },
      { id: 2, coef: '00.50', description: 'TP', date: '2026-12-01T09:30:00+01:00', note: { value: '08.00', moy: '11.00' } },
      { id: 3, coef: '01.00', description: 'Oral', note: { value: '~' } },
      { id: 4, coef: '01.00', description: 'Rattrapage', note: { value: 'ABS' } },
    ] },
  },
  saes: { RT1SA01: { titre: 'Hygiène', moyenne: {}, evaluations: [] } },
};

test('stockage : aucun champ d’état civil n’est gardé', () => {
  const kept = JSON.stringify(keepGrades(releve));
  assert.ok(!kept.includes('code_nip') && !kept.includes('date_naissance') && !kept.includes('absences'));
  assert.ok(kept.includes('C1 - Administrer'));
});

test('bulletin : moyennes, rang, moyenne indicative pondérée, notes non numériques', () => {
  const b = normalizeReleve(keepGrades(releve));
  assert.equal(b.moyenne, 12.11);
  assert.deepEqual(b.rang, { value: '21', total: 41 });
  assert.equal(b.ues[0].moyenne, 12.66);
  assert.equal(b.ues[0].rang.value, '10');
  const r = b.modules.find((m) => m.code === 'R1.04');
  assert.equal(r.moyenne, 12); // (14 × 1 + 8 × 0,5) / 1,5
  assert.equal(r.computed, true);
  assert.equal(r.evaluations[2].note, null); assert.equal(r.evaluations[2].mark, null);
  assert.equal(r.evaluations[3].mark, 'ABS');
  assert.equal(b.modules.find((m) => m.kind === 'sae').code, 'SAÉ 1.01');
});

// Évaluations telles que ScoDoc 9 les écrit (etud_eval_results) : poids par acronyme d'UE, note vide si l'évaluation est bloquée,
// coefficient absent hors évaluation normale, « ~ » tant que rien n'est noté.
test('évaluation : min et max de la promo, poids par compétence', () => {
  const evals = [
    { id: 1, coef: '01.00', note: { value: '14.00', min: '03.50', max: '18.25', moy: '10.50' }, poids: { 'UE 1.1': 1, 'UE 1.2': 0.5, 'UE 1.3': 0 } },
    { id: 2, coef: '01.00', note: { value: '~', min: '~', max: '~', moy: '~' }, poids: { 'UE 1.2': 1, 'UE 9.9': 2 } },
    { id: 3, coef: null, note: {}, poids: {} },
    { id: 4, coef: '01.00', note: { value: '00.00', min: '00.00', max: '12.00' }, poids: null },
    { id: 5, coef: '01.00', note: '12.00' },
  ];
  const r = { ues: { 'UE 1.1': { titre: 'Administrer' }, 'UE 1.2': { titre: 'Connecter' }, 'UE 1.3': { titre: 'Programmer' } }, ressources: { R101: { evaluations: evals } } };
  const [a, b, c, d, e] = normalizeReleve(keepGrades(r)).modules[0].evaluations;
  assert.equal(a.min, 3.5); assert.equal(a.max, 18.25);
  assert.deepEqual(a.poids, [{ code: 'UE 1.1', titre: 'Administrer', value: 1 }, { code: 'UE 1.2', titre: 'Connecter', value: 0.5 }], 'poids nul écarté');
  assert.equal(b.min, null); assert.equal(b.max, null);
  assert.deepEqual(b.poids, [{ code: 'UE 1.2', titre: 'Connecter', value: 1 }, { code: 'UE 9.9', titre: 'UE 9.9', value: 2 }], 'compétence inconnue : son code');
  assert.deepEqual([c.note, c.min, c.max, c.poids], [null, null, null, []]);
  assert.deepEqual([d.min, d.max, d.poids], [0, 12, []], 'un minimum de 0 est une vraie valeur');
  assert.deepEqual([e.note, e.min, e.max, e.poids], [12, null, null, []]);
});

test('répartition : 20 tranches d’un point, 20 dans la dernière, valeurs illisibles écartées', () => {
  const r = spread([0, 0.99, 1, 13.5, '13.75', 19.99, 20, null, '', 'ABS', -1, 21, NaN]);
  assert.equal(r.total, 7);
  assert.equal(r.counts.length, 20);
  assert.deepEqual([r.counts[0], r.counts[1], r.counts[13], r.counts[19]], [2, 1, 2, 2]);
  assert.equal(r.counts.reduce((a, b) => a + b, 0), r.total);
});

test('répartition : trop peu de notes pour rester anonyme, aucune valeur rendue', () => {
  assert.deepEqual(spread(['too low']), { few: true });
  assert.deepEqual(spread([10, 11, 12, 13, 14]), { few: true });
  assert.equal(spread([10, 11, 12, 13, 14, 15]).total, 6);
  assert.deepEqual(spread([]), { few: true });
});

test('codes affichés comme dans l’emploi du temps', () => {
  assert.equal(displayCode('RT1R14'), 'R1.14');
  assert.equal(displayCode('RT2SA05'), 'SAÉ 2.05');
  assert.equal(displayCode('AUTRE'), 'AUTRE');
});
