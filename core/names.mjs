import { rt } from './runtime.mjs';

const aliasOf = (id) => rt.db.get('SELECT alias FROM course_alias WHERE course_id = ?', id);
// « 2026_Réseaux locaux_(RT1R03) » devient « Réseaux locaux », ou le nom choisi par l'utilisateur.
export const defaultName = (full) => (full ?? '').replace(/^\d{4}_/, '').replace(/_\(.*\)$/, '').trim();
// Nom saisi par l'utilisateur, tel qu'il est gardé.
export const cleanAlias = (s) => s.replace(/\s+/g, ' ').trim().slice(0, 60);
export const courseLabel = async (id, full) => (await aliasOf(id))?.alias ?? defaultName(full);
export const hasAlias = async (id) => !!(await aliasOf(id));
// Pour une liste : tous les noms choisis lus en une requête. Sur Android, chaque requête passe par le pont natif, qui coûte plusieurs
// centaines de millisecondes sur un téléphone lent au démarrage ; une requête par cours bloquait l'écran.
export async function courseLabels() {
  const alias = new Map((await rt.db.all('SELECT course_id, alias FROM course_alias')).map((r) => [r.course_id, r.alias]));
  const label = (id, full) => alias.get(id) ?? defaultName(full);
  label.renamed = (id) => alias.has(id);
  return label;
}
