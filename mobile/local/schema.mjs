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
  // 6 : retour du professeur sur la remise (core/sync.mjs, écrit aussi par SyncWorker.kt). NULL : pas encore lu.
  { version: 6, up: ['ALTER TABLE submissions ADD COLUMN feedback_json TEXT'] },
];

export const ensureSchema = (db, migrations = MIGRATIONS) => apply(db, { family: 'mobile', migrations });
