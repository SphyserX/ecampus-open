import { rt } from './runtime.mjs';
import { SCHEMA } from './schema.mjs';

export const ensureSchema = (db) => { for (const q of SCHEMA) db.exec(q); };

export const getMeta = (k) => rt.db.prepare('SELECT value FROM meta WHERE key = ?').get(k)?.value ?? null;
export const setMeta = (k, v) => rt.db.prepare('INSERT INTO meta(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(k, String(v));
