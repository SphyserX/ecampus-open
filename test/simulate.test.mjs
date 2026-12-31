import { test } from 'node:test';
import assert from 'node:assert/strict';
import { freshRuntime } from './helpers.mjs';

freshRuntime();
const { keepGrades, normalizeReleve } = await import('../core/scodoc.mjs');
const { simulate, parseNote, parseCoef } = await import('../core/simulate.mjs');

// Relevé BUT inventé, moyennes calculées à la main comme ScoDoc 9 (moy_mod, moy_ue, moy_sem).
const n = (value) => ({ value, min: '00.00', max: '20.00', moy: '10.00' });
const ev = (id, coef, value, poids, type = 0) => ({ id, description: `E${id}`, evaluation_type: type, coef, note: n(value), poids });
function releve({ notes = {}, ues = {}, extra = [] } = {}) {
  return {
    publie: true,
    semestre: { numero: 1, notes: { value: notes.general ?? '11.20' } },
    ues: {
      A: { titre: 'Compétence A', moyenne: { value: '12.00' }, bonus: '00.00', malus: '00.00', ECTS: { acquis: 0, total: 6 },
        ressources: { R1: { coef: 2, moyenne: '13.00' }, R2: { coef: 1, moyenne: '10.00' } }, saes: {}, ...ues.A },
      B: { titre: 'Compétence B', moyenne: { value: '10.00' }, bonus: '00.00', malus: '00.00', ECTS: { acquis: 0, total: 4 },
        ressources: { R2: { coef: 1, moyenne: '10.00' } }, saes: {}, ...ues.B },
    },
    ressources: {
      R1: { evaluations: [
        ev(1, '01.00', '16.00', { A: 1 }),
        ev(2, '01.00', '10.00', { A: 1 }),
        ev(3, '02.00', '~', { A: 1 }),
        ...extra,
      ] },
      R2: { evaluations: [ev(4, '01.00', '10.00', { A: 1, B: 1 }), ev(5, '01.00', 'EXC', { A: 1, B: 1 })] },
    },
    saes: {},
  };
}
const run = (r, edits, added) => simulate(normalizeReleve(keepGrades(r)), edits, added);

test('saisie : virgule acceptée, hors de 0 à 20 refusé', () => {
  assert.equal(parseNote('12,5'), 12.5); assert.equal(parseNote(' 0 '), 0); assert.equal(parseNote('20.00'), 20);
  for (const bad of ['', '21', '-1', 'abc', '1e1', '12,345']) assert.equal(parseNote(bad), null, bad);
  assert.equal(parseCoef('0,5'), 0.5); assert.equal(parseCoef('0'), null); assert.equal(parseCoef(''), null);
});

test('sans saisie : chaque moyenne est retrouvée et rien ne bouge', () => {
  const s = run(releve());
  assert.deepEqual(s.ues.A, { value: 12, delta: 0, reason: '' });
  assert.deepEqual(s.ues.B, { value: 10, delta: 0, reason: '' });
  assert.deepEqual(s.general, { value: 11.2, delta: 0, reason: '' });
  assert.deepEqual(s.checks.ues, { total: 2, ok: 2, max: 0 });
  assert.equal(s.checks.modules.ok, s.checks.modules.total);
});

test('une note à venir : ressource, compétence et moyenne générale se recalculent', () => {
  const s = run(releve(), { 'R1/3': 17 });
  // R1 : (16 + 10 + 2 × 17) / 4 = 15 ; A : (2 × 15 + 10) / 3 = 13,33 ; générale : (6 × 13,33 + 4 × 10) / 10 = 12
  assert.equal(s.modules.R1.value, 15); assert.equal(s.modules.R1.delta, 2);
  assert.equal(s.ues.A.value, 13.33); assert.equal(s.ues.A.delta, 1.33);
  assert.deepEqual(s.ues.B, { value: 10, delta: 0, reason: '' });
  assert.equal(s.general.value, 12); assert.equal(s.general.delta, 0.8);
});

test('changer une note, EXC noté, et « Ajouter une note » avec son coefficient', () => {
  assert.equal(run(releve(), { 'R1/1': 6 }).ues.A.value, 8.67); // R1 = 8
  const s = run(releve(), { 'R2/5': 16 }); // R2 = 13
  assert.equal(s.ues.B.value, 13); assert.equal(s.ues.A.value, 13);
  const added = run(releve(), {}, [{ module: 'R1', coef: 2, note: 19 }]); // R1 = (26 + 38) / 4 = 16
  assert.equal(added.ues.A.value, 14); assert.equal(added.modules.R1.value, 16);
  assert.equal(added.ues.B.delta, 0);
});

test('ABS compte zéro dans la compétence, comme chez ScoDoc', () => {
  const r = releve({ notes: { general: '05.60' }, ues: { A: { moyenne: { value: '06.00' }, ressources: { R1: { coef: 2, moyenne: '06.50' }, R2: { coef: 1, moyenne: '05.00' } } }, B: { moyenne: { value: '05.00' }, ressources: { R2: { coef: 1, moyenne: '05.00' } } } } });
  r.ressources.R1.evaluations[0] = ev(1, '01.00', 'ABS', { A: 1 });
  r.ressources.R1.evaluations[1] = ev(2, '01.00', '13.00', { A: 1 });
  r.ressources.R2.evaluations[1] = ev(5, '01.00', 'ABS', { A: 1, B: 1 });
  const s = run(r);
  assert.equal(s.ues.A.reason, ''); assert.equal(s.ues.B.reason, ''); assert.equal(s.general.reason, '');
  assert.equal(run(r, { 'R1/1': 13 }).ues.A.value, 10.33);
});

test('compétence non retrouvée : pas de moyenne simulée pour elle, les autres restent', () => {
  // ScoDoc annonce 13,00 en B (note saisie à l'UE, capitalisation…) : le calcul donne 10.
  const r = releve({ notes: { general: '12.40' }, ues: { B: { moyenne: { value: '13.00' } } } });
  const s = run(r, { 'R1/3': 17 });
  assert.equal(s.ues.B.value, null); assert.match(s.ues.B.reason, /ne retrouve pas/);
  assert.equal(s.ues.A.value, 13.33);
  // B n'est pas touchée : sa moyenne reste celle de ScoDoc, la générale se calcule.
  assert.equal(s.general.value, 13.2);
  const touched = run(r, { 'R2/4': 20 });
  assert.equal(touched.general.value, null); assert.ok(touched.general.reason);
  assert.equal(s.checks.ues.ok, 1); assert.equal(s.checks.ues.max, 3);
});

test('ressource non retrouvée : la compétence n’est bloquée que si on la touche', () => {
  // ScoDoc compte 16,00 en R1 (évaluation 2 pas encore « complète ») ; la compétence, elle, se retrouve.
  const r = releve({ notes: { general: '12.40' }, ues: { A: { moyenne: { value: '14.00' }, ressources: { R1: { coef: 2, moyenne: '16.00' }, R2: { coef: 1, moyenne: '10.00' } } } } });
  assert.equal(run(r).ues.A.reason, '');
  assert.equal(run(r, { 'R2/4': 16 }).ues.A.value, 16);
  const s = run(r, { 'R1/3': 12 });
  assert.equal(s.ues.A.value, null); assert.match(s.ues.A.reason, /R1/);
  assert.equal(s.general.value, null);
  assert.equal(s.modules.R1.exact, false);
});

test('bonus, malus, évaluation bonus, rattrapage et session 2', () => {
  const b = releve({ notes: { general: '11.20' }, ues: { A: { moyenne: { value: '12.00' }, bonus: '00.50', malus: '00.50' } } });
  assert.equal(run(b, { 'R1/3': 17 }).ues.A.value, 13.33);
  // Évaluation « bonus » : note × poids ajoutée à la moyenne de la ressource.
  const bonus = releve({ extra: [ev(9, null, '01.00', { A: 1 }, 3)], notes: { general: '11.60' }, ues: { A: { moyenne: { value: '12.67' }, ressources: { R1: { coef: 2, moyenne: '14.00' }, R2: { coef: 1, moyenne: '10.00' } } } } });
  assert.equal(run(bonus).ues.A.reason, '');
  assert.equal(run(bonus, { 'R1/3': 17 }).ues.A.value, 14); // R1 = 15 + 1
  // Rattrapage : gardé s'il dépasse la moyenne ; session 2 : la remplace.
  const rat = releve({ extra: [ev(9, null, '15.00', { A: 1 }, 1)], notes: { general: '12.00' }, ues: { A: { moyenne: { value: '13.33' }, ressources: { R1: { coef: 2, moyenne: '15.00' }, R2: { coef: 1, moyenne: '10.00' } } } } });
  assert.equal(run(rat).ues.A.reason, '');
  assert.equal(run(rat, { 'R1/3': 20 }).ues.A.value, 14.33); // R1 = 16,5 > 15
  assert.equal(run(rat, { 'R1/3': 1 }).ues.A.value, 13.33);
  const s2 = releve({ extra: [ev(9, null, '15.00', { A: 1 }, 2)], notes: { general: '12.00' }, ues: { A: { moyenne: { value: '13.33' }, ressources: { R1: { coef: 2, moyenne: '15.00' }, R2: { coef: 1, moyenne: '10.00' } } } } });
  assert.equal(run(s2, { 'R1/3': 20 }).ues.A.value, 13.33);
});

test('moyenne générale : UE sans note comptée zéro ou écartée, selon ce que ScoDoc a fait', () => {
  const empty = { moyenne: { value: '~' }, ressources: { R3: { coef: 1, moyenne: '~' } } };
  const base = (general) => { const r = releve({ notes: { general }, ues: { B: empty } }); r.ressources.R3 = { evaluations: [ev(7, '01.00', '~', { B: 1 })] }; r.ressources.R2.evaluations.forEach((e) => { e.poids = { A: 1 }; }); return r; };
  assert.equal(run(base('07.20'), { 'R3/7': 15 }).general.value, 13.2); // zéro compté : (72 + 60) / 10
  assert.equal(run(base('12.00'), { 'R3/7': 15 }).general.value, 13.2); // UE vide écartée
  assert.equal(run(base('12.00')).general.value, 12);
  const s = run(base('09.00'));
  assert.equal(s.general.value, null); assert.match(s.general.reason, /ne retrouve pas/);
});

test('relevé sans coefficients ou sans moyenne générale : rien n’est inventé', () => {
  const r = releve();
  delete r.ues.A.ressources; delete r.ues.A.saes; delete r.ues.B.ECTS;
  r.semestre.notes = { value: '-' };
  const s = run(r, { 'R1/3': 17 });
  assert.equal(s.ues.A.value, null); assert.match(s.ues.A.reason, /coefficients/);
  assert.equal(s.general.value, null); assert.match(s.general.reason, /ScoDoc ne donne pas/);
  assert.equal(s.modules.R1.value, 15);
});
