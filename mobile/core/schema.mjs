// Schéma SQLite, une instruction par entrée (le pilote SQLite de l'appli exécute une instruction à la fois).
// SCHEMA est la version 1 : ne plus le modifier. Toute évolution (colonne, table, index) s'ajoute à MIGRATIONS.
export const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT)`,
  `CREATE TABLE IF NOT EXISTS courses (
    id INTEGER PRIMARY KEY, fullname TEXT NOT NULL, shortname TEXT, enddate INTEGER, groups_json TEXT NOT NULL DEFAULT '[]'
  )`,
  `CREATE TABLE IF NOT EXISTS assignments (
    id INTEGER PRIMARY KEY, cmid INTEGER, course_id INTEGER NOT NULL REFERENCES courses(id),
    name TEXT NOT NULL, intro_html TEXT NOT NULL DEFAULT '', attachments_json TEXT NOT NULL DEFAULT '[]',
    allowfrom INTEGER, duedate INTEGER, cutoff INTEGER,
    direct INTEGER NOT NULL DEFAULT 1, requires_statement INTEGER NOT NULL DEFAULT 0,
    max_files INTEGER, max_bytes INTEGER, filetypes TEXT, file_enabled INTEGER NOT NULL DEFAULT 0, text_enabled INTEGER NOT NULL DEFAULT 0,
    mine INTEGER NOT NULL DEFAULT 1, first_seen INTEGER NOT NULL, synced_at INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS assignments_due ON assignments(duedate)`,
  `CREATE TABLE IF NOT EXISTS submissions (
    assign_id INTEGER PRIMARY KEY REFERENCES assignments(id) ON DELETE CASCADE,
    status TEXT NOT NULL, can_edit INTEGER NOT NULL DEFAULT 0, modified INTEGER,
    files_json TEXT NOT NULL DEFAULT '[]', onlinetext TEXT, synced_at INTEGER NOT NULL
  )`,
  // Les notes personnelles ne sont jamais touchées par la synchro.
  `CREATE TABLE IF NOT EXISTS notes (
    assign_id INTEGER PRIMARY KEY, body TEXT NOT NULL DEFAULT '', updated_at INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS course_contents (
    course_id INTEGER PRIMARY KEY REFERENCES courses(id), json TEXT NOT NULL, synced_at INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS calendar_events (
    id INTEGER PRIMARY KEY, name TEXT NOT NULL, timestart INTEGER NOT NULL, course_id INTEGER, kind TEXT,
    module TEXT, url TEXT, overdue INTEGER NOT NULL DEFAULT 0
  )`,
  `CREATE INDEX IF NOT EXISTS events_time ON calendar_events(timestart)`,
  `CREATE TABLE IF NOT EXISTS grades (
    course_id INTEGER PRIMARY KEY REFERENCES courses(id), json TEXT NOT NULL, synced_at INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS announcements (
    id INTEGER PRIMARY KEY, course_id INTEGER NOT NULL, subject TEXT NOT NULL, message TEXT NOT NULL DEFAULT '',
    author TEXT, created INTEGER, modified INTEGER
  )`,
  `CREATE TABLE IF NOT EXISTS notifications (
    id INTEGER PRIMARY KEY, subject TEXT NOT NULL, url TEXT, created INTEGER, is_read INTEGER NOT NULL DEFAULT 0
  )`,
  `CREATE TABLE IF NOT EXISTS timetable (
    uid TEXT PRIMARY KEY, start INTEGER NOT NULL, end INTEGER NOT NULL, code TEXT, title TEXT NOT NULL,
    type TEXT, location TEXT, teacher TEXT, grp TEXT
  )`,
  `CREATE INDEX IF NOT EXISTS timetable_start ON timetable(start)`,
  // Noms de matières choisis par l'utilisateur : jamais touchés par la synchro.
  `CREATE TABLE IF NOT EXISTS course_alias (course_id INTEGER PRIMARY KEY, alias TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS notif_log (key TEXT PRIMARY KEY, sent_at INTEGER NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS push_subs (
    endpoint TEXT PRIMARY KEY, p256dh TEXT NOT NULL, auth TEXT NOT NULL, created_at INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS scodoc (semestre TEXT PRIMARY KEY, json TEXT NOT NULL, synced_at INTEGER NOT NULL)`,
];

// Évolutions du schéma, appliquées dans l'ordre aux bases existantes au démarrage.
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
];
