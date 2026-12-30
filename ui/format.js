const TZ = 'Europe/Paris';
const dayKey = (d) => new Intl.DateTimeFormat('fr-CA', { timeZone: TZ }).format(d); // AAAA-MM-JJ
const fDay = new Intl.DateTimeFormat('fr-FR', { timeZone: TZ, weekday: 'short', day: 'numeric', month: 'short' });
const fLong = new Intl.DateTimeFormat('fr-FR', { timeZone: TZ, weekday: 'short', day: 'numeric', month: 'long', year: 'numeric' });
const fTime = new Intl.DateTimeFormat('fr-FR', { timeZone: TZ, hour: '2-digit', minute: '2-digit' });

export const time = (ts) => fTime.format(new Date(ts * 1000)).replace(':', 'h');
export const longDateTime = (ts) => (ts ? `${fLong.format(new Date(ts * 1000))}, ${time(ts)}` : 'Aucune');

// Écart en jours de calendrier (heure de Paris) entre deux instants.
function dayDiff(ts, now) {
  const a = new Date(dayKey(new Date(ts * 1000)) + 'T00:00:00Z');
  const b = new Date(dayKey(new Date(now * 1000)) + 'T00:00:00Z');
  return Math.round((a - b) / 86400000);
}

// Encore à rendre ou à faire : ni rendu, ni marqué « fait », ni rangé dans « Anciens » (retard de plus de 30 jours). Sert aux compteurs,
// à la carte du haut et à la pastille de l'icône.
export const toDo = (a) => a.state !== 'rendu' && a.state !== 'fait' && !a.old;
// Ce qu'il y a à faire, d'après /api/overview : devoirs, tests et tâches personnelles. Une seule liste pour l'écran et les compteurs.
export const workOf = (data) => [...(data?.assignments ?? []), ...(data?.quizzes ?? []), ...(data?.personal ?? [])];
// Ce qui compte maintenant : la prochaine échéance à venir ; s'il n'y en a pas, le retard le plus récent.
export function nextDue(list, now) {
  const dated = list.filter((a) => toDo(a) && a.duedate).sort((a, b) => a.duedate - b.duedate);
  return dated.find((a) => a.duedate >= now) ?? dated.at(-1) ?? null;
}
// Devoir ouvert d'office à côté de la liste, sur grand écran.
export const firstShown = (list, now) => (nextDue(list, now) ?? list.find(toDo) ?? list[0])?.id ?? null;

// Groupes de la vue « à rendre ».
export function groupOf(a, now) {
  if (a.state === 'rendu' || a.state === 'fait') return 'done';
  if (a.old) return 'old';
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
  ['old', 'Anciens'],
];

// Mention de l'état hors ligne d'un fichier (null : pas téléchargé).
export const offLabel = (f) => (f?.offline === 'ok' ? 'hors ligne' : f?.offline === 'modified' ? 'modifié sur eCampus' : '');
export const bytes = (n) => (n < 1024 ? `${n} o` : n < 1048576 ? `${Math.round(n / 1024)} Ko` : `${(n / 1048576).toFixed(1).replace('.0', '').replace('.', ',')} Mo`);

// Libellé d'un jour : « Aujourd'hui », « Demain », « Hier » ou « lun. 21 déc. ».
export function dayLabel(ts, now) {
  const d = dayDiff(ts, now);
  if (d === 0) return "Aujourd'hui";
  if (d === 1) return 'Demain';
  if (d === -1) return 'Hier';
  return fDay.format(new Date(ts * 1000));
}
export const dayKeyOf = (ts) => dayKey(new Date(ts * 1000));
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
export const dayMonth = (ts) => fShort.format(new Date(ts * 1000));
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

// Heure de la dernière synchro réussie, toujours affichée (l'appli montre des données enregistrées).
export function syncAgo(sync, now) {
  if (!sync) return 'Chargement…';
  if (sync.running) return 'Synchronisation en cours…';
  if (!sync.finished) return 'Jamais synchronisé';
  const m = Math.round((now - sync.finished) / 60);
  const ago = m < 1 ? "à l'instant" : m < 60 ? `il y a ${m} min` : m < 48 * 60 ? `il y a ${Math.round(m / 60)} h` : `il y a ${Math.round(m / 1440)} j`;
  return `Synchronisé ${dayLabel(sync.finished, now).toLowerCase()} à ${time(sync.finished)} (${ago})`;
}

// Compte rendu d'un import de notes ({ added, replaced, kept, aliases, tasks }).
export function importSummary(r) {
  const s = (n) => (n > 1 ? 's' : '');
  return `Import : ${r.added} ajoutée${s(r.added)}, ${r.replaced} remplacée${s(r.replaced)}, ${r.kept} gardée${s(r.kept)} (plus récente${s(r.kept)} ici)${r.aliases ? ` · ${r.aliases} matière${s(r.aliases)} renommée${s(r.aliases)}` : ''}${r.tasks ? ` · ${r.tasks} tâche${s(r.tasks)} reprise${s(r.tasks)}` : ''}.`;
}
