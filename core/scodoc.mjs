// Bulletin de notes ScoDoc : rangement, mise en forme et notes nouvelles. La connexion au CAS et la lecture du bulletin sont
// faites par la plateforme (rt.bulletin : serveur sur le web, code natif sur Android), qui retire l'état civil du relevé.
import { rt } from './runtime.mjs';
import { getMeta, setMeta, SET_META, CLAIM } from './db.mjs';
import { courseLabels } from './names.mjs';
import { subject, toJustify, absenceKey, absenceWhen } from './absences.mjs';

const nowSec = () => Math.floor(Date.now() / 1000);

// Seules les notes sont gardées : l'état civil du relevé (INE, NIP, naissance, e-mails) n'est jamais stocké.
export function keepGrades(r) {
  if (!r || typeof r !== 'object') return null;
  const { publie, ues, ressources, saes, options } = r;
  const sem = r.semestre ?? {};
  return { publie, ues, ressources, saes, options, semestre: { numero: sem.numero, annee_universitaire: sem.annee_universitaire, date_debut: sem.date_debut, notes: sem.notes, rang: sem.rang, ECTS: sem.ECTS } };
}

// Lit le bulletin et le range (une lecture à la fois). Une panne lève une erreur et n'efface jamais le bulletin déjà rangé.
let reading = null;
export function syncScodoc(now = nowSec()) {
  reading ??= readBulletin(now).finally(() => { reading = null; });
  return reading;
}
async function readBulletin(now) {
  if (!(await rt.bulletin.enabled())) return { skipped: true };
  const list = await rt.bulletin.read();
  if (!list) return { skipped: true, blocked: true };
  await rt.db.tx(function* (t) {
    for (const s of list) {
      if (!/^\d+$/.test(String(s.id))) continue;
      yield t.run(`INSERT INTO scodoc(semestre, json, synced_at) VALUES(?,?,?)
        ON CONFLICT(semestre) DO UPDATE SET json=excluded.json, synced_at=excluded.synced_at`,
      String(s.id), JSON.stringify({ semestre: s.semestre ?? {}, releve: s.releve ?? null, absences: s.absences ?? null }), now);
    }
    // Première lecture des absences publiées : celles déjà là sont notées comme connues, sans alerte.
    if (list.some((s) => s.absences) && !(yield t.get("SELECT value FROM meta WHERE key = 'absences_read'"))?.value) {
      for (const a of list.flatMap((s) => s.absences?.list ?? [])) yield t.run(CLAIM, absenceKey(a), now);
      yield t.run(SET_META, 'absences_read', '1');
    }
    yield t.run(SET_META, 'scodoc_synced', String(now));
    yield t.run(SET_META, 'scodoc_error', '');
  });
  // La toute première lecture ne compte rien comme « nouveau » : seules les notes publiées ensuite le seront.
  if ((await seenKeys()) == null) await markSeen();
  return { semestres: list.length };
}

// Bulletin ScoDoc (format BUT) ramené à une forme stable pour l'interface.
// Les notes absentes valent « ~ » ou « - » chez ScoDoc : elles deviennent null.
const num = (v) => {
  const x = typeof v === 'object' && v !== null ? v.value : v;
  const n = Number(String(x ?? '').replace(',', '.'));
  return x === '' || x == null || Number.isNaN(n) ? null : n;
};
// Note non chiffrée (« ABS », « EXC »…) ; « ~ » et « - » veulent dire pas encore de note.
const markOf = (e) => { const raw = typeof e.note === 'object' ? e.note?.value : e.note; return num(e.note) == null && raw && raw !== '~' && raw !== '-' ? String(raw) : null; };
const isGraded = (e) => num(e.note) != null || !!markOf(e);
const stats = (o) => (o && typeof o === 'object' ? { min: num(o.min), max: num(o.max), moy: num(o.moy) } : null);

// « RT1R04 » devient « R1.04 » et « RT1SA01 » « SAÉ 1.01 », comme dans l'emploi du temps.
export const displayCode = (c) => String(c).replace(/^RT(\d)R(\d+)$/, 'R$1.$2').replace(/^RT(\d)SA(\d+)$/, 'SAÉ $1.$2');

// `extra(code, évaluation)` : champs ajoutés à une évaluation (voir evaluationExtra).
export function normalizeReleve(r, extra = null) {
  if (!r || typeof r !== 'object') return null;
  // Poids d'une évaluation dans chaque compétence, par code d'UE chez ScoDoc ; 0 : elle n'y compte pas.
  const poids = (p) => Object.entries(p ?? {}).map(([code, v]) => ({ code, titre: r.ues?.[code]?.titre ?? code, value: num(v) })).filter((x) => x.value > 0);
  const modules = (kind, src) => Object.entries(src ?? {}).map(([code, m]) => {
    const evaluations = (m.evaluations ?? []).map((e) => {
      const row = {
        id: e.id, description: e.description || 'Évaluation', date: e.date ?? e.date_debut ?? null,
        coef: num(e.coef), note: num(e.note), moy: num(e.note?.moy), min: num(e.note?.min), max: num(e.note?.max), poids: poids(e.poids),
        mark: markOf(e), // « ABS », « EXC »… tels quels
        // Pour le simulateur : 0 normale, 1 rattrapage, 2 session 2, 3 bonus ; ABS compte zéro.
        type: num(e.evaluation_type) ?? 0, zero: markOf(e)?.toUpperCase() === 'ABS',
      };
      return extra ? { ...row, ...extra(code, e) } : row;
    });
    // Le bulletin BUT ne donne pas de moyenne par ressource : moyenne des notes pondérée par les coefficients.
    const noted = evaluations.filter((e) => e.note != null && e.coef);
    const w = noted.reduce((t, e) => t + e.coef, 0);
    const own = num(m.moyenne);
    return {
      code: displayCode(code), raw: code, kind, titre: m.titre ?? code, evaluations, fresh: evaluations.some((e) => !!e.fresh),
      moyenne: own ?? (w ? Math.round((noted.reduce((t, e) => t + e.note * e.coef, 0) / w) * 100) / 100 : null),
      computed: own == null && !!w, stats: stats(m.moyenne),
    };
  });
  const ues = Object.entries(r.ues ?? {}).map(([code, u]) => ({
    code, titre: u.titre ?? code, moyenne: num(u.moyenne), stats: stats(u.moyenne), ects: num(u.ECTS?.acquis ?? u.ects), color: u.color ?? null,
    rang: u.moyenne?.rang ? { value: u.moyenne.rang, total: u.moyenne.total ?? null } : null,
    // Pour le simulateur : coefficient et moyenne de chaque ressource ou SAÉ dans cette compétence, bonus, malus, poids ECTS.
    coefs: Object.fromEntries(Object.entries({ ...u.ressources, ...u.saes }).map(([raw, m]) => [raw, { coef: num(m.coef), moyenne: num(m.moyenne) }])),
    bonus: num(u.bonus) ?? 0, malus: num(u.malus) ?? 0, poidsEcts: num(u.ECTS?.total), sport: u.type === 1,
  }));
  return {
    publie: r.publie !== false,
    semestre: { numero: r.semestre?.numero ?? null, annee: r.semestre?.annee_universitaire ?? null },
    moyenne: num(r.semestre?.notes), rang: r.semestre?.rang ? { value: r.semestre.rang.value ?? null, total: r.semestre.rang.total ?? null } : null,
    ues, modules: [...modules('ressource', r.ressources), ...modules('sae', r.saes)],
  };
}

const parseRow = (r) => { try { return { ...JSON.parse(r.json), synced: r.synced_at, id: r.semestre }; } catch { return null; } };
const newestFirst = (a, b) => String(b.semestre?.date_debut ?? b.id).localeCompare(String(a.semestre?.date_debut ?? a.id)) || Number(b.id) - Number(a.id);

// Semestres rangés, le plus récent d'abord : [{ id, semestre, releve, synced }].
const storedSemesters = async () => (await rt.db.all('SELECT semestre, json, synced_at FROM scodoc')).map(parseRow).filter(Boolean).sort(newestFirst);
export const semesters = async () => (await storedSemesters()).map((r) => ({ id: r.id, titre: r.semestre?.titre_num ?? r.semestre?.titre ?? `Semestre ${r.releve?.semestre?.numero ?? r.id}` }));

// Bulletin d'un semestre (le plus récent par défaut).
export async function bulletin(id = null) {
  const list = await storedSemesters();
  if (!list.length) return null;
  const pick = (id && list.find((r) => r.id === String(id))) || list[0];
  const b = normalizeReleve(pick.releve, await evaluationExtra(pick.id));
  if (!b) return null;
  // Titres ScoDoc abrégés (« Ini. Rés. ») : on prend le nom du cours eCampus de même code, renommage compris.
  const label = await courseLabels();
  const courses = await rt.db.all('SELECT id, fullname FROM courses');
  for (const m of b.modules) {
    const c = courses.find((x) => x.fullname.endsWith(`(${m.raw})`));
    if (c) m.titre = label(c.id, c.fullname);
  }
  // Absences : null quand l'IUT ne les publie pas (ou que la passerelle n'en dit rien).
  const absences = pick.absences && { ...pick.absences, list: pick.absences.list.map((a) => ({ ...a, matiere: subject(a.matiere, pick.releve, courses, label, displayCode) })) };
  return { id: pick.id, titre: pick.semestre?.titre_num ?? pick.semestre?.titre ?? null, synced: pick.synced, ...b, absences: absences ?? null };
}

// ---- Répartition des notes de la promo ----
const FEW = 6; // en dessous, les notes d'une évaluation ne sont plus anonymes (même seuil que la passerelle)
// Notes sur 20 rangées en tranches d'un point (20 compte dans la dernière) : { counts, total }, ou { few: true }.
export function spread(list) {
  const notes = list.map(num).filter((n) => n != null && n >= 0 && n <= 20);
  if (notes.length < FEW) return { few: true };
  const counts = new Array(20).fill(0);
  for (const n of notes) counts[Math.min(19, Math.floor(n))]++;
  return { counts, total: notes.length };
}
// Répartition d'une évaluation du bulletin rangé, lue à la demande ; null si l'évaluation n'y est pas.
export async function gradeSpread(id) {
  const evals = (await storedSemesters()).flatMap((s) => ['ressources', 'saes'].flatMap((g) => Object.values(s.releve?.[g] ?? {}).flatMap((m) => m.evaluations ?? [])));
  if (!/^\d+$/.test(id) || !evals.some((e) => String(e.id) === id)) return null;
  return spread(await rt.bulletin.notes(id));
}

// ---- Notes nouvelles ----
// Notes vues sur l'écran Notes (meta grades_seen) : clés « semestre/module/évaluation » des évaluations notées.
async function gradedEntries() {
  const out = [];
  for (const r of await storedSemesters()) {
    for (const group of ['ressources', 'saes']) {
      for (const [code, m] of Object.entries(r.releve?.[group] ?? {})) {
        for (const e of m.evaluations ?? []) if (isGraded(e)) out.push({ key: `${r.id}/${code}/${e.id}`, label: `${displayCode(code)} · ${e.description || 'Évaluation'}` });
      }
    }
  }
  return out;
}
const gradedKeys = async () => (await gradedEntries()).map((g) => g.key);
// null : aucune lecture encore faite.
async function seenKeys() {
  const raw = await getMeta('grades_seen');
  if (raw == null) return null;
  try { return new Set(JSON.parse(raw)); } catch { return new Set(); }
}
export const markSeen = async () => setMeta('grades_seen', JSON.stringify(await gradedKeys()));
export async function newCount() {
  const seen = await seenKeys();
  return seen ? (await gradedKeys()).filter((k) => !seen.has(k)).length : 0;
}
// Alertes « Nouvelle note » (web ; sur Android, Grades.kt) : une par évaluation notée jamais vue à l'écran, sans la note. Au-delà
// de trois, une seule pour toutes. La toute première lecture du bulletin n'en donne aucune (elle marque tout comme vu), ni le
// premier passage après une mise à jour (meta notif_baseline_scodoc). `claim` réserve une clé dans notif_log.
export async function* bulletinNotices(claim, wanted) {
  const seen = await seenKeys();
  if (!seen) return;
  const armed = await getMeta('notif_baseline_scodoc');
  const fresh = [];
  for (const g of await gradedEntries()) if (await claim(`note:${g.key}`) && armed && !seen.has(g.key)) fresh.push(g);
  if (!armed) await setMeta('notif_baseline_scodoc', '1');
  if (!wanted || !fresh.length) return;
  const notice = (key, title, body) => ({ key, title, body, route: '#/grades' });
  if (fresh.length <= 3) for (const g of fresh) yield notice(`note:${g.key}`, 'Nouvelle note', g.label);
  else yield notice('note:lot', `${fresh.length} nouvelles notes`, fresh.slice(0, 3).map((g) => g.label).join(' · '));
}

// Alertes « Nouvelle absence à justifier » : une par absence non justifiée, une seule fois, avec sa date et son heure (aucun délai :
// il dépend de l'IUT). Au-delà de trois d'un coup, une seule pour toutes.
export async function* absenceNotices(claim, wanted) {
  const fresh = [];
  for (const s of await storedSemesters()) for (const a of s.absences?.list ?? []) if (toJustify(a) && await claim(absenceKey(a))) fresh.push(a);
  if (!wanted || !fresh.length) return;
  fresh.reverse();
  const notice = (key, title, body) => ({ key, title, body, route: '#/grades' });
  if (fresh.length <= 3) for (const a of fresh) yield notice(absenceKey(a), 'Nouvelle absence à justifier', absenceWhen(a));
  else yield notice('abs:lot', `${fresh.length} absences à justifier`, fresh.slice(0, 3).map(absenceWhen).join(' · '));
}

// Évaluation notée pas encore vue, et mention en toutes lettres (« ABS » devient « Absent »).
const MARKS = { ABS: 'Absent', EXC: 'Excusé', ATT: 'En attente', DEM: 'Démission', DEF: 'Défaillant', NA: 'Non acquis' };
async function evaluationExtra(semester) {
  const seen = await seenKeys();
  return (code, e) => {
    const raw = typeof e.note === 'object' ? e.note?.value : e.note;
    return { fresh: !!seen && isGraded(e) && !seen.has(`${semester}/${code}/${e.id}`), ...(MARKS[String(raw).toUpperCase()] ? { mark: MARKS[String(raw).toUpperCase()] } : {}) };
  };
}

// Oublie le bulletin rangé (identifiants effacés).
export async function clearScodoc() {
  await rt.db.exec('DELETE FROM scodoc');
  await setMeta('scodoc_synced', '');
  await setMeta('scodoc_error', '');
  await rt.db.run("DELETE FROM meta WHERE key IN ('grades_seen', 'absences_read', 'absences_config')");
}
