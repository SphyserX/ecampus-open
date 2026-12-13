// Défauts relevés par la relecture : un test chacun, écrit pour échouer avant le correctif.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { freshRuntime } from './helpers.mjs';
import { startMock } from './mock-server.mjs';
import { MOCK_TOKEN } from '../scripts/mock-moodle.mjs';

const mock = await startMock({ courses: 3 });
after(() => mock.close());
const rt = freshRuntime({ ECAMPUS_URL: mock.url, ECAMPUS_TOKEN: MOCK_TOKEN, ALLOW_LOCAL_HTTP: '1', SCODOC_URL: `${mock.url}/scodoc`, APP_PASSWORD: 'mdp-test' });
const sync = await import('../src/sync.mjs');
const { getMeta, setMeta } = await import('../src/db.mjs');
const feed = `${mock.url}/cal/ical/G1-FICTIF/schedule.ics`;
const rows = () => rt.db.prepare('SELECT COUNT(*) n FROM timetable').get().n;

test('tâche demandée pendant qu’une étape tourne : elle n’est pas perdue', async () => {
  setMeta('ical_url', feed);
  rt.db.exec('DELETE FROM timetable');
  rt.db.prepare("DELETE FROM meta WHERE key = 'sync_state'").run();
  assert.equal(sync.startSync('longue'), true);
  // La synchro en est à son avant-dernière tâche quand le lien arrive : l'étape « ical » est déjà passée.
  const st = JSON.parse(getMeta('sync_state')); st.queue = ['calendar:0', 'finish']; setMeta('sync_state', JSON.stringify(st));
  const running = sync.stepSync();
  assert.equal(sync.requestTasks('ical', ['ical']), true);
  while (!(await running).done) { /* tranche suivante */ }
  while (sync.isSyncing()) await sync.stepSync();
  assert.equal(rows(), 3, 'l’emploi du temps a été relu malgré la demande tardive');
});

test('demande de tâche une fois la synchro terminée : une nouvelle file est créée, rien n’est ressuscité', async () => {
  rt.db.prepare("DELETE FROM meta WHERE key = 'sync_state'").run();
  assert.equal(sync.isSyncing(), false);
  assert.equal(sync.requestTasks('ical', ['ical']), true);
  assert.deepEqual(JSON.parse(getMeta('sync_state')).queue, ['ical', 'done']);
  while (sync.isSyncing()) await sync.stepSync();
  assert.equal(sync.isSyncing(), false);
});

test('page d’erreur dont le titre contient « refusé » : pas pris pour un mot de passe refusé', async () => {
  const m = await startMock({ samlStyle: 'titre' });
  try {
    freshRuntime({ ECAMPUS_URL: m.url, APP_PASSWORD: 'mdp-test' });
    const { tokenFromCredentials, SsoRefusedError } = await import('../src/sso.mjs');
    await assert.rejects(tokenFromCredentials({ username: 'etudiant', password: 'mot-de-passe-fictif' }), (e) => !(e instanceof SsoRefusedError) && /Accès refusé/.test(e.message));
    await assert.rejects(tokenFromCredentials({ username: 'etudiant', password: 'faux' }), (e) => e instanceof SsoRefusedError, 'un vrai refus du CAS est bien reconnu');
    // Le renouvellement automatique reste actif après une page de maintenance.
    const { setMeta: sm, getMeta: gm } = await import('../src/db.mjs');
    const { saveCredentials } = await import('../src/scodoc.mjs');
    await saveCredentials('etudiant', 'mot-de-passe-fictif'); sm('renew_token', '1');
    const { renewToken } = await import('../src/renew.mjs');
    const r = await renewToken();
    assert.equal(r.ok, false);
    assert.equal(gm('renew_token'), '1', 'renouvellement toujours actif');
    assert.doesNotMatch(gm('renew_error'), /désactivé/);
  } finally { m.close(); freshRuntime({ ECAMPUS_URL: mock.url, ECAMPUS_TOKEN: MOCK_TOKEN, ALLOW_LOCAL_HTTP: '1', SCODOC_URL: `${mock.url}/scodoc`, APP_PASSWORD: 'mdp-test' }); }
});

test('notes : mot de passe refusé = une seule tentative, puis arrêt jusqu’à ce que les identifiants changent', async () => {
  const { saveCredentials, syncScodoc } = await import('../src/scodoc.mjs');
  await saveCredentials('etudiant', 'ancien-mot-de-passe');
  setMeta('notes_on', '1');
  await assert.rejects(syncScodoc(), /refusé/);
  assert.match(getMeta('scodoc_error'), /Réglages, Notes/);
  const calls = mock.state.calls;
  assert.deepEqual(await syncScodoc(), { skipped: true, blocked: true });
  await syncScodoc();
  assert.equal(mock.state.calls, calls, 'plus aucune tentative sur le CAS');
  await saveCredentials('etudiant', 'mot-de-passe-fictif');
  assert.equal((await syncScodoc()).semestres, 1, 'identifiants corrigés : la synchro repart');
  assert.equal(getMeta('scodoc_error'), '');
});

test('lien iCal vers le réseau interne refusé, redirections contrôlées', async () => {
  const { checkIcal } = await import('../src/ical.mjs');
  for (const bad of ['https://192.168.1.10/x.ics', 'https://10.0.0.5/x.ics', 'https://169.254.169.254/x', 'https://[::1]/x.ics', 'https://localhost.localdomain/x.ics', 'https://serveur.local/x.ics', 'https://intranet/x.ics', 'https://172.20.0.2/x.ics', 'https://100.64.0.1/x.ics']) {
    await assert.rejects(checkIcal(bad), /réseau local|interne/, bad);
  }
  assert.match(await checkIcal(`${mock.url}/cal/redirect-ok`), /BEGIN:VCALENDAR/, 'redirection vers le flux suivie');
  await assert.rejects(checkIcal(`${mock.url}/cal/redirect-interne`), /réseau local|interne/, 'redirection vers une adresse interne refusée');
});
