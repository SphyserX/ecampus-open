// Emploi du temps : flux iCal public (Celcat ou autre), recopié dans SQLite à chaque synchro.
import { rt } from './runtime.mjs';
import { getMeta, setMeta } from './db.mjs';

const MAX_BYTES = 5 * 1024 * 1024;

// Node peut fournir un fetch avec une autorité de certification en plus (serveur qui n'envoie pas son certificat intermédiaire).
export async function download(url) {
  let res;
  try { res = await (rt.fetchExtra ?? fetch)(url, { signal: AbortSignal.timeout(20000) }); } catch (e) { throw new Error(`iCal : ${e.code || e.cause?.code || e.name}`); }
  rt.calls++;
  if (!res.ok) { res.body?.cancel(); throw new Error(`iCal HTTP ${res.status}`); }
  const text = await res.text();
  if (text.length > MAX_BYTES) throw new Error('iCal trop gros');
  return text;
}

const unescape = (t) => t.replace(/\\n/gi, '\n').replace(/\\([;,\\])/g, '$1');

// Heure locale de Paris vers instant UTC (pour les dates sans « Z »).
function parisToEpoch(y, mo, d, h, mi, s) {
  const guess = Date.UTC(y, mo - 1, d, h, mi, s);
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: 'Europe/Paris', hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' }).formatToParts(new Date(guess));
  const g = Object.fromEntries(parts.map((p) => [p.type, Number(p.value)]));
  const asParis = Date.UTC(g.year, g.month - 1, g.day, g.hour, g.minute, g.second);
  return Math.floor((guess - (asParis - guess)) / 1000);
}
function parseDate(v) {
  const m = v.match(/^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})(Z)?)?$/);
  if (!m) return null;
  const [, y, mo, d, h = '0', mi = '0', s = '0', z] = m;
  return z ? Math.floor(Date.UTC(+y, +mo - 1, +d, +h, +mi, +s) / 1000) : parisToEpoch(+y, +mo, +d, +h, +mi, +s);
}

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
    const summary = unescape(e.SUMMARY ?? '');
    const [head, ...rest] = summary.split(/;\s*/);
    const code = head.match(/^([A-Z][A-Za-z]*\s?\d+(?:\.\d+)?)\s+-\s+/)?.[1] ?? null;
    // « NOM Prénom; GROUPE » ou, sans enseignant, « GROUPE » seul.
    const first = unescape(e.DESCRIPTION ?? '').split('\n')[0].split(/;\s*/);
    const [who, grp = ''] = first.length > 1 ? first : ['', first[0] ?? ''];
    return {
      uid: e.UID, start: parseDate(e.DTSTART), end: parseDate(e.DTEND), code,
      title: code ? head.replace(/^[^-]+-\s+/, '') : head, type: rest.join(' ').replace(/\s*\(.*\)$/, '') || null,
      location: unescape(e.LOCATION ?? '') || null, teacher: who || null, grp: grp || null,
    };
  }).filter((e) => e.start && e.end);
}

// Le lien saisi dans l'appli l'emporte sur la variable ICAL_URL.
export const icalUrl = () => getMeta('ical_url') || rt.env.ICAL_URL || '';

// Les pages d'emploi du temps donnent souvent un lien « webcal:// » ou « webcals:// » (abonnement d'agenda) : c'est du https.
export const normalizeIcalUrl = (raw) => String(raw ?? '').trim().replace(/^["'<]+|["'>]+$/g, '').replace(/^webcals?:\/\//i, 'https://');

// Vérifie qu'une adresse renvoie bien un calendrier ; rend le texte, ou lève une erreur compréhensible.
export async function checkIcal(url) {
  let text;
  try { text = await download(url); } catch (e) {
    throw new Error(`${e.message}. Vérifie le lien en l'ouvrant dans un navigateur : il doit télécharger un fichier calendrier.`);
  }
  if (!/BEGIN:VCALENDAR/.test(text)) throw new Error("Ce lien ne renvoie pas un calendrier iCal (c'est une page web ?). Copie le lien d'abonnement, qui se termine souvent par .ics.");
  return text;
}

export async function syncTimetable() {
  const url = icalUrl();
  if (!url) { setMeta('ical_error', ''); return { skipped: true }; }
  try { return await readTimetable(url); } catch (e) { setMeta('ical_error', e.message); throw e; }
}

async function readTimetable(url) {
  const events = parseIcs(await download(url));
  if (!events.length) throw new Error('iCal vide : emploi du temps conservé');
  const ins = rt.db.prepare('INSERT INTO timetable(uid,start,end,code,title,type,location,teacher,grp) VALUES(?,?,?,?,?,?,?,?,?)');
  rt.db.tx(() => {
    rt.db.exec('DELETE FROM timetable');
    for (const e of events) ins.run(e.uid, e.start, e.end, e.code, e.title, e.type, e.location, e.teacher, e.grp);
  });
  setMeta('ical_synced', Math.floor(Date.now() / 1000));
  setMeta('ical_error', '');
  return { events: events.length };
}

// DS et soutenances : épreuves de l'emploi du temps, affichées avec les devoirs.
export const EXAM_TYPES = ['DS', 'Soutenance'];
// « R1.04 » correspond au cours « …(RT1R04) », « SAE 1.01 » à « …(RT1SA01) » ; le préfixe du département (RT) est réglable.
export function courseCodeOf(code, prefix = rt.env.COURSE_PREFIX || 'RT') {
  const m = String(code ?? '').match(/^(R|SAE)\s?(\d+)\.(\d+)$/i);
  if (!m) return null;
  return `${prefix}${m[2]}${m[1].toUpperCase() === 'SAE' ? 'SA' : 'R'}${m[3].padStart(2, '0')}`;
}
export function upcomingExams(now = Math.floor(Date.now() / 1000)) {
  const courses = rt.db.prepare('SELECT id, fullname FROM courses').all();
  return rt.db.prepare(`SELECT * FROM timetable WHERE type IN (${EXAM_TYPES.map(() => '?').join(',')}) AND end > ? ORDER BY start`).all(...EXAM_TYPES, now).map((e) => {
    const cc = courseCodeOf(e.code);
    const course = cc ? courses.find((c) => c.fullname.includes(`(${cc})`)) : null;
    return { uid: e.uid, kind: e.type, start: e.start, end: e.end, code: e.code, title: e.title, location: e.location, courseId: course?.id ?? null, courseFull: course?.fullname ?? null };
  });
}
