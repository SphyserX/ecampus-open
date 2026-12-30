// Absences et retards joints au relevé par la passerelle des bulletins (Scodoc_Notes) : ce qu'on en garde, la publication par
// l'IUT et les textes. Jamais le nom de l'enseignant ni les justificatifs. Absences.kt (appli Android) applique les mêmes règles,
// vérifiées sur les mêmes cas (test/absences-cas.json).
const oui = (v) => v === true || v === 1 || v === 'true' || v === '1';
const DAY = /^\d{4}-\d{2}-\d{2}$/;
// Heure décimale (10,5 = 10 h 30).
const hour = (v) => { const n = v === '' || v == null ? NaN : Number(v); return n >= 0 && n <= 24 ? n : null; };
const sum = (list) => Math.round(list.reduce((t, a) => t + a.fin - a.debut, 0) * 100) / 100;

// Matière : numéro du module dans le relevé, texte (absences tenues par la passerelle) ou rien.
function moduleOf(m) {
  if (typeof m === 'number') return m;
  const s = typeof m === 'string' ? m.trim() : '';
  if (!s || s === 'Non défini') return null;
  return /^\d+$/.test(s) ? Number(s) : s;
}

function entry(date, a) {
  let statut = String(a?.statut ?? '').toLowerCase();
  let justifie = oui(a?.justifie);
  if (statut === 'justifie') { statut = 'absent'; justifie = true; }
  const debut = hour(a?.debut), fin = hour(a?.fin);
  if ((statut !== 'absent' && statut !== 'retard') || debut == null || fin == null) return null;
  return { date, dateFin: DAY.test(a.dateFin) && a.dateFin !== date ? a.dateFin : null, debut, fin, statut, justifie, matiere: moduleOf(a.matiereComplet) };
}

// Totaux comme le site : aucun dès qu'une absence court sur plusieurs jours ; ceux de ScoDoc dans l'unité du relevé
// (« metrique ») ; sinon les heures de la liste.
const UNITS = { 'Heure(s)': 'heure', 'Journée(s)': 'journee', '1/2 Jour.': 'demi' };
function totals(list, raw, metrique) {
  if (list.some((a) => a.dateFin)) return null;
  const unit = UNITS[metrique] ?? 'compte';
  const justifie = raw?.absent?.justifie?.[unit], injustifie = raw?.absent?.non_justifie?.[unit];
  if (typeof justifie === 'number' && typeof injustifie === 'number') return { unit, justifie, injustifie };
  return { unit: 'heure', justifie: sum(list.filter((a) => a.justifie)), injustifie: sum(list.filter((a) => !a.justifie && a.statut === 'absent')) };
}

// Réponse de « relevéEtudiant » ramenée à { list, totaux }, du plus récent au plus ancien ; null si elle ne dit rien des absences.
export function keepAbsences(response) {
  const raw = response?.absences;
  // Une liste vide sort de PHP en tableau, ou en chaîne vide quand l'étudiant n'a pas encore de fichier.
  const empty = raw === '' || (Array.isArray(raw) && !raw.length);
  if (!empty && (!raw || typeof raw !== 'object' || Array.isArray(raw))) return null;
  const list = Object.entries(empty ? {} : raw)
    .flatMap(([date, day]) => (DAY.test(date) && Array.isArray(day) ? day.map((a) => entry(date, a)).filter(Boolean) : []))
    .sort((a, b) => b.date.localeCompare(a.date) || b.debut - a.debut);
  return { list, totaux: totals(list, response.totauxAbsences, response['relevé']?.semestre?.absences?.metrique) };
}

// Réglage de la passerelle (« donnéesAuthentification ») : { on, deps }, ou null s'il est illisible.
export function publicationSetting(response) {
  const c = response?.config;
  if (!c || c.afficher_absences === undefined) return null;
  return { on: oui(c.afficher_absences), deps: String(c.liste_dep_publi_absences ?? '').split(',').map((d) => d.trim()).filter(Boolean) };
}

// Comme le site : affichées si l'IUT les affiche, pour tous les départements (liste vide) ou pour ceux de la liste. Le
// département se lit dans le relevé complet, avant que l'état civil en soit retiré ; seul le oui ou non sort d'ici.
export function published(setting, releve) {
  if (!setting?.on) return false;
  if (!setting.deps.length) return true;
  const student = releve?.etudiant;
  const dep = student?.dept_acronym || String(student?.photo_url ?? '').split('/')[2];
  return !!dep && setting.deps.includes(dep);
}

// Matière affichée : le cours eCampus de même code s'il se retrouve, sinon l'intitulé de ScoDoc ; rien pour un numéro inconnu.
export function subject(matiere, releve, courses, label, displayCode) {
  if (matiere == null) return null;
  let code, fallback = matiere;
  if (typeof matiere === 'number') {
    const found = Object.entries({ ...releve?.ressources, ...releve?.saes }).find(([, m]) => m.id === matiere);
    if (!found) return null;
    code = found[0];
    fallback = [displayCode(code), found[1].titre].filter(Boolean).join(' · ');
  } else code = matiere.split(' - ')[0];
  const course = courses.find((c) => c.fullname.endsWith(`(${code})`));
  return course ? label(course.id, course.fullname) : fallback;
}

export const toJustify = (a) => a.statut === 'absent' && !a.justifie;
// Une alerte par créneau (clé aussi écrite par Absences.kt).
export const absenceKey = (a) => `abs:${a.date}:${Math.round(a.debut * 60)}`;

const fDay = new Intl.DateTimeFormat('fr-FR', { timeZone: 'UTC', weekday: 'short', day: 'numeric', month: 'short' });
const day = (d) => fDay.format(new Date(`${d}T12:00:00Z`));
const clock = (h) => { const m = Math.round(h * 60); return `${Math.floor(m / 60)}h${m % 60 ? String(m % 60).padStart(2, '0') : ''}`; };
// « ven. 18 déc. », « du … au … » pour plusieurs jours ; « 14h – 16h » ; les deux pour l'alerte.
export const absenceDays = (a) => (a.dateFin ? `du ${day(a.date)} au ${day(a.dateFin)}` : day(a.date));
export const absenceHours = (a) => `${clock(a.debut)} – ${clock(a.fin)}`;
export const absenceWhen = (a) => `${absenceDays(a)}, ${absenceHours(a)}`;

// Total dans son unité, écrite en clair (« 1 demi-journée »).
const NOUNS = { demi: 'demi-journée', journee: 'journée', compte: 'absence' };
export const amount = (n, unit) => (unit === 'heure' ? clock(n) : `${String(n).replace('.', ',')} ${NOUNS[unit]}${n >= 2 ? 's' : ''}`);
