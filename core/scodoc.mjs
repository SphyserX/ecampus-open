// Bulletin de notes ScoDoc : rangement, mise en forme et notes nouvelles. La connexion au CAS et la lecture du bulletin sont
// faites par la plateforme (rt.bulletin : serveur sur le web, code natif sur Android), qui retire l'état civil du relevé.
import { rt } from './runtime.mjs';
import { getMeta, setMeta, SET_META } from './db.mjs';
import { courseLabels } from './names.mjs';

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
      String(s.id), JSON.stringify({ semestre: s.semestre ?? {}, releve: s.releve ?? null }), now);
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
  const modules = (kind, src) => Object.entries(src ?? {}).map(([code, m]) => {
    const evaluations = (m.evaluations ?? []).map((e) => {
      const row = {
        id: e.id, description: e.description || 'Évaluation', date: e.date ?? e.date_debut ?? null,
        coef: num(e.coef), note: num(e.note), moy: num(e.note?.moy),
        mark: markOf(e), // « ABS », « EXC »… tels quels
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
  return { id: pick.id, titre: pick.semestre?.titre_num ?? pick.semestre?.titre ?? null, synced: pick.synced, ...b };
}

// ---- Notes nouvelles ----
// Notes vues sur l'écran Notes (meta grades_seen) : clés « semestre/module/évaluation » des évaluations notées.
async function gradedKeys() {
  const keys = [];
  for (const r of await storedSemesters()) {
    for (const group of ['ressources', 'saes']) {
      for (const [code, m] of Object.entries(r.releve?.[group] ?? {})) {
        for (const e of m.evaluations ?? []) if (isGraded(e)) keys.push(`${r.id}/${code}/${e.id}`);
      }
    }
  }
  return keys;
}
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
  await rt.db.run("DELETE FROM meta WHERE key = 'grades_seen'");
}
