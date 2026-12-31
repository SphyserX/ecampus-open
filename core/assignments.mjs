// Ce qu'il reste à rendre et pour quand : une seule lecture des devoirs pour la liste, l'agenda, les cours, les rappels et les
// alertes. Le natif Android applique les mêmes règles appli fermée (Deadlines.kt, ReminderPlan.kt).
import { rt } from './runtime.mjs';

// Échéance effective : la plus tardive entre celle du devoir et la prolongation accordée à l'étudiant. Une prolongation seule ne
// donne pas d'échéance à un devoir qui n'en a pas.
export const dueSql = (a) => `CASE WHEN ${a}.extension > ${a}.duedate THEN ${a}.extension ELSE ${a}.duedate END`;

// Note du prof, d'après le retour gardé par la synchro (submissions.feedback_json) ; null tant qu'il n'y en a pas.
export const gradeOf = (a) => JSON.parse(a.feedback_json || 'null')?.grade ?? null;
// Noté sans dépôt (oral, papier) : plus rien à rendre. Un commentaire seul ne suffit pas, ni la note d'une tentative précédente
// quand le professeur en a ouvert une autre.
export const gradedOnly = (a) => a.status !== 'submitted' && a.status !== 'reopened' && gradeOf(a) != null && !JSON.parse(a.feedback_json).retry;

// État affiché. « rendu » vient d'eCampus (dépôt, ou note sans dépôt) et passe avant « fait », que l'utilisateur a marqué lui-même.
export function stateOf(a, now) {
  if (a.status === 'submitted' || gradedOnly(a)) return 'rendu';
  if (a.done_at) return 'fait';
  if (a.duedate && a.duedate < now) return 'retard';
  return a.status === 'draft' ? 'brouillon' : 'non_rendu';
}
// Un retard plus ancien que cela est rangé dans « Anciens » : consultable, mais plus compté ni signalé comme en retard. Beaucoup de cours
// n'ont pas de date de fin, leurs vieux devoirs resteraient en tête pour toujours.
export const OLD = 30 * 86400;

export const isOpen = (state) => state !== 'rendu' && state !== 'fait';

// Devoir à montrer dans « À rendre ». Un dépôt préparé et pas envoyé reste toujours visible. Sinon, sont retirés : un devoir disparu
// d'eCampus, et un devoir échu d'un cours terminé. Une échéance à venir se montre même si le cours est terminé.
function isListed(a, now) {
  if (a.pending) return true;
  if (a.gone_at) return false;
  return !(a.course_end && a.course_end <= now && a.duedate && a.duedate < now && isOpen(a.state));
}

// Mes devoirs, avec `duedate` (échéance effective), `base_due` (celle du devoir), `state`, `grade`, `gradedOnly`, `pending`,
// `listed`, `old` (retard ancien).
export async function myAssignments(now) {
  const pending = await rt.pendingDeposits();
  const rows = await rt.db.all(`SELECT a.id, a.cmid, a.name, a.course_id, a.direct, a.duedate AS base_due, ${dueSql('a')} AS duedate, a.extension, a.due_known, a.gone_at,
      c.fullname AS course_full, c.enddate AS course_end, s.status, s.modified, s.files_json, s.feedback_json, m.done_at
    FROM assignments a LEFT JOIN courses c ON c.id = a.course_id LEFT JOIN submissions s ON s.assign_id = a.id
      LEFT JOIN done_marks m ON m.kind = 'assign' AND m.ref = a.id
    WHERE a.mine = 1`);
  return rows.map((r) => {
    const a = { ...r, pending: pending.has(r.id), grade: gradeOf(r), gradedOnly: gradedOnly(r) };
    a.state = stateOf(a, now);
    a.listed = isListed(a, now);
    a.old = a.state === 'retard' && !a.pending && a.duedate < now - OLD;
    return a;
  });
}
