// Simulateur de moyenne : recalcule un bulletin BUT avec des notes saisies, sans rien écrire. Module pur, lu par l'écran Notes.
//
// Formule de ScoDoc 9 (app/comp/moy_mod.py, moy_ue.py, moy_sem.py), avec pour chaque évaluation son coefficient c, sa note n et
// son poids p vers une compétence (UE) :
//   moyenne d'une ressource ou SAÉ dans l'UE = somme(p × c × n) / somme(p × c), ABS comptant 0, EXC, ATT et « pas de note » écartées ;
//   moyenne d'UE = somme(coef du module × sa moyenne) / somme(coef), modules sans note écartés, puis bonus et malus, de 0 à 20 ;
//   moyenne générale indicative = moyennes d'UE pondérées par leurs ECTS (UE sans note : 0, ou écartée, selon le réglage du site).
// Chaque moyenne actuelle est d'abord recalculée : à plus de 0,01 de celle de ScoDoc, aucune moyenne simulée n'est donnée.

const NORMAL = 0;
const RATTRAPAGE = 1;
const SESSION2 = 2;
const BONUS = 3;
const TOLERANCE = 0.01 + 1e-9;

const round = (n) => Math.round(n * 100 + Math.sign(n) * 1e-7) / 100;
const clip = (n) => Math.min(20, Math.max(0, n));
const same = (a, b) => (a == null || b == null ? a == null && b == null : Math.abs(a - b) <= TOLERANCE);
const mean = (rows) => {
  const w = rows.reduce((t, [p]) => t + p, 0);
  return w > 0 ? rows.reduce((t, [p, n]) => t + p * n, 0) / w : null;
};

const decimal = (s) => (/^\s*\d{1,3}([.,]\d{0,2})?\s*$/.test(String(s ?? '')) ? Number(String(s).replace(',', '.')) : null);
// Note saisie : de 0 à 20, virgule acceptée ; null si le champ est vide ou faux.
export const parseNote = (s) => { const n = decimal(s); return n != null && n <= 20 ? n : null; };
export const parseCoef = (s) => { const n = decimal(s); return n != null && n > 0 && n <= 100 ? n : null; };

const weight = (e, ue) => e.poids?.find((p) => p.code === ue)?.value ?? 0;
const value = (e) => e.note ?? (e.zero ? 0 : null);

// Moyenne d'un module dans une UE. undefined : la règle ne peut pas être suivie avec ce que le relevé donne.
function moduleInUe(evaluations, ue) {
  const counted = (type) => evaluations.filter((e) => e.type === type && weight(e, ue) > 0 && value(e) != null);
  let avg = mean(counted(NORMAL).map((e) => [weight(e, ue) * (e.coef ?? 0), value(e)]));
  // Le relevé ne donne pas le coefficient d'un rattrapage ou d'une session 2 : une seule note, il s'annule ; plusieurs, non.
  const second = evaluations.some((e) => e.type === SESSION2);
  const special = counted(second ? SESSION2 : RATTRAPAGE);
  if (special.length > 1) return undefined;
  if (special.length) avg = second ? value(special[0]) : avg == null ? null : Math.max(avg, value(special[0]));
  const bonus = evaluations.filter((e) => e.type === BONUS && weight(e, ue) > 0);
  if (avg != null && bonus.length) avg = clip(bonus.reduce((t, e) => t + (value(e) ?? 0) * weight(e, ue), avg));
  return avg;
}

// Évaluations d'un module avec les notes saisies (`edits` : « module/évaluation » → note) et les notes ajoutées.
function simulated(m, ues, edits, added) {
  const out = m.evaluations.map((e) => {
    const n = edits[`${m.raw}/${e.id}`];
    return n == null ? e : { ...e, note: n, zero: false, edited: n !== value(e) };
  });
  // Note ajoutée : poids 1 dans chaque compétence de la ressource, le réglage par défaut de ScoDoc.
  const poids = ues.filter((u) => u.coefs[m.raw]?.coef > 0).map((u) => ({ code: u.code, value: 1 }));
  for (const a of added) if (a.module === m.raw && a.coef != null && a.note != null) out.push({ type: NORMAL, coef: a.coef, note: a.note, poids, edited: true });
  return out;
}

// Moyenne affichée d'une ressource (indicative, calculée par l'appli : ScoDoc n'en donne pas).
const indicative = (evaluations) => mean(evaluations.filter((e) => e.note != null && e.coef).map((e) => [e.coef, e.note]));

// Moyenne d'UE à partir des moyennes de ses modules (`of(code)`), bonus et malus compris.
function ueAverage(u, of) {
  const avg = mean(Object.entries(u.coefs).filter(([code, c]) => c.coef > 0 && of(code) != null).map(([code, c]) => [c.coef, of(code)]));
  return avg == null ? null : clip(avg + u.bonus - u.malus);
}

function generalAverage(ues, values, skipEmpty) {
  const rows = ues.filter((u) => !skipEmpty || values[u.code] != null).map((u) => [u.poidsEcts, values[u.code] ?? 0]);
  return mean(rows);
}

// Résultat d'une moyenne : { value, delta, reason }. `reason` non vide : pas de moyenne simulée.
const blocked = (reason) => ({ value: null, delta: 0, reason });
const result = (ref, next) => {
  if (next == null) return { value: ref, delta: 0, reason: '' };
  const v = round(next);
  return { value: v, delta: ref == null ? 0 : round(v - ref), reason: '' };
};

// Compteurs de la vérification : moyennes recalculées, retrouvées, plus grand écart.
function count(c, ok, ref, ours) {
  c.total++; if (ok) c.ok++;
  if (ref != null && ours != null) c.max = Math.max(c.max, round(Math.abs(ours - ref)));
}

export function simulate(bulletin, edits = {}, added = []) {
  const ues = bulletin.ues.filter((u) => !u.sport);
  const modules = {}; // code → { value, delta, exact } pour l'affichage
  const inUe = {}; // « UE/module » → { exact, base, next, ref, touched }
  const checks = { modules: { total: 0, ok: 0, max: 0 }, ues: { total: 0, ok: 0, max: 0 }, general: { total: 0, ok: 0, max: 0 } };

  for (const m of bulletin.modules) {
    const after = simulated(m, ues, edits, added);
    // Une ressource dont ScoDoc donne la moyenne garde son écart à partir d'elle.
    const base = indicative(m.evaluations);
    const next = indicative(after);
    const shown = m.computed || m.moyenne == null ? next : next == null || base == null ? m.moyenne : clip(m.moyenne + next - base);
    modules[m.raw] = { ...result(m.moyenne, shown), exact: true };
    for (const u of ues) {
      const c = u.coefs[m.raw];
      if (!c || !(c.coef > 0)) continue;
      const before = moduleInUe(m.evaluations, u.code);
      const ours = moduleInUe(after, u.code);
      const exact = before !== undefined && ours !== undefined && same(before, c.moyenne);
      count(checks.modules, exact, c.moyenne, before);
      if (!exact) modules[m.raw].exact = false;
      const touched = after.some((e) => e.edited && weight(e, u.code) > 0);
      inUe[`${u.code}/${m.raw}`] = { exact, base: exact ? before : c.moyenne, next: exact ? ours : c.moyenne, touched };
    }
  }

  const values = {}; // moyennes d'UE non arrondies, pour la moyenne générale
  const out = {};
  let unknown = false; // une compétence touchée sans moyenne simulée
  for (const u of ues) {
    const codes = Object.keys(u.coefs);
    const rows = codes.map((code) => inUe[`${u.code}/${code}`]);
    const of = (key) => (code) => (inUe[`${u.code}/${code}`] ? inUe[`${u.code}/${code}`][key] : u.coefs[code].moyenne);
    const touched = rows.some((r) => r?.touched);
    values[u.code] = u.moyenne;
    if (!codes.length) {
      out[u.code] = blocked('ScoDoc ne donne pas les coefficients de cette compétence.');
      if (bulletin.modules.some((m) => simulated(m, ues, edits, added).some((e) => e.edited && weight(e, u.code) > 0))) unknown = true;
      continue;
    }
    const base = ueAverage(u, of('base'));
    const ok = same(base == null ? null : round(base), u.moyenne);
    count(checks.ues, ok, u.moyenne, base == null ? null : round(base));
    const wrong = codes.filter((code) => inUe[`${u.code}/${code}`]?.touched && !inUe[`${u.code}/${code}`].exact);
    if (!ok) out[u.code] = blocked('L’appli ne retrouve pas le calcul de ScoDoc.');
    else if (wrong.length) out[u.code] = blocked(`La moyenne de ${wrong.map((raw) => bulletin.modules.find((m) => m.raw === raw).code).join(', ')} n’est pas retrouvée.`);
    else if (!touched) out[u.code] = result(u.moyenne, null);
    else {
      const next = ueAverage(u, of('next'));
      // L'écart part de la moyenne de ScoDoc : les arrondis du relevé s'annulent.
      values[u.code] = u.moyenne == null || base == null || next == null ? next : clip(u.moyenne + next - base);
      out[u.code] = result(u.moyenne, values[u.code]);
    }
    if (out[u.code].reason && touched) unknown = true;
  }

  return { ues: out, modules, general: general(bulletin.moyenne, ues, values, unknown, checks), checks };
}

function general(ref, ues, values, unknown, checks) {
  if (ref == null) return blocked('ScoDoc ne donne pas de moyenne générale.');
  if (!ues.length || ues.some((u) => u.poidsEcts == null)) return blocked('ScoDoc ne donne pas les ECTS de chaque compétence.');
  const current = Object.fromEntries(ues.map((u) => [u.code, u.moyenne]));
  const tries = [false, true].map((skip) => ({ skip, base: generalAverage(ues, current, skip) }));
  const fits = tries.filter((t) => t.base != null && same(round(t.base), ref));
  const nearest = tries.map((t) => t.base).filter((b) => b != null).sort((a, b) => Math.abs(a - ref) - Math.abs(b - ref))[0];
  count(checks.general, !!fits.length, ref, nearest == null ? null : round(nearest));
  if (!fits.length) return blocked('L’appli ne retrouve pas le calcul de ScoDoc.');
  if (unknown) return blocked('Une compétence touchée n’a pas de moyenne simulée.');
  const nexts = fits.map((t) => clip(ref + generalAverage(ues, values, t.skip) - t.base));
  // Les deux réglages retrouvent la moyenne actuelle mais divergent avec les notes saisies : rien à affirmer.
  if (Math.max(...nexts) - Math.min(...nexts) > TOLERANCE) return blocked('Le relevé ne dit pas comment compter une compétence sans note.');
  return result(ref, nexts[0]);
}
