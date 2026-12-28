// Emploi du temps fictif au format de Celcat (« R2.04 - Titre; Type », « NOM Prénom; GROUPE »), pour essayer l'appli sans
// lien iCal réel : cours de la semaine, DS, contrôles, soutenance et examens, à partir du lundi de la semaine en cours.
//   node tools/fake-ics.mjs [semestre=2] [semaines=16] > mock/emploi-du-temps-fictif.ics
// Les codes (R2.01…, SAE 2.01…) retrouvent les cours eCampus nommés « … (RT2R01) » ; noms et salles sont inventés.
const semester = Number(process.argv[2] ?? 2);
const weeks = Number(process.argv[3] ?? 16);
if (!(semester >= 1 && semester <= 6) || !(weeks >= 1 && weeks <= 52)) {
  console.error('usage : node tools/fake-ics.mjs [semestre 1-6] [semaines 1-52]');
  process.exit(1);
}

const S = semester;
const COURSES = [
  [`R${S}.01`, 'Réseaux et protocoles', 'MARTIN Camille'],
  [`R${S}.02`, 'Systèmes d\'exploitation', 'BERNARD Sacha'],
  [`R${S}.03`, 'Programmation', 'PETIT Noa'],
  [`R${S}.04`, 'Électronique', 'ROUX Lou'],
  [`R${S}.05`, 'Transmissions', 'FAURE Eden'],
  [`R${S}.06`, 'Mathématiques', 'GIRARD Alix'],
  [`R${S}.07`, 'Anglais', 'LEROY Sam'],
  [`R${S}.08`, 'Expression et communication', 'MOREL Charlie'],
];
const SAE = [`SAE ${S}.01`, 'Projet réseau', 'MARTIN Camille'];
const ROOMS = ['Amphi A', 'Salle 101', 'Salle 102', 'Salle TP 1', 'Salle TP 2', 'Salle 204'];
const GROUP = 'RT1-G1 FICTIF';

// Semaine type : [jour (0 = lundi), heure de début, durée en heures, cours, type].
const WEEK = [
  [0, 8, 2, 0, 'CM'], [0, 10.25, 2, 2, 'TD'], [0, 14, 3, 0, 'TP'],
  [1, 8, 2, 3, 'CM'], [1, 10.25, 2, 5, 'TD'], [1, 14, 2, 6, 'TD'], [1, 16.25, 1.5, 7, 'TD'],
  [2, 8, 2, 1, 'CM'], [2, 10.25, 2, 1, 'TP'],
  [3, 8, 2, 4, 'CM'], [3, 10.25, 2, 2, 'TP'], [3, 14, 3, -1, 'TP'],
  [4, 8, 2, 5, 'CM'], [4, 10.25, 2, 3, 'TP'], [4, 14, 2, 4, 'TD'],
];
// Épreuves : [semaine, jour, heure, durée, cours, intitulé du type] ; elles remplacent le créneau qui les chevauche.
const EXAMS = [
  [0, 2, 14, 1.5, 2, 'DS'],
  [1, 1, 14, 1, 6, 'CC1'],
  [1, 4, 16.25, 1.5, 5, 'Interrogation'],
  [2, 3, 8, 2, 4, 'DS'],
  [4, 0, 10.25, 2, 0, 'DS'],
  [5, 3, 14, 3, -1, 'Soutenance'],
  [weeks - 2, 1, 8, 2, 1, 'Examen'],
  [weeks - 2, 2, 8, 3, 3, 'Examen'],
  [weeks - 1, 0, 10.25, 2, 5, 'Rattrapage'],
];

const pad = (n) => String(n).padStart(2, '0');
// Heure de Paris sans « Z » : les lecteurs iCal la prennent comme heure locale (l'appli, comme Paris).
const stamp = (d, h) => `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}T${pad(Math.floor(h))}${pad(Math.round((h % 1) * 60))}00`;
const esc = (t) => t.replace(/\\/g, '\\\\').replace(/,/g, '\\,').replace(/;/g, '\\;').replace(/\n/g, '\\n');
// Ligne pliée à 75 octets (RFC 5545), coupée entre deux caractères.
function fold(line) {
  const out = [];
  let cur = '';
  for (const ch of line) {
    if (Buffer.byteLength(cur + ch) > (out.length ? 74 : 75)) { out.push(cur); cur = ''; }
    cur += ch;
  }
  return [...out, cur].join('\r\n ');
}

const today = new Date();
const monday = new Date(Date.UTC(today.getFullYear(), today.getMonth(), today.getDate() - ((today.getDay() + 6) % 7)));
const now = `${today.toISOString().replace(/[-:]|\.\d{3}/g, '').slice(0, 15)}Z`;
const events = [];
const add = (w, day, h, dur, course, type, uid) => {
  const [code, title, teacher] = course < 0 ? SAE : COURSES[course];
  const d = new Date(monday.getTime() + (w * 7 + day) * 86400000);
  events.push({ d, h, dur, uid, summary: `${code} - ${title}; ${type}`, teacher, room: ROOMS[(w + day + Math.floor(h)) % ROOMS.length] });
};
const overlaps = (a, b) => a.d.getTime() === b.d.getTime() && a.h < b.h + b.dur && b.h < a.h + a.dur;

const exams = [];
EXAMS.forEach(([w, day, h, dur, c, type], i) => { if (w >= 0 && w < weeks) { add(w, day, h, dur, c, type, `fictif-epreuve-${i}`); exams.push(events.pop()); } });
for (let w = 0; w < weeks; w++) WEEK.forEach(([day, h, dur, c, type], i) => add(w, day, h, dur, c, type, `fictif-s${w}-${i}`));
const all = [...events.filter((e) => !exams.some((x) => overlaps(x, e))), ...exams].sort((a, b) => a.d - b.d || a.h - b.h);

const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//ecampus-mobile//Emploi du temps fictif//FR', 'CALSCALE:GREGORIAN',
  'X-WR-CALNAME:Emploi du temps fictif', 'X-WR-TIMEZONE:Europe/Paris'];
for (const e of all) {
  lines.push('BEGIN:VEVENT', `UID:${e.uid}@ecampus-mobile.invalid`, `DTSTAMP:${now}`, `DTSTART:${stamp(e.d, e.h)}`, `DTEND:${stamp(e.d, e.h + e.dur)}`,
    fold(`SUMMARY:${esc(e.summary).replace(/\\;/g, ';')}`), fold(`LOCATION:${esc(e.room)}`), fold(`DESCRIPTION:${esc(e.teacher)}\\;${esc(GROUP)}`), 'END:VEVENT');
}
lines.push('END:VCALENDAR');
process.stdout.write(`${lines.join('\r\n')}\r\n`);
