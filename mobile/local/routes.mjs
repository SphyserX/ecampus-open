// API locale de l'appli Android : les routes communes (core/api.mjs) et celles qui n'existent que sur le téléphone (connexion par la
// page de l'université, fichiers hors ligne, dépôt préparé). Aucune ne lit le réseau pour répondre, sauf la connexion ; la synchro
// tourne à part et met la base à jour.
import { Hono } from 'hono';
import { rt } from '../../core/runtime.mjs';
import { getMeta, setMeta } from '../../core/db.mjs';
import { mountCore, err, body } from '../../core/api.mjs';
import { runSync } from '../../core/sync.mjs';
import { depositRoute } from '../../core/deposit.mjs';
import { clearScodoc } from '../../core/scodoc.mjs';
import { fetchFile, courseState, startCourse, deleteFiles, usage, setWifiOnly, OfflineError } from './offline.mjs';
import { planReminders } from './reminders.mjs';
import { getDeposit, addFiles, removeFile, setKeep, cancelDeposit, checkDeposit, sendDeposit, resumeInterrupted, pendingIds } from './deposit.mjs';
import { connect } from './auth.mjs';
import { credentialsState, notesAvailable } from './scodoc.mjs';
import { exportNotes, importNotes } from './notes.mjs';
import { VERSION } from './version.mjs';

// Ce que l'appli Android ajoute à la vue d'ensemble.
export async function overview() {
  const pending = new Set(await pendingIds());
  return {
    version: VERSION,
    setup: {
      creds: await credentialsState(),
      // Identifiants gardés, et un bulletin déjà lu ou aucune lecture ratée (le site des bulletins est celui de l'IUT de Vélizy :
      // pour un étudiant d'ailleurs, la première lecture échoue).
      notes: await notesAvailable(),
    },
    sync: { background: Number(await getMeta('bg_sync_finished')) || null },
    assignment: (id) => ({ pending: pending.has(id) }),
  };
}

export function createApi() {
  const app = new Hono();

  app.post('/api/token/login', async (c) => {
    try {
      const r = await connect({ keep: !!(await body(c)).keep });
      if (r.cancelled) return err(c, 400, 'Connexion annulée.');
      runSync('connexion').catch(() => {});
      return c.json({ ok: true });
    } catch (e) { return err(c, 400, e.message); }
  });

  // Canal de mise à jour, « stable » ou « dev ». En base et non dans localStorage, que la WebView écrit en différé : un choix
  // suivi d'une fermeture immédiate de l'appli serait perdu.
  app.get('/api/update/channel', async (c) => c.json({ channel: (await getMeta('update_channel')) === 'dev' ? 'dev' : 'stable' }));
  app.put('/api/update/channel', async (c) => {
    const { channel } = await body(c);
    if (channel !== 'stable' && channel !== 'dev') return err(c, 400, 'Canal de mise à jour inconnu.');
    await setMeta('update_channel', channel);
    return c.json({ channel });
  });

  // Déconnexion : jeton effacé, puis toutes les tables vidées (rien de l'utilisateur ne reste sur le téléphone, sauf le canal de
  // mise à jour, qui suit la version installée).
  app.post('/api/auth/logout', async (c) => {
    await rt.net.clearToken();
    await rt.net.forgetCredentials().catch(() => {});
    await deleteFiles().catch(() => {});
    for (const id of await pendingIds()) await cancelDeposit(id).catch(() => {});
    await rt.db.tx(function* (t) {
      for (const table of ['submissions', 'notes', 'assignments', 'course_contents', 'calendar_events', 'announcements',
        'notifications', 'timetable', 'course_alias', 'notif_log', 'offline_files', 'courses', 'scodoc', 'quizzes', 'done_marks']) yield t.exec(`DELETE FROM ${table}`);
      yield t.exec("DELETE FROM meta WHERE key NOT IN ('schema_version', 'schema_family', 'update_channel') AND key NOT LIKE 'broadcast_%'");
    });
    return c.json({ ok: true });
  });

  // Oublie identifiant et mot de passe (natif) et le bulletin rangé ; la connexion eCampus reste.
  app.delete('/api/credentials', async (c) => {
    await rt.net.forgetCredentials();
    await clearScodoc();
    return c.json({ ok: true });
  });

  mountCore(app);

  // ---- Fichiers hors ligne ----
  // Rend le chemin local d'un fichier, après l'avoir téléchargé si besoin (l'écran l'ouvre ensuite avec l'appli adaptée).
  app.post('/api/files/fetch', async (c) => {
    const b = await body(c);
    try { return c.json({ ok: true, ...(await fetchFile(String(b.u ?? ''), { force: b.force === true })) }); } catch (e) {
      return c.json({ error: e instanceof OfflineError ? e.message : 'Téléchargement impossible pour le moment.', code: e.code ?? null }, e.code === 'metered' ? 409 : 400);
    }
  });
  app.get('/api/files/course/:id', async (c) => c.json(await courseState(Number(c.req.param('id')))));
  app.post('/api/files/course/:id', async (c) => c.json({ started: startCourse(Number(c.req.param('id')), { force: (await body(c)).force === true }) }));
  app.delete('/api/files/course/:id', async (c) => c.json({ deleted: await deleteFiles(Number(c.req.param('id'))) }));
  app.delete('/api/files', async (c) => c.json({ deleted: await deleteFiles() }));
  app.get('/api/files/usage', async (c) => c.json(await usage()));
  app.put('/api/files/settings', async (c) => { await setWifiOnly((await body(c)).wifiOnly !== false); return c.json(await usage()); });

  // ---- Dépôt (préparé sur le téléphone, envoyé seulement sur demande) ----
  app.get('/api/assignments/:id/deposit', depositRoute((id) => getDeposit(id)));
  app.post('/api/assignments/:id/deposit/files', depositRoute(async (id, c) => addFiles(id, (await body(c)).files ?? [])));
  app.delete('/api/assignments/:id/deposit/files/:fid', depositRoute((id, c) => removeFile(id, Number(c.req.param('fid')))));
  app.put('/api/assignments/:id/deposit', depositRoute(async (id, c) => setKeep(id, (await body(c)).keep)));
  app.delete('/api/assignments/:id/deposit', depositRoute((id) => cancelDeposit(id)));
  app.post('/api/assignments/:id/deposit/check', depositRoute((id) => checkDeposit(id)));
  app.post('/api/assignments/:id/deposit/send', depositRoute(async (id, c) => sendDeposit(id, { seen: (await body(c)).seen })));
  app.post('/api/assignments/:id/deposit/resume', depositRoute((id) => resumeInterrupted(id)));

  app.get('/api/reminders', async (c) => c.json(await planReminders()));

  // ---- Notes perso : export et import JSON ----
  app.get('/api/notes/export', async (c) => c.json(await exportNotes()));
  app.post('/api/notes/import', async (c) => {
    try { return c.json(await importNotes(await c.req.json())); } catch (e) { return err(c, 400, e instanceof SyntaxError ? 'Fichier illisible (JSON attendu).' : e.message); }
  });

  app.notFound((c) => err(c, 404, 'route inconnue'));
  app.onError((e, c) => err(c, 500, e.message));
  return app;
}
