// Emploi du temps : flux iCal public (Celcat ou autre), recopié dans SQLite à chaque synchro.
import { rt } from './runtime.mjs';
import { getMeta, setMeta } from './db.mjs';

const MAX_BYTES = 5 * 1024 * 1024;

// Adresse IP privée, locale ou réservée (IPv4 et IPv6).
export function privateAddress(ip) {
  const v4 = String(ip).match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (v4) {
    const [a, b, c] = [Number(v4[1]), Number(v4[2]), Number(v4[3])];
    return a === 0 || a === 10 || a === 127 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168)
      || (a === 100 && b >= 64 && b <= 127) || (a === 198 && (b === 18 || b === 19)) // 198.18.0.0/15 : bancs d'essai
      || (a === 192 && b === 0 && (c === 0 || c === 2)) || (a === 198 && b === 51 && c === 100) || (a === 203 && b === 0 && c === 113) // réservées et documentation
      || a >= 224;
  }
  const host = String(ip).toLowerCase();
  if (!host.includes(':')) return false;
  return host === '::' || host === '::1' || /^f[cd]/.test(host) || /^fe[89ab]/.test(host) || /^::ffff:/.test(host)
    || /^64:ff9b:/.test(host) // NAT64
    || /^2002:/.test(host) // 6to4
    || /^2001:(0{1,4})?:/.test(host); // Teredo (2001::/32)
}

// Adresse du réseau local, d'un hôte interne ou d'une machine locale : refusée, pour que le lien iCal ne serve pas à sonder le réseau de
// l'hébergeur. Ici le contrôle porte sur le nom écrit dans l'adresse (point final retiré) ; download() contrôle aussi les adresses vers
// lesquelles le nom se résout quand l'environnement sait le faire (Node, Docker). Sur Cloudflare Workers le réseau de l'hébergeur n'est de
// toute façon pas joignable. ALLOW_LOCAL_HTTP est réservé aux tests : il autorise 127.0.0.1 et localhost, rien d'autre.
export function internalHostError(u) {
  const host = u.hostname.replace(/^\[|\]$/g, '').toLowerCase().replace(/(?<!\.)\.+$/, '');
  if (rt.env.ALLOW_LOCAL_HTTP === '1' && (host === '127.0.0.1' || host === 'localhost')) return null;
  const bad = 'Adresse refusée : elle pointe vers le réseau local ou un hôte interne.';
  if (host === 'localhost' || (!host.includes('.') && !host.includes(':')) || /\.(local|localhost|localdomain|internal|lan|home|corp|intranet)$/.test(host)) return bad;
  return privateAddress(host) ? bad : null;
}

// Contrôle des adresses vers lesquelles un nom se résout (une seule adresse privée suffit à refuser). Il reste théoriquement possible
// qu'un nom change de réponse entre ce contrôle et la connexion (DNS rebinding) : la protection est celle d'un garde-fou, pas d'un pare-feu.
async function resolvedAddressError(u) {
  const host = u.hostname.replace(/^\[|\]$/g, '').toLowerCase().replace(/(?<!\.)\.+$/, '');
  if (!rt.resolveHost || /^[\d.]+$/.test(host) || host.includes(':')) return null;
  if (rt.env.ALLOW_LOCAL_HTTP === '1' && host === 'localhost') return null;
  let addresses = [];
  try { addresses = await rt.resolveHost(host); } catch { return null; } // introuvable : la connexion échouera d'elle-même
  return addresses.some(privateAddress) ? 'Adresse refusée : elle pointe vers le réseau local ou un hôte interne.' : null;
}

// Télécharge le calendrier. Les redirections sont suivies à la main (4 au plus), chaque étape étant contrôlée comme l'adresse de départ :
// une adresse publique ne peut pas rediriger vers le réseau local. Node peut fournir un fetch avec une autorité de certification en plus
// (serveur qui n'envoie pas son certificat intermédiaire).
export async function download(url) {
  let target = new URL(url);
  for (let hop = 0; ; hop++) {
    const refused = internalHostError(target) ?? await resolvedAddressError(target);
    if (refused) throw new Error(refused);
    let res;
    try { res = await (rt.fetchExtra ?? fetch)(target.href, { redirect: 'manual', signal: AbortSignal.timeout(20000) }); } catch (e) { throw new Error(`iCal : ${e.code || e.cause?.code || e.name}`); }
    rt.calls++;
    const loc = res.headers.get('location');
    if (res.status >= 300 && res.status < 400 && loc) {
      res.body?.cancel();
      if (hop >= 4) throw new Error('iCal : trop de redirections');
      target = new URL(loc, target);
      if (target.protocol !== 'https:' && !(rt.env.ALLOW_LOCAL_HTTP === '1' && target.protocol === 'http:')) throw new Error('Adresse refusée : la redirection ne mène pas vers une adresse https.');
      continue;
    }
    if (!res.ok) { res.body?.cancel(); throw new Error(`iCal HTTP ${res.status}`); }
    const text = await res.text();
    if (text.length > MAX_BYTES) throw new Error('iCal trop gros');
    return text;
  }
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

// « DS (salle 2) » devient « DS » : la parenthèse finale de la dernière ligne est retirée, sans expression à retour arrière.
function kind(t) {
  if (!t.endsWith(')')) return t;
  const i = t.indexOf('(', Math.max(t.lastIndexOf('\n'), t.lastIndexOf('\u2028'), t.lastIndexOf('\u2029')) + 1);
  return i < 0 ? t : t.slice(0, i).trimEnd();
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
      title: code ? head.replace(/^[^-]+-\s+/, '') : head, type: kind(rest.join(' ')) || null,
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
    throw new Error(`${e.message.replace(/[.\s]+$/, '')}. Vérifie le lien en l'ouvrant dans un navigateur : il doit télécharger un fichier calendrier.`);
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
  const ins = rt.sql.prepare('INSERT INTO timetable(uid,start,end,code,title,type,location,teacher,grp) VALUES(?,?,?,?,?,?,?,?,?)');
  rt.sql.tx(() => {
    rt.sql.exec('DELETE FROM timetable');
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
  const courses = rt.sql.prepare('SELECT id, fullname FROM courses').all();
  return rt.sql.prepare(`SELECT * FROM timetable WHERE type IN (${EXAM_TYPES.map(() => '?').join(',')}) AND end > ? ORDER BY start`).all(...EXAM_TYPES, now).map((e) => {
    const cc = courseCodeOf(e.code);
    const course = cc ? courses.find((c) => c.fullname.includes(`(${cc})`)) : null;
    return { uid: e.uid, kind: e.type, start: e.start, end: e.end, code: e.code, title: e.title, location: e.location, courseId: course?.id ?? null, courseFull: course?.fullname ?? null };
  });
}
