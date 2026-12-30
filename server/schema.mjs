// Évolutions de la base du web, appliquées dans l'ordre aux bases existantes au démarrage (celles du mobile sont à part :
// mobile/local/schema.mjs). Une entrée : { version, up: [instructions] }, avec version = 2, 3, 4… sans trou. Les instructions
// d'une entrée passent dans une transaction : si l'une échoue, aucune n'est gardée. Ne pas supprimer ni recréer une table
// référencée par une clé étrangère (ON DELETE CASCADE vide les tables liées). Une instruction ne contient pas de « ; »
// suivi d'un retour à la ligne ni de ligne commençant par « -- » (le Durable Object les découpe et les retire) : pas de déclencheur écrit sur plusieurs lignes.
export { SCHEMA } from '../core/schema.mjs';
export const MIGRATIONS = [
  // Retour du professeur sur la remise (core/sync.mjs). NULL : pas encore lu.
  { version: 2, up: ['ALTER TABLE submissions ADD COLUMN feedback_json TEXT'] },
];
