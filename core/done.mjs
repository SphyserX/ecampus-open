// « Marquer comme fait » : choix de l'utilisateur, gardé à part (table done_marks : genre, numéro). La synchro n'y touche jamais, et
// rien n'est dit à eCampus. Un nouveau genre d'élément s'ajoute à KINDS, avec la requête qui vérifie qu'il existe.
// Une tâche personnelle garde la date de ce choix : à l'import d'un export, la version la plus récente l'emporte.
import { rt } from './runtime.mjs';

const KINDS = {
  assign: 'SELECT 1 FROM assignments WHERE id = ?',
  quiz: 'SELECT 1 FROM quizzes WHERE cmid = ?',
  perso: 'SELECT 1 FROM personal_tasks WHERE id = ?',
};
export const isKind = (kind) => Object.hasOwn(KINDS, kind);

// Rend false si l'élément est inconnu.
export async function setDone(kind, ref, done, now = Math.floor(Date.now() / 1000)) {
  if (!(await rt.db.get(KINDS[kind], ref))) return false;
  if (done) await rt.db.run('INSERT OR IGNORE INTO done_marks(kind, ref, done_at) VALUES(?,?,?)', kind, ref, now);
  else await rt.db.run('DELETE FROM done_marks WHERE kind = ? AND ref = ?', kind, ref);
  if (kind === 'perso') await rt.db.run('UPDATE personal_tasks SET updated_at = ? WHERE id = ?', now, ref);
  return true;
}
