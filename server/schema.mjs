// Évolutions de la base du web, appliquées dans l'ordre aux bases existantes au démarrage (celles du mobile sont à part :
// mobile/local/schema.mjs). Une entrée : { version, up: [instructions] }, avec version = 2, 3, 4… sans trou. Les instructions
// d'une entrée passent dans une transaction : si l'une échoue, aucune n'est gardée. Ne pas supprimer ni recréer une table
// référencée par une clé étrangère (ON DELETE CASCADE vide les tables liées). Une instruction ne contient pas de « ; »
// suivi d'un retour à la ligne ni de ligne commençant par « -- » (le Durable Object les découpe et les retire) : pas de déclencheur écrit sur plusieurs lignes.
export { SCHEMA } from '../core/schema.mjs';
export const MIGRATIONS = [
  // 2 : échéances effectives, « fait » et tests.
  { version: 2, up: [
    // Prolongation accordée à l'étudiant (0 : aucune, NULL : pas encore lue), retrait d'eCampus, dernière échéance effective connue
    // des alertes (0 : aucune, NULL : pas encore notée).
    'ALTER TABLE assignments ADD COLUMN extension INTEGER', 'ALTER TABLE assignments ADD COLUMN gone_at INTEGER', 'ALTER TABLE assignments ADD COLUMN due_known INTEGER',
    // Éléments que l'utilisateur a marqués faits (core/done.mjs) : jamais touchés par la synchro.
    'CREATE TABLE done_marks (kind TEXT NOT NULL, ref INTEGER NOT NULL, done_at INTEGER NOT NULL, PRIMARY KEY (kind, ref))',
    // Tests qui ferment bientôt (core/quizzes.mjs) ; todo = 0 : plus à faire d'après eCampus.
    'CREATE TABLE quizzes (cmid INTEGER PRIMARY KEY, course_id INTEGER, name TEXT NOT NULL, closes INTEGER NOT NULL, url TEXT, todo INTEGER NOT NULL DEFAULT 1, synced_at INTEGER NOT NULL)',
  ] },
  // 3 : tâches personnelles (core/personal.mjs). AUTOINCREMENT : le numéro d'une tâche supprimée n'est pas repris.
  { version: 3, up: ['CREATE TABLE personal_tasks (id INTEGER PRIMARY KEY AUTOINCREMENT, uid TEXT NOT NULL UNIQUE, title TEXT NOT NULL, due INTEGER, course_id INTEGER, updated_at INTEGER NOT NULL)'] },
  // 4 : retour du professeur sur la remise (core/sync.mjs). NULL : pas encore lu.
  { version: 4, up: ['ALTER TABLE submissions ADD COLUMN feedback_json TEXT'] },
];
