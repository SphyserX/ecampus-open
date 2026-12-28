// Bulletin de notes ScoDoc. La connexion au CAS et la lecture du bulletin sont faites par le code natif (rt.net.scodoc) avec
// les identifiants gardés à la connexion : le mot de passe ne passe jamais ici. Le natif ne rend que les notes (l'état civil
// du relevé est retiré avant) ; elles sont rangées dans la table scodoc, que SyncWorker remplit aussi appli fermée.
import { rt } from './runtime.mjs';
import { getMeta, setMeta } from './db.mjs';
import { courseLabels } from './names.mjs';

const nowSec = () => Math.floor(Date.now() / 1000);

// Messages des codes d'échec du natif (Scodoc.java). Aucun ne contient d'adresse.
const MESSAGES = {
  nocreds: 'Identifiants non gardés : reconnecte-toi en cochant « Garder mes identifiants ».',
  blocked: 'Mot de passe refusé : reconnecte-toi pour le mettre à jour.',
  refused: 'Mot de passe refusé : reconnecte-toi pour le mettre à jour.',
  host: 'Le site des bulletins renvoie vers une page de connexion inconnue de l’appli : mot de passe non envoyé. Une mise à jour de l’appli est nécessaire.',
  cas: 'Connexion au site des bulletins refusée, réessaie plus tard.',
  loop: 'Le site des bulletins ne garde pas la connexion (il redemande sans fin de se connecter).',
  format: 'Réponse inattendue du site des bulletins.',
  scodoc: 'Le site des bulletins signale une erreur.',
  network: 'Site des bulletins injoignable depuis ce téléphone.',
  dns: 'Adresse du site des bulletins introuvable depuis ce téléphone (DNS).',
  timeout: 'Site des bulletins trop lent, réessaie plus tard.',
  tls: 'Certificat du site des bulletins refusé.',
};
export const scodocMessage = (code) => MESSAGES[code] ?? MESSAGES.format;
const detailOf = (e) => (/^[A-Z][A-Za-z]{2,60}$/.test(e?.detail ?? '') ? e.detail : '');
// meta scodoc_error : « code » ou « code:NomDeLException ».
const messageOf = (stored) => { const [code, detail] = String(stored).split(':'); return `${scodocMessage(code)}${detail ? ` (${detail})` : ''}`; };

// État des identifiants gardés (natif) : { stored, blocked, user }.
export async function credentialsState() {
  try { return await rt.net.credentials(); } catch { return { stored: false, blocked: false, user: null }; }
}

// Lit le bulletin et le range. Sans identifiants gardés : rien à faire. Une panne n'efface jamais le bulletin déjà rangé.
export async function syncScodoc(now = nowSec()) {
  const creds = await credentialsState();
  if (!creds.stored) return { skipped: true };
  let list;
  try {
    list = (await rt.net.scodoc()).semestres ?? [];
  } catch (e) {
    const code = e.code || 'network';
    const stored = detailOf(e) ? `${code}:${detailOf(e)}` : code;
    await setMeta('scodoc_error', stored);
    throw Object.assign(new Error(messageOf(stored)), { code });
  }
  const first = (await getMeta('grades_seen')) == null;
  await rt.db.tx(async (t) => {
    for (const s of list) {
      if (!/^\d+$/.test(String(s.id))) continue;
      await t.run(`INSERT INTO scodoc(semestre, json, synced_at) VALUES(?,?,?)
        ON CONFLICT(semestre) DO UPDATE SET json=excluded.json, synced_at=excluded.synced_at`,
      String(s.id), JSON.stringify({ semestre: s.semestre ?? {}, releve: s.releve ?? null }), now);
    }
    await t.run("INSERT INTO meta(key,value) VALUES('scodoc_synced',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value", String(now));
    await t.run("INSERT INTO meta(key,value) VALUES('scodoc_error','') ON CONFLICT(key) DO UPDATE SET value=excluded.value");
  });
  // Toute première lecture : rien n'est « nouveau » (seules les notes publiées ensuite le seront).
  if (first) await markSeen();
  return { semestres: list.length };
}

export async function scodocStatus() {
  const creds = await credentialsState();
  const error = (await getMeta('scodoc_error')) || null;
  return {
    configured: !!creds.stored, blocked: !!creds.blocked, user: creds.user ?? null,
    synced: Number(await getMeta('scodoc_synced')) || null,
    error: creds.blocked ? MESSAGES.blocked : error ? messageOf(error) : null,
  };
}

// Notes vues sur l'écran Notes : clés « semestre/module/évaluation » des évaluations notées.
const rows = async () => (await rt.db.all('SELECT semestre, json, synced_at FROM scodoc')).map(parseRow).filter(Boolean);
function gradedKeys(list) {
  const keys = [];
  for (const r of list) {
    for (const group of ['ressources', 'saes']) {
      for (const [code, m] of Object.entries(r.releve?.[group] ?? {})) {
        for (const e of m.evaluations ?? []) if (num(e.note) != null || markOf(e)) keys.push(`${r.id}/${code}/${e.id}`);
      }
    }
  }
  return keys;
}
async function seenKeys() {
  try { return new Set(JSON.parse((await getMeta('grades_seen')) ?? '[]')); } catch { return new Set(); }
}
export async function markSeen() {
  await setMeta('grades_seen', JSON.stringify(gradedKeys(await rows())));
}
export async function newCount() {
  if ((await getMeta('grades_seen')) == null) return 0;
  const seen = await seenKeys();
  return gradedKeys(await rows()).filter((k) => !seen.has(k)).length;
}

export async function notesAvailable() {
  if (!(await credentialsState()).stored) return false;
  if ((await rt.db.get('SELECT COUNT(*) n FROM scodoc')).n > 0) return true;
  return !(await getMeta('scodoc_error'));
}

// Oublie le bulletin rangé (identifiants effacés).
export async function clearScodoc() {
  await rt.db.exec('DELETE FROM scodoc');
  await setMeta('scodoc_synced', '');
  await setMeta('scodoc_error', '');
  await rt.db.run("DELETE FROM meta WHERE key = 'grades_seen'");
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
const MARKS = { ABS: 'Absent', EXC: 'Excusé', ATT: 'En attente', DEM: 'Démission', DEF: 'Défaillant', NA: 'Non acquis' };
const stats = (o) => (o && typeof o === 'object' ? { min: num(o.min), max: num(o.max), moy: num(o.moy) } : null);

// « RT1R04 » devient « R1.04 » et « RT1SA01 » « SAÉ 1.01 », comme dans l'emploi du temps.
export const displayCode = (c) => String(c).replace(/^RT(\d)R(\d+)$/, 'R$1.$2').replace(/^RT(\d)SA(\d+)$/, 'SAÉ $1.$2');

// `fresh(code, id)` : vrai pour une évaluation notée pas encore vue sur l'écran Notes.
export function normalizeReleve(r, fresh = () => false) {
  if (!r || typeof r !== 'object') return null;
  const modules = (kind, src) => Object.entries(src ?? {}).map(([code, m]) => {
    const evaluations = (m.evaluations ?? []).map((e) => {
      const mark = markOf(e);
      return {
        id: e.id, description: e.description || 'Évaluation', date: e.date ?? e.date_debut ?? null,
        coef: num(e.coef), note: num(e.note), moy: num(e.note?.moy),
        // « ABS » devient « Absent », « EXC » « Excusé » ; une autre mention reste telle quelle.
        mark: mark ? (MARKS[mark.toUpperCase()] ?? mark) : null,
        fresh: (num(e.note) != null || !!mark) && fresh(code, e.id),
      };
    });
    // Le bulletin BUT ne donne pas de moyenne par ressource : moyenne des notes pondérée par les coefficients.
    const noted = evaluations.filter((e) => e.note != null && e.coef);
    const w = noted.reduce((t, e) => t + e.coef, 0);
    const own = num(m.moyenne);
    return {
      code: displayCode(code), raw: code, kind, titre: m.titre ?? code, evaluations, fresh: evaluations.some((e) => e.fresh),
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

// Semestres rangés, le plus récent d'abord : [{ id, titre }].
export async function semesters() {
  const rows = (await rt.db.all('SELECT semestre, json, synced_at FROM scodoc')).map(parseRow).filter(Boolean).sort(newestFirst);
  return rows.map((r) => ({ id: r.id, titre: r.semestre?.titre_num ?? r.semestre?.titre ?? `Semestre ${r.releve?.semestre?.numero ?? r.id}` }));
}

// Bulletin d'un semestre (le plus récent par défaut).
export async function bulletin(id = null) {
  const list = (await rows()).sort(newestFirst);
  if (!list.length) return null;
  const pick = (id && list.find((r) => r.id === String(id))) || list[0];
  const tracked = (await getMeta('grades_seen')) != null;
  const seen = await seenKeys();
  const b = normalizeReleve(pick.releve, (code, eid) => tracked && !seen.has(`${pick.id}/${code}/${eid}`));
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
