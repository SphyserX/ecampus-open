// Base du web : mise à jour au démarrage et accès direct (synchrone) à la table meta.
import { rt } from '../core/runtime.mjs';
import { schemaScript, scriptSync, parseVersion, SET_META } from '../core/db.mjs';
import { MIGRATIONS } from './schema.mjs';

// Version du schéma que ce code attend : 1 (SCHEMA) plus une par migration.
export const SCHEMA_VERSION = 1 + MIGRATIONS.length;

// Une base créée avant les migrations n'a pas de version enregistrée : c'est la version 1.
export const schemaVersion = (sql) => parseVersion(sql.prepare("SELECT value FROM meta WHERE key = 'schema_version'").get()?.value ?? '1');

// Synchrone : le constructeur du Durable Object l'appelle, et aucune requête n'est servie avant sa fin.
export const ensureSchema = (sql, migrations = MIGRATIONS) => scriptSync(sql, schemaScript({ family: 'web', migrations }));

export const getMeta = (k) => rt.sql.prepare('SELECT value FROM meta WHERE key = ?').get(k)?.value ?? null;
export const setMeta = (k, v) => rt.sql.prepare(SET_META).run(k, String(v));
