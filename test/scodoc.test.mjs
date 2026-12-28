import { test } from 'node:test';
import assert from 'node:assert/strict';
import { freshRuntime } from './helpers.mjs';

freshRuntime();
const { keepGrades, normalizeReleve, displayCode } = await import('../server/scodoc.mjs');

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

test('codes affichés comme dans l’emploi du temps', () => {
  assert.equal(displayCode('RT1R14'), 'R1.14');
  assert.equal(displayCode('RT2SA05'), 'SAÉ 2.05');
  assert.equal(displayCode('AUTRE'), 'AUTRE');
});
