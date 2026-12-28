// Fabrique une base de l'appli Android avec le code d'une ancienne version (dossier core/ et platform/node.mjs), contre son faux
// eCampus. Données inventées. Rend un export SQL (voir README.md).
//   node test/bases/fabrique-mobile.mjs <dossier de l'ancienne version> > test/bases/mobile-X.Y.Z.sql
import { pathToFileURL } from 'node:url';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { dumpSql } from './dump.mjs';

const OLD = resolve(process.argv[2]);
const from = (p) => import(pathToFileURL(join(OLD, p)));
const { initRuntime, rt } = await from('core/runtime.mjs');
const { createDb, ensureSchema, setMeta } = await from('core/db.mjs');
const { nodeNet } = await from('platform/node.mjs');
const { mockMoodle } = await from('mock/mock-moodle.mjs');
const { startSync } = await from('core/sync.mjs');
const { createApi } = await from('core/api.mjs');
const { refreshReminders } = await from('core/reminders.mjs');

const SITE = 'https://ecampus.test';
const mock = mockMoodle({ courses: 3 });
const fetchImpl = (url, init = {}) => mock.handle(new Request(url, { ...init, signal: undefined }));
const raw = new DatabaseSync(':memory:');
const run = (sql, params = []) => raw.prepare(sql).run(...params);
const driver = {
  exec: async (sql) => raw.exec(sql), run: async (sql, p) => ({ changes: Number(run(sql, p).changes) }), all: async (sql, p) => raw.prepare(sql).all(...p).map((r) => ({ ...r })),
  begin: async () => raw.exec('BEGIN'), commit: async () => raw.exec('COMMIT'), rollback: async () => raw.exec('ROLLBACK'),
};
initRuntime({ env: { ECAMPUS_URL: SITE, PAUSE_MS: 0 }, db: createDb(driver), net: nodeNet({ fetchImpl, scodocBase: `${SITE}/scodoc` }), calls: 0 });
await ensureSchema(rt.db);
await rt.net.setToken('0123456789abcdef0123456789abcdef', SITE);
rt.net.setCredentials({ user: 'etudiant', password: 'mot-de-passe-fictif', host: new URL(SITE).host });
await setMeta('ical_url', `${SITE}/cal/ical/G1-FICTIF/schedule.ics`);
await startSync('essai');
const api = createApi();
const call = (method, path, body) => api.fetch(new Request(`http://app${path}`, { method, body: JSON.stringify(body) }));
await call('PUT', '/api/assignments/1010/note', { body: 'Ma note : l’énoncé, page 3 ; « revoir »\n- point 1' });
await call('PUT', '/api/courses/101/alias', { alias: 'Réseaux d’Arthur' });
await call('PUT', '/api/notif-prefs', { assign: ['2d', '3h'], exam: ['7d'], news: false });
await call('POST', '/api/assignments/1011/deposit/files', { files: [{ path: 'depots/1011/x.bin', name: 'rapport.pdf', size: 12 }] });
await refreshReminders();
run("INSERT INTO offline_files(url,name,path,size,downloaded_at) VALUES('https://ecampus.test/pluginfile.php/1/a.pdf','a.pdf','fichiers/101/a.pdf',12,1700000000)");
// Clés écrites par le code natif appli fermée (SyncWorker.kt, Broadcast.kt).
for (const [k, v] of [['bg_sync_finished', '1700000100'], ['broadcast_dismissed', '["ancien-message"]'], ['broadcast_items', '[]'], ['broadcast_notified', '["ancien-message"]'], ['broadcast_checked', '1700000100']]) await setMeta(k, v);
process.stdout.write(dumpSql(raw));
