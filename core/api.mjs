// Routes communes au web et au mobile : écrans lus dans la base, réglages, synchro demandée. Le serveur les monte derrière son mot de
// passe (server/app.mjs) ; l'appli Android les sert elle-même (mobile/local/routes.mjs). Aucune ne lit le réseau pour répondre, sauf
// la vérification d'un lien d'emploi du temps, la relecture du bulletin et la répartition des notes d'une évaluation. Une route propre à une plateforme se déclare dans sa couche, pas ici.
import { rt } from './runtime.mjs';
import { getMeta, setMeta } from './db.mjs';
import { siteUrl, hasToken } from './moodle.mjs';
import { startSync, requestTasks, isSyncing, lastSync } from './sync.mjs';
import { cleanHtml, withProxy, webUrl } from './html.mjs';
import { courseLabel, courseLabels, defaultName, hasAlias, cleanAlias } from './names.mjs';
import { exportNotes, importNotes } from './notes.mjs';
import { searchIndex } from './search.mjs';
import { isMine, myGroups } from './groups.mjs';
import { upcomingExams, icalUrl, normalizeIcalUrl, checkIcal, syncTimetable, EXAM_TYPES } from './ical.mjs';
import { getPrefs, setPrefs, PRESETS } from './reminders.mjs';
import { finalize, depositRoute, hasText } from './deposit.mjs';
import { activeMessages, dismissMessage } from './messages.mjs';
import { myAssignments, stateOf, isOpen, dueSql, OLD } from './assignments.mjs';
import { myQuizzes, cmidOf } from './quizzes.mjs';
import { setDone, isKind } from './done.mjs';
import { myPersonal, isShown, addPersonal, editPersonal, deletePersonal } from './personal.mjs';
import { syncScodoc, semesters, bulletin, newCount, markSeen, gradeSpread } from './scodoc.mjs';

const nowSec = () => Math.floor(Date.now() / 1000);
export const err = (c, status, error) => c.json({ error }, status);
export const body = async (c) => { try { return (await c.req.json()) ?? {}; } catch { return {}; } };

// Mes devoirs par numéro de module (cmid) : une seule requête pour toute une liste.
const byCmid = (list) => new Map(list.map((a) => [a.cmid, a]));
// État d'un devoir cité dans un cours ou dans l'agenda ; null tant que sa remise n'a jamais été lue.
const stateShown = (a) => (!a || a.status == null && a.state !== 'fait' ? null : a.state);

// Ce qui se rappelle a changé : sur Android, les rappels programmés sont refaits tout de suite.
const replan = async () => { await rt.hooks.prefsChanged?.().catch(() => {}); };

// Fichiers d'une réponse : adresses passées par le relais, puis complétées par la plateforme (état hors ligne sur Android).
async function filesFor() {
  const view = await rt.fileView();
  return (files) => view(withProxy(files), files);
}

// Emploi du temps relu après un changement de lien. Sur le web, par la file de la synchro (appels sortants comptés) ; sur Android,
// ou sans compte eCampus, tout de suite et sans attendre la fin.
async function relire() {
  if (rt.options.queueTasks && (await requestTasks('ical', ['ical']))) rt.kick();
  else syncTimetable().catch(() => {}).finally(() => rt.onSync('fin'));
}

// `app` : application Hono où monter les routes, après ses protections.
export function mountCore(app) {
  // Notes : bulletin ScoDoc rangé en base ; ?sem= choisit un autre semestre que le plus récent.
  app.get('/api/grades', async (c) => c.json({ status: await rt.bulletin.status(), semesters: await semesters(), bulletin: await bulletin(c.req.query('sem')) }));

  // Relecture du bulletin tout de suite (tirer pour actualiser) ; l'erreur éventuelle est rendue en français.
  app.post('/api/grades/sync', async (c) => {
    try { await syncScodoc(); return c.json({ ok: true }); } catch (e) { return err(c, 502, e.message); }
  });

  // Répartition des notes de la promo à une évaluation : totaux par tranche d'un point, jamais la liste des notes.
  app.get('/api/grades/spread/:id', async (c) => {
    try { const r = await gradeSpread(c.req.param('id')); return r ? c.json(r) : err(c, 404, 'Évaluation introuvable dans ton bulletin.'); } catch (e) { return err(c, 502, e.message); }
  });

  // Notes affichées à l'écran : plus rien de « nouveau » (pastille de l'onglet retirée).
  app.post('/api/grades/seen', async (c) => { await markSeen(); return c.json({ ok: true }); });

  app.get('/api/overview', async (c) => {
    const now = nowSec();
    // Rendus et faits : ceux des 30 derniers jours. Un retard reste tant qu'il est à montrer (core/assignments.mjs).
    const rows = (await myAssignments(now)).filter((a) => a.listed && (a.pending || !a.duedate || a.duedate > now - OLD || a.status != null && isOpen(a.state)))
      .sort((a, b) => (a.duedate ?? Infinity) - (b.duedate ?? Infinity) || a.id - b.id);
    const extra = await rt.overview(now);
    const label = await courseLabels();
    const courses = (await rt.db.all('SELECT id, fullname, shortname FROM courses ORDER BY fullname')).map((x) => ({ ...x, name: label(x.id, x.fullname) }));
    return c.json({
      now,
      messages: await activeMessages(now),
      update: null, selfUpdate: null,
      ...extra,
      setup: {
        tokenSet: await hasToken(), site: siteUrl(), ical: !!(await icalUrl()), icalError: (await getMeta('ical_error')) || null,
        icalEvents: (await rt.db.get('SELECT COUNT(*) n FROM timetable')).n,
        notesNew: await newCount(),
        ...extra.setup,
      },
      sync: { ...(await lastSync()), running: await isSyncing(), ...extra.sync },
      courses,
      assignments: rows.map((r) => ({
        id: r.id, name: r.name, duedate: r.duedate, courseId: r.course_id, direct: !!r.direct,
        state: r.state, old: r.old, filesCount: JSON.parse(r.files_json || '[]').length, modified: r.modified, grade: r.grade,
        ...extra.assignment?.(r.id),
      })),
      // Tests qui ferment bientôt (core/quizzes.mjs) ; ref : numéro à donner à /api/done/quiz.
      quizzes: (await myQuizzes(now)).map((q) => ({ id: `quiz-${q.cmid}`, ref: q.cmid, name: q.name, duedate: q.closes, courseId: q.course_id, state: q.state, url: webUrl(q.url) })),
      // Tâches personnelles (core/personal.mjs) ; ref : numéro à donner à /api/done/perso et /api/tasks.
      personal: (await myPersonal(now)).filter((t) => isShown(t, now)).map((t) => ({ id: `p-${t.id}`, ref: t.id, name: t.title, duedate: t.duedate, courseId: t.course_id, state: t.state, old: t.old })),
      exams: (await upcomingExams(now)).map((e) => ({
        id: `ex-${e.uid}`, kind: e.kind, name: e.courseId ? label(e.courseId, e.courseFull) : e.title, title: e.title, code: e.code,
        courseId: e.courseId, start: e.start, end: e.end, location: e.location,
      })),
    });
  });

  app.get('/api/assignments/:id', async (c) => {
    const now = nowSec();
    const a = await rt.db.get(`SELECT a.*, a.duedate AS base_due, ${dueSql('a')} AS duedate, m.done_at, c.fullname AS course, s.status, s.can_edit, s.modified, s.files_json, s.onlinetext, s.feedback_json, n.body AS note
      FROM assignments a JOIN courses c ON c.id = a.course_id LEFT JOIN submissions s ON s.assign_id = a.id LEFT JOIN notes n ON n.assign_id = a.id
        LEFT JOIN done_marks m ON m.kind = 'assign' AND m.ref = a.id
      WHERE a.id = ?`, Number(c.req.param('id')));
    if (!a) return err(c, 404, 'devoir inconnu');
    const files = await filesFor();
    const fb = JSON.parse(a.feedback_json || 'null');
    return c.json({
      id: a.id, name: a.name, course: await courseLabel(a.course_id, a.course), courseId: a.course_id, state: stateOf(a, now),
      // duedate : échéance effective ; dueBefore : celle d'avant la prolongation, qui repousse aussi la date limite de dépôt.
      allowfrom: a.allowfrom, duedate: a.duedate, dueBefore: a.duedate !== a.base_due ? a.base_due : null, cutoff: a.cutoff && Math.max(a.cutoff, a.extension ?? 0), direct: !!a.direct,
      gone: !!a.gone_at,
      requiresStatement: !!a.requires_statement, ecampusUrl: `${siteUrl()}/mod/assign/view.php?id=${a.cmid}`,
      intro: cleanHtml(a.intro_html), attachments: files(JSON.parse(a.attachments_json)),
      rules: { maxFiles: a.max_files, maxBytes: a.max_bytes, fileTypes: a.filetypes, files: !!a.file_enabled, text: !!a.text_enabled },
      // canEdit : null tant que l'état du dépôt n'a pas été relu sur eCampus (il l'est juste avant tout envoi).
      submission: { status: a.status ?? null, canEdit: a.can_edit == null ? null : !!a.can_edit, modified: a.modified, files: files(JSON.parse(a.files_json || '[]')), text: hasText(a.onlinetext) ? cleanHtml(a.onlinetext) : null },
      // Retour du professeur, null tant que le devoir n'est ni noté ni commenté.
      feedback: fb && { grade: fb.grade, date: fb.date, comment: fb.comment ? cleanHtml(fb.comment) : null, files: files(fb.files) },
      note: a.note ?? '',
    });
  });

  app.put('/api/assignments/:id/note', async (c) => {
    const text = String((await body(c)).body ?? '').slice(0, 20000);
    await rt.db.run(`INSERT INTO notes(assign_id, body, updated_at) VALUES(?,?,?)
      ON CONFLICT(assign_id) DO UPDATE SET body=excluded.body, updated_at=excluded.updated_at`, Number(c.req.param('id')), text, nowSec());
    return c.json({ ok: true });
  });

  // Notes perso et noms de matières : export et import JSON.
  app.get('/api/notes/export', async (c) => c.json(await exportNotes()));
  app.post('/api/notes/import', async (c) => {
    let data;
    try { data = await c.req.json(); } catch { return err(c, 400, 'Fichier illisible (JSON attendu).'); }
    let r;
    try { r = await importNotes(data); } catch (e) { return err(c, 400, e.message); }
    await replan();
    return c.json(r);
  });

  // ---- Tâches personnelles ---- { title, date, time, courseId, uid } ; rien n'est envoyé à eCampus.
  app.post('/api/tasks', async (c) => {
    let id;
    try { id = await addPersonal(await body(c)); } catch (e) { return err(c, 400, e.message); }
    await replan();
    return c.json({ ok: true, id });
  });
  app.put('/api/tasks/:id', async (c) => {
    let found;
    try { found = await editPersonal(Number(c.req.param('id')), await body(c)); } catch (e) { return err(c, 400, e.message); }
    if (!found) return err(c, 404, 'Cette tâche n\'existe plus.');
    await replan();
    return c.json({ ok: true });
  });
  app.delete('/api/tasks/:id', async (c) => {
    if (!(await deletePersonal(Number(c.req.param('id'))))) return err(c, 404, 'Cette tâche n\'existe plus.');
    await replan();
    return c.json({ ok: true });
  });

  // « Marquer comme fait » ou annuler : { done: true | false }. Rien n'est envoyé à eCampus.
  app.put('/api/done/:kind/:ref', async (c) => {
    const kind = c.req.param('kind'), { done } = await body(c);
    if (!isKind(kind) || typeof done !== 'boolean') return err(c, 400, 'demande invalide');
    if (!(await setDone(kind, Number(c.req.param('ref')), done))) return err(c, 404, 'élément inconnu');
    await replan();
    return c.json({ ok: true, done });
  });

  // La synchro tourne en tâche de fond : la réponse part tout de suite.
  app.post('/api/sync', async (c) => {
    const started = (await startSync('bouton')) || (await isSyncing());
    if (started) rt.kick();
    return c.json({ started });
  });
  app.post('/api/assignments/:id/finalize', depositRoute(async (id, c) => finalize(id, (await body(c)).acceptStatement)));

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
    const alias = cleanAlias(String((await body(c)).alias ?? ''));
    if (alias) await rt.db.run('INSERT INTO course_alias(course_id, alias) VALUES(?,?) ON CONFLICT(course_id) DO UPDATE SET alias = excluded.alias', id, alias);
    else await rt.db.run('DELETE FROM course_alias WHERE course_id = ?', id);
    return c.json({ ok: true, name: await courseLabel(id, row.fullname) });
  });

  app.get('/api/courses/:id', async (c) => {
    const row = await rt.db.get('SELECT c.id, c.fullname, cc.json FROM courses c LEFT JOIN course_contents cc ON cc.course_id = c.id WHERE c.id = ?', Number(c.req.param('id')));
    if (!row) return err(c, 404, 'cours inconnu');
    const g = await myGroups(rt.db);
    const now = nowSec();
    const files = await filesFor();
    const mine = byCmid(await myAssignments(now));
    const sections = JSON.parse(row.json || '[]').map((s) => ({
      id: s.id, name: s.name, summary: cleanHtml(s.summary),
      modules: s.modules.filter((m) => isMine(m.name, g)).map((m) => {
        const a = m.modname === 'assign' ? mine.get(m.id) : null;
        return {
          id: m.id, name: m.name, modname: m.modname, badge: m.badge, href: webUrl(m.href),
          desc: cleanHtml(m.desc), files: files(m.files),
          // Un devoir ouvre notre page de devoir ; les autres activités ouvrent eCampus.
          assignmentId: a?.id ?? null, ...(m.modname === 'assign' ? { state: stateShown(a), duedate: a?.duedate ?? null } : {}), ecampusUrl: webUrl(m.url),
        };
      }),
    }));
    return c.json({ id: row.id, name: await courseLabel(row.id, row.fullname), original: defaultName(row.fullname), renamed: await hasAlias(row.id), code: row.fullname.match(/\(([^)]+)\)$/)?.[1] ?? '', ecampusUrl: `${siteUrl()}/course/view.php?id=${row.id}`, sections });
  });

  app.get('/api/search', async (c) => c.json({ items: await searchIndex(await filesFor()) }));

  app.get('/api/calendar', async (c) => {
    const edt = (await rt.db.all('SELECT * FROM timetable ORDER BY start')).map((e) => ({
      id: `edt-${e.uid}`, kind: 'edt', start: e.start, end: e.end, name: e.title, code: e.code, type: e.type, exam: EXAM_TYPES.includes(e.type), location: e.location, teacher: e.teacher, group: e.grp,
    }));
    const rows = await rt.db.all('SELECT e.*, c.fullname FROM calendar_events e LEFT JOIN courses c ON c.id = e.course_id ORDER BY e.timestart');
    const g = await myGroups(rt.db);
    const now = nowSec();
    const label = await courseLabels();
    const assignments = await myAssignments(now), mine = byCmid(assignments);
    const quizzes = new Map((await myQuizzes(now)).map((q) => [q.cmid, q]));
    // Devoirs connus mais classés hors de mes groupes : leurs échéances ne sont pas les miennes.
    const others = new Set((await rt.db.all('SELECT cmid FROM assignments WHERE mine = 0')).map((r) => r.cmid));
    // Échéance d'un de mes devoirs : sa date vient du devoir (prolongation comprise), pas du calendrier, qui peut citer l'ancienne, la
    // nouvelle, les deux (« extension ») ou aucune. Le calendrier de Moodle commence au mois en cours.
    const monthStart = Date.UTC(new Date(now * 1000).getUTCFullYear(), new Date(now * 1000).getUTCMonth(), 1) / 1000;
    const isDue = (e) => e.module === 'assign' && (e.kind === 'due' || e.kind === 'extension');
    const cited = new Set(rows.filter(isDue).map((e) => cmidOf(e.url)));
    const deadlines = assignments.filter((a) => a.duedate && (a.pending || !a.gone_at) && (cited.has(a.cmid) || a.duedate >= monthStart)).map((a) => ({
      id: `a-${a.id}`, start: a.duedate, kind: 'due', module: 'assign', name: a.name, courseId: a.course_id, course: label(a.course_id, a.course_full),
      url: `${siteUrl()}/mod/assign/view.php?id=${a.cmid}`, assignmentId: a.id, state: stateShown(a),
      // « En retard » : d'après l'état réel du dépôt, pas le drapeau de Moodle, et seulement pour un devoir encore à montrer, pas pour un « ancien ».
      done: !isOpen(a.state), overdue: a.listed && a.state === 'retard' && !a.old,
    }));
    const tasks = rows.filter((e) => isMine(e.name, g) && !(e.module === 'assign' && others.has(cmidOf(e.url))) && !(isDue(e) && mine.has(cmidOf(e.url)))).map((e) => {
      const a = e.module === 'assign' ? mine.get(cmidOf(e.url)) : null;
      const q = e.module === 'quiz' && e.kind === 'close' ? quizzes.get(cmidOf(e.url)) : null;
      return {
        // Échéance dont l'appli ne connaît pas le devoir (autre activité) : jamais en retard.
        id: e.id, start: e.timestart, kind: e.kind, overdue: false, done: q?.state === 'fait', module: e.module,
        name: e.kind === 'due' ? e.name.replace(/ doit être rendu$/, '') : e.name,
        courseId: e.course_id, course: label(e.course_id, e.fullname), url: webUrl(e.url), assignmentId: a?.id ?? null, state: q?.state === 'fait' ? 'fait' : stateShown(a),
      };
    });
    // Tâches personnelles datées, les mêmes que dans « À rendre » ; taskId : la tâche à ouvrir.
    const personal = (await myPersonal(now)).filter((t) => t.due && isShown(t, now)).map((t) => ({
      id: `p-${t.id}`, start: t.due, kind: 'perso', module: 'perso', name: t.title, courseId: t.course_id, course: label(t.course_id, t.course_full), taskId: t.id,
      state: t.state === 'non_rendu' ? null : t.state, done: t.state === 'fait', overdue: t.state === 'retard' && !t.old,
    }));
    return c.json([...edt, ...deadlines, ...tasks, ...personal].sort((a, b) => a.start - b.start));
  });

  app.get('/api/news', async (c) => {
    const g = await myGroups(rt.db);
    const label = await courseLabels();
    const mine = byCmid(await myAssignments(nowSec()));
    // Les 40 plus récentes, et celle qu'un résultat de recherche demande (?id=).
    const announcements = (await rt.db.all(`SELECT a.*, c.fullname FROM announcements a LEFT JOIN courses c ON c.id = a.course_id
      WHERE a.id = ? OR a.id IN (SELECT id FROM announcements ORDER BY created DESC LIMIT 40) ORDER BY a.created DESC`, Number(c.req.query('id')) || 0))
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
      await setMeta('ical_url', ''); await setMeta('ical_error', ''); await setMeta('ical_changes', '');
      // Si la configuration du serveur (ICAL_URL) fournit encore un lien, l'emploi du temps est relu avec lui ; sinon il est vidé.
      const configured = !!(await icalUrl());
      if (configured) await relire(); else await rt.db.exec('DELETE FROM timetable');
      return c.json({ ok: true, configured });
    }
    let u;
    try { u = new URL(raw); } catch { return err(c, 400, 'Adresse invalide.'); }
    if (raw.length > 2000 || !(u.protocol === 'https:' || rt.options.allowHttp(u))) return err(c, 400, 'Le lien doit commencer par https:// (ou webcals://).');
    try { await checkIcal(raw); } catch (e) { return err(c, 400, e.message); }
    await setMeta('ical_url', raw);
    await relire();
    return c.json({ ok: true, configured: true });
  });

  // ---- Rappels ----
  app.get('/api/notif-prefs', async (c) => c.json({ ...(await getPrefs()), presets: PRESETS }));
  app.put('/api/notif-prefs', async (c) => {
    try { const p = await setPrefs(await body(c)); await replan(); return c.json({ ...p, presets: PRESETS }); } catch (e) { return err(c, 400, e.message); }
  });
  // Message de l'auteur masqué : il ne revient plus.
  app.post('/api/messages/:id/dismiss', async (c) => ((await dismissMessage(c.req.param('id'))) ? c.json({ ok: true }) : err(c, 400, 'message inconnu')));
}
