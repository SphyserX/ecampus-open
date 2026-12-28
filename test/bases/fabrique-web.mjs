// Fabrique une base du web avec le code d'une ancienne version, contre son faux eCampus : synchro complète, notes perso, matière
// renommée, réglages, identifiants chiffrés, abonnement, session. Données inventées. Rend un export SQL (voir README.md).
//   node test/bases/fabrique-web.mjs <dossier de l'ancienne version> > test/bases/web-X.Y.Z.sql
import { pathToFileURL } from 'node:url';
import { join, resolve } from 'node:path';
import { dumpSql } from './dump.mjs';

const OLD = resolve(process.argv[2]);
const from = (p) => import(pathToFileURL(join(OLD, p)));
const { initRuntime } = await from('src/runtime.mjs');
const { ensureSchema, setMeta } = await from('src/db.mjs');
const { openDb } = await from('node/db.mjs');
const { startMock } = await from('test/mock-server.mjs');
const { MOCK_TOKEN } = await from('scripts/mock-moodle.mjs');

const mock = await startMock({ courses: 3, assignmentsPerCourse: 3 });
const db = openDb(':memory:');
ensureSchema(db);
// Adresse fixe dans la base : le port du faux eCampus change à chaque fois.
initRuntime({ env: { ECAMPUS_URL: mock.url, APP_PASSWORD: 'mot-de-passe-des-bases', PAUSE_MS: '0', UPDATE_CHECK: 'off', BROADCAST_CHECK: 'off', ALLOW_LOCAL_HTTP: '1', SCODOC_URL: `${mock.url}/scodoc` }, db, kick: () => {}, fetchExtra: null, requireAuth: false, calls: 0 });
setMeta('ecampus_token', MOCK_TOKEN);
setMeta('ical_url', `${mock.url}/cal/ical/G1-FICTIF/schedule.ics`);
const { saveCredentials } = await from('src/scodoc.mjs');
await saveCredentials('etudiant', 'mot-de-passe-fictif');
setMeta('notes_on', '1');
setMeta('renew_token', '1');
const { syncAll } = await from('src/sync.mjs');
await syncAll();
const n = await from('src/notify.mjs');
n.setTransport(async () => {});
n.addSubscription({ endpoint: 'https://push.example/appareil-1', keys: { p256dh: 'cle-publique', auth: 'secret-auth' } });
n.setPrefs({ assign: ['2d', '3h'], exam: ['7d'], news: false });
await n.runNotifications();
await n.getVapid();
const { issueSession } = await from('src/auth.mjs');
await issueSession();
db.prepare('INSERT INTO notes(assign_id, body, updated_at) VALUES(1010, ?, 1700000000)').run('Ma note : l’énoncé, page 3 ; « revoir »\n- point 1');
db.prepare('INSERT INTO course_alias(course_id, alias) VALUES(101, ?)').run('Réseaux d’Arthur');
process.stdout.write(dumpSql(db).replaceAll(mock.url, 'https://ecampus.test'));
mock.close();
