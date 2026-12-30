// Schéma de l'appli Android : la version 1 commune (core/schema.mjs) et ses évolutions.
import { ensureSchema as apply } from '../../core/db.mjs';

export { SCHEMA } from '../../core/schema.mjs';

// Évolutions de la base de l'appli Android, appliquées dans l'ordre aux bases existantes à l'ouverture. Numérotation propre au
// mobile (celle du web est dans server/schema.mjs) : la base porte la clé meta schema_family, et une base du web est refusée. Le
// code natif (SyncWorker.kt, Grades.kt, Broadcast.kt) écrit dans les mêmes tables et les mêmes clés meta.
// Une entrée : { version, up: [instructions] }, avec version = 2, 3, 4… sans trou. Les instructions d'une entrée
// passent dans une transaction : si l'une échoue, aucune n'est gardée. Ne pas supprimer ni recréer une table
// référencée par une clé étrangère (ON DELETE CASCADE vide les tables liées). Une entrée = une seule instruction SQL.
export const MIGRATIONS = [
  // 2 : fichiers téléchargés pour la lecture hors ligne (une ligne par fichier d'eCampus, chemin relatif au dossier de l'appli).
  { version: 2, up: [
    `CREATE TABLE IF NOT EXISTS offline_files (
      url TEXT PRIMARY KEY, name TEXT NOT NULL, path TEXT NOT NULL, size INTEGER NOT NULL,
      remote_time INTEGER, remote_size INTEGER, course_id INTEGER, assign_id INTEGER, downloaded_at INTEGER NOT NULL
    )`,
    'CREATE INDEX IF NOT EXISTS offline_files_course ON offline_files(course_id)',
  ] },
  // 3 : dépôts préparés sur le téléphone (jamais envoyés sans geste de l'utilisateur). base_json : fichiers présents sur
  // eCampus quand le dépôt a été préparé (sert à détecter un changement fait ailleurs) ; keep_json : ceux à garder.
  { version: 3, up: [
    `CREATE TABLE IF NOT EXISTS pending_deposits (
      assign_id INTEGER PRIMARY KEY, keep_json TEXT NOT NULL DEFAULT '[]', base_json TEXT NOT NULL DEFAULT '[]',
      state TEXT NOT NULL DEFAULT 'pret', error TEXT, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS pending_files (
      id INTEGER PRIMARY KEY AUTOINCREMENT, assign_id INTEGER NOT NULL, name TEXT NOT NULL, path TEXT NOT NULL,
      size INTEGER NOT NULL, added_at INTEGER NOT NULL
    )`,
    'CREATE INDEX IF NOT EXISTS pending_files_assign ON pending_files(assign_id)',
  ] },
  // 4 : tables de la version web sans usage dans l'appli (abonnements Web Push, bulletin ScoDoc, notes du bulletin).
  { version: 4, up: ['DROP TABLE IF EXISTS push_subs', 'DROP TABLE IF EXISTS scodoc', 'DROP TABLE IF EXISTS grades'] },
  // 5 : bulletin ScoDoc, notes seules (core/scodoc.mjs), écrit aussi par le natif appli fermée (Grades.kt).
  { version: 5, up: ['CREATE TABLE IF NOT EXISTS scodoc (semestre TEXT PRIMARY KEY, json TEXT NOT NULL, synced_at INTEGER NOT NULL)'] },
  // 6 : échéances effectives, « fait » et tests, écrits et relus aussi par le natif appli fermée (Deadlines.kt).
  { version: 6, up: [
    // Prolongation accordée à l'étudiant (0 : aucune, NULL : pas encore lue), retrait d'eCampus, dernière échéance effective connue
    // des alertes (0 : aucune, NULL : pas encore notée).
    'ALTER TABLE assignments ADD COLUMN extension INTEGER', 'ALTER TABLE assignments ADD COLUMN gone_at INTEGER', 'ALTER TABLE assignments ADD COLUMN due_known INTEGER',
    // Éléments que l'utilisateur a marqués faits (core/done.mjs) : jamais touchés par la synchro.
    'CREATE TABLE done_marks (kind TEXT NOT NULL, ref INTEGER NOT NULL, done_at INTEGER NOT NULL, PRIMARY KEY (kind, ref))',
    // Tests qui ferment bientôt (core/quizzes.mjs) ; todo = 0 : plus à faire d'après eCampus.
    'CREATE TABLE quizzes (cmid INTEGER PRIMARY KEY, course_id INTEGER, name TEXT NOT NULL, closes INTEGER NOT NULL, url TEXT, todo INTEGER NOT NULL DEFAULT 1, synced_at INTEGER NOT NULL)',
  ] },
  // 7 : tâches personnelles (core/personal.mjs), lues aussi par le natif appli fermée (Deadlines.kt). AUTOINCREMENT : le numéro d'une tâche supprimée n'est pas repris.
  { version: 7, up: ['CREATE TABLE personal_tasks (id INTEGER PRIMARY KEY AUTOINCREMENT, uid TEXT NOT NULL UNIQUE, title TEXT NOT NULL, due INTEGER, course_id INTEGER, updated_at INTEGER NOT NULL)'] },
  // 8 : retour du professeur sur la remise (core/sync.mjs, écrit aussi par SyncWorker.kt). NULL : pas encore lu.
  { version: 8, up: ['ALTER TABLE submissions ADD COLUMN feedback_json TEXT'] },
];

export const ensureSchema = (db, migrations = MIGRATIONS) => apply(db, { family: 'mobile', migrations });
