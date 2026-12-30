// Changements d'emploi du temps : l'ancien calendrier comparé au nouveau avant qu'il ne le remplace (core/ical.mjs), les
// changements gardés en base (meta « ical_changes ») jusqu'à la notification suivante (core/reminders.mjs).
import { SET_META } from './db.mjs';
import { md5 } from './md5.mjs';

const DAY = 86400;
const SOON = 7 * DAY; // les séances de cours plus lointaines ne sont pas signalées, les épreuves si
const MOVE_SPAN = 14 * DAY; // au-delà, une séance disparue et une apparue de la même matière ne sont pas un déplacement
const KEEP_BASELINE = 2 * DAY; // un calendrier resté court plus longtemps devient la référence
const KEEP_PENDING = DAY;

const norm = (s) => String(s ?? '').replace(/\s+/g, ' ').trim().toLowerCase();
const rooms = (s) => norm(s).split(/\s*,\s*/).filter(Boolean).sort().join(', ');
const groupsOf = (e) => norm(e.grp).split(/\s*,\s*/).filter(Boolean);

// Une séance et ce qui la désigne : les UID de certains calendriers changent à chaque export. Les doublons exacts sont fusionnés.
function index(events) {
  const seen = new Map();
  for (const e of events) {
    const k = { e, subject: `${norm(e.code)}|${norm(e.title)}|${norm(e.type)}`, room: rooms(e.location), slot: `${e.start}-${e.end}` };
    seen.set(`${k.subject}|${k.slot}|${k.room}`, k);
  }
  return [...seen.values()];
}

// Paires (ancienne, nouvelle) d'une même séance, de la correspondance la plus sûre à la moins sûre.
function match(before, after) {
  const left = new Set(before), pool = new Set(after), pairs = [];
  const take = (o, n) => { pairs.push([o.e, n.e, o.room !== n.room]); left.delete(o); pool.delete(n); };
  const by = (key) => {
    const found = new Map();
    for (const n of pool) { const k = key(n); if (k != null) (found.get(k) ?? found.set(k, []).get(k)).push(n); }
    for (const o of left) { const n = found.get(key(o))?.shift(); if (n) take(o, n); }
  };
  by((x) => `${x.subject}|${x.slot}|${x.room}`);
  by((x) => `${x.subject}|${x.slot}`);
  // Titre retouché au même horaire : le code et le type suffisent.
  by((x) => (x.e.code ? `${norm(x.e.code)}|${norm(x.e.type)}|${x.slot}` : null));
  by((x) => (x.e.uid ? `${x.e.uid}|${x.subject}` : null));
  const near = [];
  const subjects = new Map();
  for (const n of pool) (subjects.get(n.subject) ?? subjects.set(n.subject, []).get(n.subject)).push(n);
  for (const o of left) for (const n of subjects.get(o.subject) ?? []) {
    const gap = Math.abs(n.e.start - o.e.start);
    if (gap <= MOVE_SPAN) near.push({ gap, o, n });
  }
  for (const { o, n } of near.sort((a, b) => a.gap - b.gap)) if (left.has(o) && pool.has(n)) take(o, n);
  return { pairs, gone: [...left].map((x) => x.e), added: [...pool].map((x) => x.e) };
}

// Rend { short } si le nouveau calendrier ressemble à une panne, sinon { changes }. `before` : la référence, `after` : le
// calendrier lu, `isExam` : séance qui est une épreuve.
export function compareTimetables(before, after, now, isExam) {
  const old = before.filter((e) => e.start > now);
  const upcoming = after.filter((e) => e.start > now).length;
  if (old.length - upcoming >= 5 && upcoming < old.length * 0.7) return { short: true, changes: [] };
  const { pairs, gone, added } = match(index(old), index(after));
  // Presque rien de commun : un autre calendrier (groupe, semestre), pas une pluie d'annulations.
  if (old.length >= 6 && pairs.length < old.length / 2) return { changes: [] };

  // Changement de groupe sur le même lien : des groupes disparaissent, d'autres apparaissent.
  const oldGroups = new Set(old.flatMap(groupsOf)), newGroups = new Set(after.flatMap(groupsOf));
  const left = new Set([...oldGroups].filter((g) => !newGroups.has(g)));
  const joined = new Set([...newGroups].filter((g) => !oldGroups.has(g)));
  const swapped = left.size > 0 && joined.size > 0;
  const only = (e, set) => swapped && groupsOf(e).length > 0 && groupsOf(e).every((g) => set.has(g));

  const soon = (e) => e.start < now + SOON;
  // Le fichier peut être une fenêtre qui glisse. Une séance n'est annulée que si elle manque entre la première et la dernière du
  // nouveau ; un cours placé après la dernière de l'ancien est la suite qui se publie, pas un ajout (une épreuve, si).
  const [first, last] = after.reduce(([min, max], e) => [Math.min(min, e.start), Math.max(max, e.start)], [Infinity, 0]);
  const known = before.reduce((max, e) => Math.max(max, e.start), 0);
  const changes = [];
  const push = (kind, e, from) => changes.push({ kind, type: e.type, code: e.code, title: e.title, start: e.start, end: e.end, location: e.location, ...(from ? { from: { start: from.start, location: from.location } } : {}) });
  for (const e of gone) if (e.start >= first && e.start <= last && (soon(e) || isExam(e)) && !only(e, left)) push('cancel', e);
  for (const e of added) if (e.start > now && (isExam(e) || (soon(e) && e.start <= known)) && !only(e, joined)) push('add', e);
  for (const [o, n, newRoom] of pairs) {
    if (only(o, left) && only(n, joined)) continue;
    if (o.start !== n.start || o.end !== n.end) {
      if (soon(o) || soon(n) || isExam(n)) push('move', n, o);
    } else if (newRoom && (soon(n) || isExam(n))) push('room', n, o);
  }
  return { changes: changes.sort((a, b) => a.start - b.start) };
}

const parse = (raw, fallback) => { try { return JSON.parse(raw) ?? fallback; } catch { return fallback; } };
const READ = 'SELECT value FROM meta WHERE key = ?';
const signature = ({ at, ...change }) => JSON.stringify(change);

// Partie d'une transaction, à dérouler (yield*) avant le remplacement de la table. `source` : lien du calendrier lu.
export function* recordChanges(t, { source, events, now, isExam }) {
  const table = yield t.all('SELECT * FROM timetable');
  const from = md5(source);
  // Première lecture ou nouveau lien : rien à comparer.
  const first = !table.length || (yield t.get(READ, 'ical_source'))?.value !== from;
  let baseline = first ? null : parse((yield t.get(READ, 'ical_baseline'))?.value, null);
  if (baseline && now - baseline.at > KEEP_BASELINE) baseline = null;
  // Changements jamais annoncés (aucun appareil abonné) : oubliés au bout d'un jour, la liste ne grossit pas.
  const pending = first ? [] : parse((yield t.get(READ, 'ical_changes'))?.value, []).filter((c) => now - c.at < KEEP_PENDING);
  if (!first) {
    const before = baseline?.events ?? table;
    const { short, changes } = compareTimetables(before, events, now, isExam);
    // Calendrier court : la référence reste l'ancien, pour ne pas annoncer comme « ajoutées » les séances qui reviendront.
    baseline = short ? baseline ?? { at: now, events: before.filter((e) => e.start > now) } : null;
    const known = new Set(pending.map(signature));
    pending.push(...changes.map((c) => ({ ...c, at: now })).filter((c) => !known.has(signature(c))));
  }
  yield t.run(SET_META, 'ical_source', from);
  yield t.run(SET_META, 'ical_baseline', baseline ? JSON.stringify(baseline) : '');
  yield t.run(SET_META, 'ical_changes', pending.length ? JSON.stringify(pending) : '');
}

const lower = (s) => s[0].toLowerCase() + s.slice(1);
// « Cours annulé », « DS déplacé », « Soutenance ajoutée »…
function heading(c) {
  if (c.kind === 'room') return 'Salle changée';
  if (c.kind === 'move' && c.from.start === c.start) return 'Horaire modifié';
  const noun = ['DS', 'Examen', 'Soutenance'].includes(c.type) ? c.type : 'Cours';
  const done = { cancel: 'annulé', add: 'ajouté', move: 'déplacé' }[c.kind];
  return `${noun} ${done}${noun === 'Soutenance' ? 'e' : ''}`;
}
function detail(c, when) {
  if (c.kind === 'move') return [c.from.start === c.start ? when(c.start) : `${when(c.from.start)} → ${when(c.start)}`, c.location].filter(Boolean).join(' · ');
  if (c.kind === 'room') return `${when(c.start)} · ${c.from.location || 'sans salle'} → ${c.location || 'sans salle'}`;
  return [when(c.start), c.kind === 'add' ? c.location : c.type].filter(Boolean).join(' · ');
}

// Notifications des changements en attente, retirés de la base au passage (même si les alertes sont coupées) : une par
// changement, une seule au-delà de deux. `name` : nom de la matière d'une séance, `when` : date et heure à afficher.
export async function takeChangeNotices(db, { now, enabled, name, when }) {
  const pending = await db.tx(function* (t) {
    const raw = (yield t.get(READ, 'ical_changes'))?.value;
    if (raw) yield t.run(SET_META, 'ical_changes', '');
    return parse(raw, []);
  });
  const live = enabled ? pending.filter((c) => c.start > now && now - c.at < KEEP_PENDING) : [];
  const key = (c, i) => `edt:${c.at}-${c.start}-${i}`;
  if (live.length <= 2) return live.map((c, i) => ({ key: key(c, i), title: `${heading(c)} : ${name(c)}`, body: detail(c, when), route: '#/calendar' }));
  const lines = live.slice(0, 4).map((c) => `${heading(c)} : ${name(c)}, ${lower(when(c.kind === 'move' ? c.from.start : c.start))}`);
  if (live.length > 4) lines.push(`et ${live.length - 4} autres`);
  return [{ key: key(live[0], 'n'), title: `Emploi du temps : ${live.length} changements`, body: lines.join('\n'), route: '#/calendar' }];
}
