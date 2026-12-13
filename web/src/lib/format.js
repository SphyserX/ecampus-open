const TZ = 'Europe/Paris';
const dayKey = (d) => new Intl.DateTimeFormat('fr-CA', { timeZone: TZ }).format(d); // AAAA-MM-JJ
const fDay = new Intl.DateTimeFormat('fr-FR', { timeZone: TZ, weekday: 'short', day: 'numeric', month: 'short' });
const fLong = new Intl.DateTimeFormat('fr-FR', { timeZone: TZ, weekday: 'short', day: 'numeric', month: 'long', year: 'numeric' });
const fTime = new Intl.DateTimeFormat('fr-FR', { timeZone: TZ, hour: '2-digit', minute: '2-digit' });

export const time = (ts) => fTime.format(new Date(ts * 1000)).replace(':', 'h');
export const dayTime = (ts) => (ts ? `${fDay.format(new Date(ts * 1000))} · ${time(ts)}` : 'Sans échéance');
export const longDateTime = (ts) => (ts ? `${fLong.format(new Date(ts * 1000))}, ${time(ts)}` : 'Aucune');

// Écart en jours de calendrier (heure de Paris) entre deux instants.
function dayDiff(ts, now) {
  const a = new Date(dayKey(new Date(ts * 1000)) + 'T00:00:00Z');
  const b = new Date(dayKey(new Date(now * 1000)) + 'T00:00:00Z');
  return Math.round((a - b) / 86400000);
}

export function countdown(ts, now) {
  if (!ts) return '';
  const s = ts - now;
  if (s < 0) {
    const m = -s / 60;
    if (m < 60) return `En retard de ${Math.max(1, Math.round(m))} min`;
    if (m < 1440) return `En retard de ${Math.round(m / 60)} h`;
    const d = Math.round(m / 1440);
    return `En retard de ${d} j`;
  }
  if (s < 3600) return `Dans ${Math.max(1, Math.round(s / 60))} min`;
  const d = dayDiff(ts, now);
  if (d === 0) return `Aujourd'hui ${time(ts)}`;
  if (d === 1) return `Demain ${time(ts)}`;
  return `Dans ${d} jours`;
}

export const remaining = (ts, now) => {
  if (!ts) return 'Aucune échéance';
  const s = ts - now;
  const abs = Math.abs(s);
  const txt = abs < 3600 ? `${Math.round(abs / 60)} min` : abs < 86400 ? `${Math.round(abs / 3600)} h` : `${Math.round(abs / 86400)} j`;
  return s < 0 ? `En retard de ${txt}` : txt;
};

// Groupes de la vue « à rendre ».
export function groupOf(a, now) {
  if (a.state === 'rendu') return 'done';
  if (a.state === 'retard') return 'late';
  if (!a.duedate) return 'later';
  const d = dayDiff(a.duedate, now);
  if (d <= 0) return 'today';
  if (d <= 7) return 'week';
  return 'later';
}
export const GROUPS = [
  ['late', 'En retard'],
  ['today', "Aujourd'hui"],
  ['week', 'Cette semaine'],
  ['later', 'Plus tard'],
  ['done', 'Rendus'],
];

export const STATE_LABEL = { non_rendu: 'Non rendu', brouillon: 'Brouillon', rendu: 'Rendu', retard: 'En retard' };

export const bytes = (n) => (n < 1024 ? `${n} o` : n < 1048576 ? `${Math.round(n / 1024)} Ko` : `${(n / 1048576).toFixed(1).replace('.0', '').replace('.', ',')} Mo`);

// « 2026_Réseaux locaux_(RT1R03) » -> « Réseaux locaux »
export const shortCourse = (full) => full.replace(/^\d{4}_/, '').replace(/_\(.*\)$/, '').trim();
export const courseCode = (full) => full.match(/\(([^)]+)\)$/)?.[1] ?? '';

const HUES = ['--c1', '--c2', '--c3', '--c4', '--c5', '--c6'];
export const courseColor = (id) => `var(${HUES[Math.abs(id) % HUES.length]})`;

// Libellé d'un jour : « Aujourd'hui », « Demain », « Hier » ou « lun. 21 déc. ».
export function dayLabel(ts, now) {
  const d = dayDiff(ts, now);
  if (d === 0) return "Aujourd'hui";
  if (d === 1) return 'Demain';
  if (d === -1) return 'Hier';
  return fDay.format(new Date(ts * 1000));
}
export const dayKeyOf = (ts) => dayKey(new Date(ts * 1000));
export const agoLabel = (ts, now) => {
  const s = now - ts;
  if (s < 3600) return `il y a ${Math.max(1, Math.round(s / 60))} min`;
  if (s < 86400) return `il y a ${Math.round(s / 3600)} h`;
  if (s < 30 * 86400) return `il y a ${Math.round(s / 86400)} j`;
  return fDay.format(new Date(ts * 1000));
};
export const monthLabel = (y, m) => new Intl.DateTimeFormat('fr-FR', { timeZone: 'UTC', month: 'long', year: 'numeric' }).format(new Date(Date.UTC(y, m, 1)));

// Délai court pour la ligne d'un devoir : « Demain », « Dans 9 j », « Retard 3 j ».
export function shortCountdown(ts, now) {
  if (!ts) return 'Sans date';
  const s = ts - now;
  if (s < 0) {
    const m = -s / 60;
    return m < 60 ? `Retard ${Math.max(1, Math.round(m))} min` : m < 1440 ? `Retard ${Math.round(m / 60)} h` : `Retard ${Math.round(m / 1440)} j`;
  }
  if (s < 3600) return `Dans ${Math.max(1, Math.round(s / 60))} min`;
  if (s < 6 * 3600) return `Dans ${Math.round(s / 3600)} h`;
  const d = dayDiff(ts, now);
  return d === 0 ? "Aujourd'hui" : d === 1 ? 'Demain' : `Dans ${d} j`;
}
// Urgence d'un devoir non rendu : « late » (dépassé), « soon » (moins de 48 h), sinon vide.
export const urgency = (ts, now) => (!ts ? '' : ts < now ? 'late' : ts - now < 48 * 3600 ? 'soon' : '');
const fShort = new Intl.DateTimeFormat('fr-FR', { timeZone: TZ, day: 'numeric', month: 'short' });
export const shortDate = (ts) => (ts ? `${fShort.format(new Date(ts * 1000))}, ${time(ts)}` : '');

// Type d'un document d'après son extension : clé de couleur et libellé court de la pastille.
const TYPES = [
  ['doc', 'W', ['doc', 'docx', 'dotx', 'odt', 'rtf', 'pages']],
  ['ppt', 'P', ['ppt', 'pptx', 'potx', 'odp', 'key']],
  ['xls', 'X', ['xls', 'xlsx', 'ods', 'csv', 'numbers']],
  ['pdf', 'PDF', ['pdf']],
  ['zip', null, ['zip', 'tgz', 'tar', 'gz', '7z', 'rar', 'bz2', 'xz']],
  ['img', 'IMG', ['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'bmp', 'heic', 'avif']],
  ['txt', 'TXT', ['txt', 'md', 'log']],
  ['code', '{ }', ['py', 'js', 'ts', 'c', 'h', 'cpp', 'java', 'sh', 'html', 'css', 'json', 'xml', 'sql', 'php', 'yml', 'yaml', 'pkt', 'cfg', 'conf']],
  ['media', 'MP3', ['mp3', 'wav', 'ogg', 'mp4', 'mov', 'mkv', 'avi', 'webm', 'm4a']],
];
export function fileType(name) {
  const ext = (name.match(/\.([a-z0-9]+)$/i)?.[1] ?? '').toLowerCase();
  for (const [key, label, list] of TYPES) if (list.includes(ext)) return { key, label: label ?? ext.toUpperCase().slice(0, 3), ext };
  return { key: null, label: null, ext };
}
