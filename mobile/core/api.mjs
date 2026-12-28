// Couche locale : mêmes routes et mêmes formats JSON que le serveur d'ecampus-open, servies dans l'appli à partir de la base.
// Aucune route ne lit le réseau pour répondre, sauf la connexion ; la synchro tourne à part et met la base à jour.
import { Hono } from 'hono';
import { rt } from './runtime.mjs';
import { getMeta, setMeta } from './db.mjs';
import { call, siteUrl, hasToken } from './moodle.mjs';
import { startSync, isSyncing, lastSync } from './sync.mjs';
import { cleanHtml, withProxy, webUrl } from './html.mjs';
import { courseLabel, courseLabels, defaultName, hasAlias } from './names.mjs';
import { isMine, myGroups } from './groups.mjs';
import { upcomingExams, icalUrl, normalizeIcalUrl, checkIcal, syncTimetable, EXAM_TYPES } from './ical.mjs';
import { annotate, offlineRows, knownFiles, fetchFile, courseState, startCourse, deleteFiles, usage, setWifiOnly, OfflineError } from './offline.mjs';
import { exportNotes, importNotes } from './notes.mjs';
import { getPrefs, setPrefs, PRESETS, planReminders, refreshReminders } from './reminders.mjs';
import { getDeposit, addFiles, removeFile, setKeep, cancelDeposit, checkDeposit, sendDeposit, resumeInterrupted, finalize, pendingIds, DepositError } from './deposit.mjs';
import { connect } from './auth.mjs';
import { activeMessages, dismissMessage } from './messages.mjs';
import { syncScodoc, scodocStatus, semesters, bulletin, clearScodoc, credentialsState, notesAvailable, newCount, markSeen } from './scodoc.mjs';

export const VERSION = '0.9.0';
const nowSec = () => Math.floor(Date.now() / 1000);
const err = (c, status, error) => c.json({ error }, status);
const body = async (c) => { try { return (await c.req.json()) ?? {}; } catch { return {}; } };

const cmidOf = (url) => Number(url?.match(/[?&]id=(\d+)/)?.[1]) || null;
// État d'un devoir listé dans un cours ou dans l'agenda, d'après sa ligne { duedate, status }.
function stateOfRow(r, now) {
  if (!r || r.status == null) return { state: null, duedate: r?.duedate ?? null };
  const late = r.duedate && r.duedate < now;
  return { state: r.status === 'submitted' ? 'rendu' : late ? 'retard' : r.status === 'draft' ? 'brouillon' : 'non_rendu', duedate: r.duedate };
}
// Mes devoirs par numéro de module (cmid), avec l'état de leur remise : une seule requête pour toute une liste.
const myAssignmentsByCmid = async () => new Map((await rt.db.all('SELECT a.id, a.cmid, a.duedate, s.status FROM assignments a LEFT JOIN submissions s ON s.assign_id = a.id WHERE a.mine = 1')).map((r) => [r.cmid, r]));

// État affiché : non rendu, brouillon, soumis, en retard.
export function stateOf(a, now) {
  const sub = a.sub_status;
  if (sub === 'submitted') return 'rendu';
  if (sub === 'draft') return a.duedate && a.duedate < now ? 'retard' : 'brouillon';
  return a.duedate && a.duedate < now ? 'retard' : 'non_rendu';
}

export { connect };

export function createApi() {
  const app = new Hono();


  app.post('/api/token/login', async (c) => {
    try {
      const r = await connect({ keep: !!(await body(c)).keep });
      if (r.cancelled) return err(c, 400, 'Connexion annulée.');
      startSync('connexion');
      return c.json({ ok: true });
    } catch (e) { return err(c, 400, e.message); }
  });

  // Déconnexion : jeton effacé, puis toutes les tables vidées (rien de l'utilisateur ne reste sur le téléphone).
  app.post('/api/auth/logout', async (c) => {
    await rt.net.clearToken();
    await rt.net.forgetCredentials().catch(() => {});
    await deleteFiles().catch(() => {});
    for (const id of await pendingIds()) await cancelDeposit(id).catch(() => {});
    await rt.db.tx(async (t) => {
      for (const table of ['submissions', 'notes', 'assignments', 'course_contents', 'calendar_events', 'announcements',
        'notifications', 'timetable', 'course_alias', 'notif_log', 'offline_files', 'courses', 'scodoc']) await t.exec(`DELETE FROM ${table}`);
      await t.exec("DELETE FROM meta WHERE key != 'schema_version' AND key NOT LIKE 'broadcast_%'");
    });
    return c.json({ ok: true });
  });

  // Notes : bulletin ScoDoc rangé en base ; ?sem= choisit un autre semestre que le plus récent.
  app.get('/api/grades', async (c) => c.json({ status: await scodocStatus(), semesters: await semesters(), bulletin: await bulletin(c.req.query('sem')) }));

  // Relecture du bulletin tout de suite (tirer pour actualiser) ; l'erreur éventuelle est rendue en français.
  app.post('/api/grades/sync', async (c) => {
    try { await syncScodoc(); return c.json({ ok: true }); } catch (e) { return err(c, 502, e.message); }
  });

  // Notes affichées à l'écran : plus rien de « nouveau » (pastille de l'onglet retirée).
  app.post('/api/grades/seen', async (c) => { await markSeen(); return c.json({ ok: true }); });

  // Oublie identifiant et mot de passe (natif) et le bulletin rangé ; la connexion eCampus reste.
  app.delete('/api/credentials', async (c) => {
    await rt.net.forgetCredentials();
    await clearScodoc();
    return c.json({ ok: true });
  });

  app.get('/api/overview', async (c) => {
    const now = nowSec();
    const rows = await rt.db.all(`SELECT a.id, a.name, a.duedate, a.course_id, a.direct, s.status AS sub_status, s.modified, s.files_json
      FROM assignments a LEFT JOIN submissions s ON s.assign_id = a.id
      WHERE a.mine = 1 AND (a.duedate IS NULL OR a.duedate > ? - 30*86400 OR s.status IS NOT NULL AND s.status != 'submitted')
      ORDER BY a.duedate IS NULL, a.duedate`, now);
    const pending = new Set(await pendingIds());
    const label = await courseLabels();
    const courses = (await rt.db.all('SELECT id, fullname, shortname FROM courses ORDER BY fullname')).map((x) => ({ ...x, name: label(x.id, x.fullname) }));
    return c.json({
      now,
      version: VERSION,
      messages: await activeMessages(now),
      // Champs du format d'ecampus-open sans équivalent ici (mise à jour du serveur, auto-mise à jour) :
      // toujours vides, gardés pour que les deux versions partagent le même format.
      update: null,
      selfUpdate: null,
      setup: {
        tokenSet: await hasToken(), site: siteUrl(), ical: !!(await icalUrl()), icalError: (await getMeta('ical_error')) || null,
        icalEvents: (await rt.db.get('SELECT COUNT(*) n FROM timetable')).n,
        creds: await credentialsState(),
        // Onglet Notes : identifiants gardés, et un bulletin déjà lu ou aucune lecture ratée (le site des bulletins est
        // celui de l'IUT de Vélizy : pour un étudiant d'ailleurs, la première lecture échoue et l'onglet reste caché).
        notes: await notesAvailable(),
        notesNew: await newCount(),
      },
      sync: { ...(await lastSync()), running: await isSyncing(), background: Number(await getMeta('bg_sync_finished')) || null },
      courses,
      assignments: rows.map((r) => ({
        id: r.id, name: r.name, duedate: r.duedate, courseId: r.course_id, direct: !!r.direct,
        state: stateOf(r, now), filesCount: JSON.parse(r.files_json || '[]').length, modified: r.modified,
        pending: pending.has(r.id),
      })),
      exams: (await upcomingExams(now)).map((e) => ({
        id: `ex-${e.uid}`, kind: e.kind, name: e.courseId ? label(e.courseId, e.courseFull) : e.title, title: e.title, code: e.code,
        courseId: e.courseId, start: e.start, end: e.end, location: e.location,
      })),
    });
  });

  app.get('/api/assignments/:id', async (c) => {
    const now = nowSec();
    const a = await rt.db.get(`SELECT a.*, c.fullname AS course, s.status AS sub_status, s.can_edit, s.modified, s.files_json, s.onlinetext, n.body AS note
      FROM assignments a JOIN courses c ON c.id = a.course_id LEFT JOIN submissions s ON s.assign_id = a.id LEFT JOIN notes n ON n.assign_id = a.id
      WHERE a.id = ?`, Number(c.req.param('id')));
    if (!a) return err(c, 404, 'devoir inconnu');
    const rows = await offlineRows(), known = await knownFiles();
    return c.json({
      id: a.id, name: a.name, course: await courseLabel(a.course_id, a.course), courseId: a.course_id, state: stateOf(a, now),
      allowfrom: a.allowfrom, duedate: a.duedate, cutoff: a.cutoff, direct: !!a.direct,
      requiresStatement: !!a.requires_statement, ecampusUrl: `${siteUrl()}/mod/assign/view.php?id=${a.cmid}`,
      intro: cleanHtml(a.intro_html), attachments: annotate(withProxy(JSON.parse(a.attachments_json)), rows, known),
      rules: { maxFiles: a.max_files, maxBytes: a.max_bytes, fileTypes: a.filetypes, files: !!a.file_enabled, text: !!a.text_enabled },
      // canEdit : null tant que l'état du dépôt n'a pas été relu sur eCampus (il l'est juste avant tout envoi).
      submission: { status: a.sub_status ?? null, canEdit: a.can_edit == null ? null : !!a.can_edit, modified: a.modified, files: annotate(withProxy(JSON.parse(a.files_json || '[]')), rows, known), text: a.onlinetext ? cleanHtml(a.onlinetext) : null },
      note: a.note ?? '',
    });
  });

  app.put('/api/assignments/:id/note', async (c) => {
    const text = String((await body(c)).body ?? '').slice(0, 20000);
    await rt.db.run(`INSERT INTO notes(assign_id, body, updated_at) VALUES(?,?,?)
      ON CONFLICT(assign_id) DO UPDATE SET body=excluded.body, updated_at=excluded.updated_at`, Number(c.req.param('id')), text, nowSec());
    return c.json({ ok: true });
  });

  // La synchro tourne en tâche de fond : la réponse part tout de suite.
  app.post('/api/sync', async (c) => { const p = await startSync('bouton'); return c.json({ started: !!p }); });

  app.get('/api/courses', async (c) => {
    const rows = await rt.db.all('SELECT c.id, c.fullname, cc.json FROM courses c LEFT JOIN course_contents cc ON cc.course_id = c.id ORDER BY c.fullname');
    const g = await myGroups(rt.db);
    const label = await courseLabels();
    return c.json(rows.map((r) => {
      const mods = JSON.parse(r.json || '[]').flatMap((s) => s.modules).filter((m) => isMine(m.name, g));
      return {
        id: r.id, name: label(r.id, r.fullname), original: defaultName(r.fullname), renamed: label.renamed(r.id), code: r.fullname.match(/\(([^)]+)\)$/)?.[1] ?? '',
        files: mods.reduce((n, m) => n + m.files.length, 0), activities: mods.filter((m) => m.modname === 'assign').length,
      };
    }));
  });

  // Renommer une matière (nom vide : retour au nom d'eCampus).
  app.put('/api/courses/:id/alias', async (c) => {
    const id = Number(c.req.param('id'));
    const row = await rt.db.get('SELECT fullname FROM courses WHERE id = ?', id);
    if (!row) return err(c, 404, 'cours inconnu');
    const alias = String((await body(c)).alias ?? '').replace(/\s+/g, ' ').trim().slice(0, 60);
    if (alias) await rt.db.run('INSERT INTO course_alias(course_id, alias) VALUES(?,?) ON CONFLICT(course_id) DO UPDATE SET alias = excluded.alias', id, alias);
    else await rt.db.run('DELETE FROM course_alias WHERE course_id = ?', id);
    return c.json({ ok: true, name: await courseLabel(id, row.fullname) });
  });

  app.get('/api/courses/:id', async (c) => {
    const row = await rt.db.get('SELECT c.id, c.fullname, cc.json FROM courses c LEFT JOIN course_contents cc ON cc.course_id = c.id WHERE c.id = ?', Number(c.req.param('id')));
    if (!row) return err(c, 404, 'cours inconnu');
    const g = await myGroups(rt.db);
    const now = nowSec();
    const rows = await offlineRows(), known = await knownFiles();
    const mine = await myAssignmentsByCmid();
    const sections = JSON.parse(row.json || '[]').map((s) => ({
      id: s.id, name: s.name, summary: cleanHtml(s.summary),
      modules: s.modules.filter((m) => isMine(m.name, g)).map((m) => {
        const a = m.modname === 'assign' ? mine.get(m.id) : null;
        return {
          id: m.id, name: m.name, modname: m.modname, badge: m.badge, href: webUrl(m.href),
          desc: cleanHtml(m.desc), files: annotate(withProxy(m.files), rows, known),
          // Un devoir ouvre notre page de devoir ; les autres activités ouvrent eCampus.
          assignmentId: a?.id ?? null, ...(m.modname === 'assign' ? stateOfRow(a, now) : {}), ecampusUrl: webUrl(m.url),
        };
      }),
    }));
    return c.json({ id: row.id, name: await courseLabel(row.id, row.fullname), original: defaultName(row.fullname), renamed: await hasAlias(row.id), code: row.fullname.match(/\(([^)]+)\)$/)?.[1] ?? '', ecampusUrl: `${siteUrl()}/course/view.php?id=${row.id}`, sections });
  });

  app.get('/api/calendar', async (c) => {
    const edt = (await rt.db.all('SELECT * FROM timetable ORDER BY start')).map((e) => ({
      id: `edt-${e.uid}`, kind: 'edt', start: e.start, end: e.end, name: e.title, code: e.code, type: e.type, exam: EXAM_TYPES.includes(e.type), location: e.location, teacher: e.teacher, group: e.grp,
    }));
    const rows = await rt.db.all('SELECT e.*, c.fullname FROM calendar_events e LEFT JOIN courses c ON c.id = e.course_id ORDER BY e.timestart');
    const g = await myGroups(rt.db);
    const now = nowSec();
    const label = await courseLabels();
    const mine = await myAssignmentsByCmid();
    // Devoirs connus mais classés hors de mes groupes : leurs échéances ne sont pas les miennes.
    const others = new Set((await rt.db.all('SELECT cmid FROM assignments WHERE mine = 0')).map((r) => r.cmid));
    const tasks = rows.filter((e) => isMine(e.name, g) && !(e.module === 'assign' && others.has(cmidOf(e.url)))).map((e) => {
      const a = e.module === 'assign' ? mine.get(cmidOf(e.url)) : null;
      const assignmentId = a?.id ?? null;
      // « En retard » = échéance passée d'un de mes devoirs, pas rendu d'après l'état réel du dépôt (pas le drapeau de
      // Moodle). Une échéance dont l'appli ne connaît pas le devoir (autre activité, cours terminé) n'est jamais en retard.
      const done = a?.status === 'submitted';
      return {
        id: e.id, start: e.timestart, kind: e.kind, overdue: e.kind === 'due' && !!a && !done && e.timestart < now, done, module: e.module,
        name: e.kind === 'due' ? e.name.replace(/ doit être rendu$/, '') : e.name,
        courseId: e.course_id, course: label(e.course_id, e.fullname), url: webUrl(e.url), assignmentId, state: stateOfRow(a, now).state,
      };
    });
    return c.json([...edt, ...tasks].sort((a, b) => a.start - b.start));
  });

  app.get('/api/news', async (c) => {
    const g = await myGroups(rt.db);
    const label = await courseLabels();
    const mine = await myAssignmentsByCmid();
    const announcements = (await rt.db.all('SELECT a.*, c.fullname FROM announcements a LEFT JOIN courses c ON c.id = a.course_id ORDER BY a.created DESC LIMIT 40'))
      .filter((a) => isMine(a.subject, g)).map((a) => ({ id: a.id, subject: a.subject, message: cleanHtml(a.message), author: a.author, created: a.created, courseId: a.course_id, course: label(a.course_id, a.fullname) }));
    const notifications = (await rt.db.all('SELECT * FROM notifications ORDER BY created DESC')).filter((n) => isMine(n.subject, g)).map((n) => ({
      id: n.id, subject: n.subject, created: n.created, read: !!n.is_read,
      assignmentId: /\/mod\/assign\//.test(n.url ?? '') ? (mine.get(cmidOf(n.url))?.id ?? null) : null, url: webUrl(n.url),
    }));
    return c.json({ announcements, notifications });
  });

  // Lien iCal de l'emploi du temps (vide : retire le lien et vide l'emploi du temps). Vérifié avant d'être gardé.
  app.put('/api/settings/ical', async (c) => {
    const raw = normalizeIcalUrl((await body(c)).url);
    if (!raw) {
      await setMeta('ical_url', ''); await setMeta('ical_error', '');
      await rt.db.exec('DELETE FROM timetable');
      return c.json({ ok: true, configured: false });
    }
    let u;
    try { u = new URL(raw); } catch { return err(c, 400, 'Adresse invalide.'); }
    if (!['https:', ...(rt.env.ALLOW_HTTP_ICAL === '1' ? ['http:'] : [])].includes(u.protocol) || raw.length > 2000) return err(c, 400, 'Le lien doit commencer par https:// (ou webcals://).');
    try { await checkIcal(raw); } catch (e) { return err(c, 400, e.message); }
    await setMeta('ical_url', raw);
    syncTimetable().catch(() => {}).finally(() => rt.onSync?.('fin'));
    return c.json({ ok: true, configured: true });
  });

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
  const dep = (fn) => async (c) => {
    try { return c.json(await fn(Number(c.req.param('id')), c)); } catch (e) {
      if (e instanceof DepositError) return c.json({ error: e.message, conflict: e.conflict ?? false, check: e.check ?? null }, e.status);
      return err(c, 500, e.message);
    }
  };
  app.get('/api/assignments/:id/deposit', dep((id) => getDeposit(id)));
  app.post('/api/assignments/:id/deposit/files', dep(async (id, c) => addFiles(id, (await body(c)).files ?? [])));
  app.delete('/api/assignments/:id/deposit/files/:fid', dep((id, c) => removeFile(id, Number(c.req.param('fid')))));
  app.put('/api/assignments/:id/deposit', dep(async (id, c) => setKeep(id, (await body(c)).keep)));
  app.delete('/api/assignments/:id/deposit', dep((id) => cancelDeposit(id)));
  app.post('/api/assignments/:id/deposit/check', dep((id) => checkDeposit(id)));
  app.post('/api/assignments/:id/deposit/send', dep(async (id, c) => sendDeposit(id, { seen: (await body(c)).seen })));
  app.post('/api/assignments/:id/deposit/resume', dep((id) => resumeInterrupted(id)));
  app.post('/api/assignments/:id/finalize', dep(async (id, c) => finalize(id, (await body(c)).acceptStatement)));

  // ---- Rappels ----
  app.get('/api/notif-prefs', async (c) => c.json({ ...(await getPrefs()), presets: PRESETS }));
  app.put('/api/notif-prefs', async (c) => {
    try { const p = await setPrefs(await body(c)); await refreshReminders().catch(() => {}); return c.json({ ...p, presets: PRESETS }); } catch (e) { return err(c, 400, e.message); }
  });
  // Message de l'auteur masqué : il ne revient plus.
  app.post('/api/messages/:id/dismiss', async (c) => ((await dismissMessage(c.req.param('id'))) ? c.json({ ok: true }) : err(c, 400, 'message inconnu')));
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
