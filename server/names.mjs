import { rt } from './runtime.mjs';

const aliasOf = (id) => rt.sql.prepare('SELECT alias FROM course_alias WHERE course_id = ?').get(id);
// « 2026_Réseaux locaux_(RT1R03) » devient « Réseaux locaux », ou le nom choisi par l'utilisateur.
export const defaultName = (full) => (full ?? '').replace(/^\d{4}_/, '').replace(/_\(.*\)$/, '').trim();
export const courseLabel = (id, full) => aliasOf(id)?.alias ?? defaultName(full);
export const hasAlias = (id) => !!aliasOf(id);
