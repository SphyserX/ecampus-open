// Emploi du temps (lien iCal de Celcat, ADE, Hyperplanning…) : téléchargé par la plateforme (rt.net.get, qui n'accepte que https
// et contrôle chaque redirection), découpé ici, rangé dans la table timetable. DS, examens et soutenances remontent avec les devoirs.
import { rt } from './runtime.mjs';
import { getMeta, setMeta } from './db.mjs';
import { sleep } from './moodle.mjs';
import { recordChanges } from './timetable-changes.mjs';

const MAX_BYTES = 5 * 1024 * 1024;
const TIMEOUT_MS = 20000;

export async function download(url) {
  let res;
  try { res = await rt.net.get(url, { timeoutMs: TIMEOUT_MS }); } catch (e) {
    // Refus de la plateforme (adresse interne, trop de redirections…) : son message est montré tel quel.
    if (e.display) throw e;
    const why = { timeout: 'délai dépassé', site: 'adresse refusée (https seulement)', tls: 'certificat du site refusé (incomplet ou invalide)',
      dns: `adresse du serveur introuvable depuis ${rt.options.here} (DNS)` }[e.code];
    const detail = /^[A-Z][A-Za-z]{2,60}$/.test(e.detail ?? '') ? ` (${e.detail})` : '';
    throw Object.assign(new Error(`iCal : ${why ?? `serveur injoignable depuis ${rt.options.here}`}${detail}`), { code: e.code ?? 'network' });
  }
  // 5xx : le serveur d'emploi du temps est en panne, le lien n'est pas en cause.
  if (res.status >= 500) throw Object.assign(new Error(`le site d'emploi du temps est en panne (erreur ${res.status}), réessaie plus tard`), { code: 'down' });
  if (res.status !== 200) throw new Error(`iCal HTTP ${res.status}`);
  if (res.body.length > MAX_BYTES) throw new Error('iCal trop gros');
  return res.body;
}

const unescape = (t) => t.replace(/\\n/gi, '\n').replace(/\\([;,\\])/g, '$1');

// Heure locale de Paris vers instant UTC (pour les dates sans « Z »). Le décalage est lu deux fois : la première à un
// instant approché, la seconde à l'instant trouvé, qui peut tomber de l'autre côté d'un changement d'heure.
const PARIS = new Intl.DateTimeFormat('en-US', { timeZone: 'Europe/Paris', hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' });
function parisOffset(t) {
  const g = Object.fromEntries(PARIS.formatToParts(new Date(t)).map((p) => [p.type, Number(p.value)]));
  return Date.UTC(g.year, g.month - 1, g.day, g.hour, g.minute, g.second) - t;
}
export function parisToEpoch(y, mo, d, h, mi, s) {
  const wall = Date.UTC(y, mo - 1, d, h, mi, s);
  const first = wall - parisOffset(wall);
  return Math.floor((wall - parisOffset(first)) / 1000);
}
function parseDate(v) {
  const m = v.match(/^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})(Z)?)?$/);
  if (!m) return null;
  const [, y, mo, d, h = '0', mi = '0', s = '0', z] = m;
  return z ? Math.floor(Date.UTC(+y, +mo - 1, +d, +h, +mi, +s) / 1000) : parisToEpoch(+y, +mo, +d, +h, +mi, +s);
}

// « DS (salle 2) » devient « DS » : la parenthèse finale de la dernière ligne est retirée, sans expression à retour arrière.
function kind(t) {
  if (!t.endsWith(')')) return t;
  const i = t.indexOf('(', Math.max(t.lastIndexOf('\n'), t.lastIndexOf('\u2028'), t.lastIndexOf('\u2029')) + 1);
  return i < 0 ? t : t.slice(0, i).trimEnd();
}

// Mots d'un texte, sans accents : « Contrôle continu » -> ['Controle', 'continu'].
const words = (t) => String(t ?? '').normalize('NFD').replace(/\p{M}/gu, '').split(/[^\p{L}\p{N}]+/u).filter(Boolean);

// Type d'épreuve d'après l'intitulé, quel que soit le logiciel d'emploi du temps : « Soutenance », « DS » ou « Examen »,
// sinon null. DS, DST, CC et CT ne comptent qu'en majuscules (« ds » ou « ct » au milieu d'un mot ne sont pas des épreuves).
export function examKind(text) {
  const w = words(text);
  const low = w.map((x) => x.toLowerCase());
  if (low.some((x) => x === 'soutenance' || x === 'soutenances')) return 'Soutenance';
  if (w.some((x) => x === 'DS' || x === 'DST') || low.some((x, i) => /^devoirs?$/.test(x) && /^surveilles?$/.test(low[i + 1] ?? ''))) return 'DS';
  if (w.some((x) => /^C[CT]\d*$/.test(x)) || low.some((x) => /^(examens?|partiels?|rattrapages?|interrogations?|interros?)$/.test(x)) || isTest(text)) return 'Examen';
  return null;
}
// « Contrôle » est aussi un mot de titre de cours (« Contrôle de gestion », « Contrôle industriel ») : une épreuve seulement
// s'il est seul entre deux séparateurs, suivi d'un numéro, ou de continu, terminal, final, intermédiaire, écrit.
function isTest(text) {
  return String(text ?? '').split(/\s[-–—|:]\s|[;,()\n]/).some((part) => {
    const w = words(part).map((x) => x.toLowerCase());
    return w.some((x, i) => /^controles?$/.test(x) && ((i === 0 && w.length === 1) || /^(continus?|termina(l|ux)|fina(l|ux)|intermediaires?|ecrits?|n|no|\d+)$/.test(w[i + 1] ?? '')));
  });
}

// Celcat : « R1.04 - Titre; Type » (code de ressource, de SAE, de portfolio… : lettres et numéro à point), enseignant et groupe en tête de la description.
const CELCAT_CODE = /^([A-ZÉ]{1,4}\s?\d+\.\d+)\s+-\s+/i;

export function parseIcs(text) {
  const lines = text.replace(/\r/g, '').replace(/\n[ \t]/g, '').split('\n');
  const events = [];
  let cur = null;
  for (const line of lines) {
    if (line === 'BEGIN:VEVENT') cur = {};
    else if (line === 'END:VEVENT') { if (cur?.UID && cur.DTSTART && cur.DTEND) events.push(cur); cur = null; }
    else if (cur) {
      const i = line.indexOf(':');
      if (i > 0) cur[line.slice(0, i).split(';')[0]] = line.slice(i + 1);
    }
  }
  return events.map((e) => {
    const summary = unescape(e.SUMMARY ?? '').trim();
    const [head, ...rest] = summary.split(/;\s*/);
    const code = head.match(CELCAT_CODE)?.[1] ?? null;
    const base = { uid: e.UID, start: parseDate(e.DTSTART), end: parseDate(e.DTEND), location: unescape(e.LOCATION ?? '').trim() || null };
    if (!code) return { ...base, code: null, title: summary, type: examKind(summary), teacher: null, grp: null };
    // « NOM Prénom; GROUPE » ou, sans enseignant, « GROUPE » seul.
    const first = unescape(e.DESCRIPTION ?? '').split('\n')[0].split(/;\s*/);
    const [who, grp = ''] = first.length > 1 ? first : ['', first[0] ?? ''];
    const type = kind(rest.join(' '));
    return { ...base, code, title: head.replace(CELCAT_CODE, ''), // Type donné par Celcat (CM, TD, DS…) : il fait foi. Le titre ne sert que s'il manque.
      type: type ? examKind(type) ?? type : examKind(head), teacher: who || null, grp: grp || null };
  }).filter((e) => e.start && e.end);
}

// Le lien saisi dans l'appli l'emporte sur la variable ICAL_URL (serveur), qui peut aussi être en webcals://.
export const icalUrl = async () => (await getMeta('ical_url')) || normalizeIcalUrl(rt.env.ICAL_URL);

// Les pages d'emploi du temps donnent souvent un lien « webcal:// » ou « webcals:// » (abonnement d'agenda) : c'est du https.
export const normalizeIcalUrl = (raw) => String(raw ?? '').trim().replace(/^["'<]+|["'>]+$/g, '').replace(/^webcals?:\/\//i, 'https://');

// Vérifie qu'une adresse renvoie bien un calendrier ; rend le texte, ou lève une erreur compréhensible.
export async function checkIcal(url) {
  let text;
  try { text = await download(url); } catch (e) {
    if (e.code === 'down') throw new Error(`${e.message[0].toUpperCase()}${e.message.slice(1)} : ton lien n'est pas en cause.`);
    throw new Error(`${e.message.replace(/[.\s]+$/, '')}. Vérifie le lien en l'ouvrant dans un navigateur : il doit télécharger un fichier calendrier.`);
  }
  if (!/BEGIN:VCALENDAR/.test(text)) throw new Error("Ce lien ne renvoie pas un calendrier iCal (c'est une page web ?). Copie le lien d'abonnement, qui se termine souvent par .ics.");
  return text;
}

// Relit l'emploi du temps. Un calendrier vide ou illisible ne remplace jamais celui qu'on a déjà.
export async function syncTimetable() {
  const url = await icalUrl();
  if (!url) { await setMeta('ical_error', ''); return { skipped: true }; }
  try {
    let text;
    try { text = await download(url); } catch (e) {
      // Coupure passagère (par exemple réseau pas encore prêt à l'ouverture de l'appli) : un second essai.
      if (!['network', 'dns', 'timeout'].includes(e.code)) throw e;
      await sleep(Number(rt.env.ICAL_RETRY_MS ?? 4000));
      text = await download(url);
    }
    const events = parseIcs(text);
    if (!events.length) throw new Error('iCal vide : emploi du temps conservé');
    await rt.db.tx(function* (t) {
      // Comparé à l'ancien avant de le remplacer, dans la même transaction.
      yield* recordChanges(t, { source: url, events, now: Math.floor(Date.now() / 1000), isExam: (e) => EXAM_TYPES.includes(e.type) });
      yield t.exec('DELETE FROM timetable');
      for (const e of events) yield t.run('INSERT INTO timetable(uid,start,end,code,title,type,location,teacher,grp) VALUES(?,?,?,?,?,?,?,?,?)', e.uid, e.start, e.end, e.code, e.title, e.type, e.location, e.teacher, e.grp);
    });
    await setMeta('ical_synced', Math.floor(Date.now() / 1000));
    await setMeta('ical_error', '');
    return { events: events.length };
  } catch (e) { await setMeta('ical_error', e.message); throw e; }
}

// Épreuves de l'emploi du temps, affichées avec les devoirs.
export const EXAM_TYPES = ['DS', 'Examen', 'Soutenance'];

// « R1.04 » correspond au cours « …(RT1R04) », « SAE 1.01 » à « …(RT1SA01) » pour le préfixe de département RT.
export function courseCodeOf(code, prefix) {
  const m = String(code ?? '').match(/^(R|SAE)\s?(\d+)\.(\d+)$/i);
  if (!m) return null;
  return `${prefix}${m[2]}${m[1].toUpperCase() === 'SAE' ? 'SA' : 'R'}${m[3].padStart(2, '0')}`;
}

const plain = (t) => words(t).map((x) => x.toLowerCase()).join(' ');
// « 2026_Analyse 2_(MA1R02) » -> « Analyse 2 ».
const courseTitle = (full) => full.replace(/^\d{4}_/, '').replace(/_?\([^()]*\)$/, '').trim();

// Cours eCampus d'une séance : par le code Celcat (préfixes de département lus dans les noms des cours, et COURSE_PREFIX sur un
// serveur), sinon par le
// nom du cours écrit dans l'intitulé de la séance (le plus long l'emporte, mots entiers, sans accents ni casse).
export function matchCourse(ev, courses) {
  if (ev.code) {
    const prefixes = new Set(courses.map((c) => c.fullname.match(/\(([A-Z]+)\d+(?:R|SA)\d{2}\)$/)?.[1]).filter(Boolean));
    if (rt.env.COURSE_PREFIX) prefixes.add(rt.env.COURSE_PREFIX);
    for (const p of prefixes) {
      const cc = courseCodeOf(ev.code, p);
      const c = cc && courses.find((x) => x.fullname.includes(`(${cc})`));
      if (c) return c;
    }
  }
  const t = ` ${plain(ev.title)} `;
  let best = null;
  for (const c of courses) {
    const n = plain(courseTitle(c.fullname));
    if (n.length >= 4 && t.includes(` ${n} `) && (!best || n.length > best.n.length)) best = { c, n };
  }
  return best?.c ?? null;
}

export async function upcomingExams(now = Math.floor(Date.now() / 1000)) {
  const courses = await rt.db.all('SELECT id, fullname FROM courses');
  return (await rt.db.all(`SELECT * FROM timetable WHERE type IN (${EXAM_TYPES.map(() => '?').join(',')}) AND end > ? ORDER BY start`, ...EXAM_TYPES, now)).map((e) => {
    const course = matchCourse(e, courses);
    return { uid: e.uid, kind: e.type, start: e.start, end: e.end, code: e.code, title: e.title, location: e.location, courseId: course?.id ?? null, courseFull: course?.fullname ?? null };
  });
}
