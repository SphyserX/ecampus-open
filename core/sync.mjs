// Synchronisation avec eCampus, découpée en tâches reprenables : la file est enregistrée en base (meta « sync_state »). Elle
// reprend où elle en était si l'appli est tuée (Android) ou si la tranche s'arrête (Worker : une cinquantaine d'appels sortants
// par invocation, d'où le budget de stepSync). Les écrans ne lisent que la base.
import { rt } from './runtime.mjs';
import { setMeta, getMeta, SET_META, CLAIM } from './db.mjs';
import { call, sleep } from './moodle.mjs';
import { groupTokens, isMine } from './groups.mjs';
import { syncTimetable } from './ical.mjs';
import { syncScodoc } from './scodoc.mjs';
import { gradeKey } from './reminders.mjs';
import { dueSql } from './assignments.mjs';
import { readQuizzes, saveQuizzes } from './quizzes.mjs';

const STATUS_WINDOW = 30 * 86400; // statut détaillé : devoirs récents ou à venir seulement
const STALE_STATE = 2 * 3600; // une synchro commencée il y a plus longtemps est abandonnée
// Appels sortants d'une tâche, quand elle en fait plus d'un (iCal : redirections et second essai).
const COST = { scodoc: 15, base: 2, ical: 3 };
// Appels d'une reconnexion complète (page de connexion, serveur d'identité, CAS, consentement, passerelle, retour du token, vérification).
const RENEW_COST = 20;

const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
export const decode = (s) => (s ?? '')
  .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
  .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
  .replace(/&(amp|lt|gt|quot|apos|nbsp);/g, (_, k) => ENT[k]);
// Une « < » jamais refermée est gardée telle quelle ; la lecture reste linéaire.
export const text = (html) => decode((html ?? '').replace(/<[^>]*(>?)/g, (tag, closed) => (closed ? ' ' : tag))).replace(/\s+/g, ' ').trim();

const pause = () => sleep(Number(rt.env.PAUSE_MS ?? rt.options.pauseMs));
const nowSec = () => Math.floor(Date.now() / 1000);

// État enregistré, ou null s'il n'y en a pas, s'il est illisible ou trop ancien.
function parseState(raw) {
  if (!raw) return null;
  try {
    const st = JSON.parse(raw);
    return st?.t0 && Array.isArray(st.queue) && nowSec() - st.t0 < STALE_STATE ? st : null;
  } catch { return null; }
}
const READ = "SELECT value FROM meta WHERE key = 'sync_state'";
const loadState = async () => parseState(await getMeta('sync_state'));
const newState = (reason, queue) => ({
  t0: nowSec(), reason, queue, userid: null, courses: [], groups: {}, events: [], calErrors: 0,
  stats: { courses: 0, assignments: 0, mine: 0, statuses: 0, contents: 0, events: 0, announcements: 0, notifications: 0, timetable: 0, errors: 0 },
});

// Enregistre l'état après une tâche ; rend false si la synchro a été close entre-temps (rien n'est alors ressuscité).
const saveState = (st) => rt.db.tx(function* (t) {
  if (!parseState((yield t.get(READ))?.value)) return false;
  yield t.run(SET_META, 'sync_state', JSON.stringify(st));
  return true;
});

export const isSyncing = async () => (await loadState()) !== null;

// Prépare une synchro complète. Rend false si une autre est en cours ou si aucun compte ne permet d'en lancer une.
export async function startSync(reason = 'manuelle') {
  if (!(await rt.auth.canStart())) return false;
  return rt.db.tx(function* (t) {
    if (parseState((yield t.get(READ))?.value)) return false;
    const st = newState(reason, ['base']);
    yield t.run(SET_META, 'sync_state', JSON.stringify(st));
    yield t.run(SET_META, 'sync_started', String(st.t0));
    return true;
  });
}

// Demande des tâches précises (relire l'emploi du temps ou les notes après un réglage). Si une synchro est en cours, elles passent
// en tête de sa file ; sinon une file minimale est créée. Rend false sans compte.
export async function requestTasks(reason, tasks) {
  const allowed = await rt.auth.canStart();
  return rt.db.tx(function* (t) {
    const stored = parseState((yield t.get(READ))?.value);
    if (!stored && !allowed) return false;
    // Une synchro qui tourne dans ce processus garde son état en mémoire et l'enregistre : c'est lui qu'on modifie.
    const st = stored ? (active ?? stored) : newState(reason, [...tasks, 'done']);
    if (stored) for (const x of [...tasks].reverse()) if (!st.queue.includes(x)) st.queue.unshift(x);
    yield t.run(SET_META, 'sync_state', JSON.stringify(st));
    if (!stored) yield t.run(SET_META, 'sync_started', String(st.t0));
    return true;
  });
}

const TASKS = {
  async base(st) {
    const info = await call('core_webservice_get_site_info');
    st.userid = info.userid;
    await pause();
    const all = (await call('core_enrol_get_users_courses', { userid: info.userid })).map((c) => ({ id: c.id, fullname: c.fullname, shortname: c.shortname, enddate: c.enddate || null }));
    // Un cours terminé n'est plus relu, sauf s'il reste un devoir à suivre : à venir, ou pas rendu et échu depuis peu (une prolongation
    // peut encore arriver). Les autres (st.ended) ne servent qu'à la lecture des devoirs, qui couvre tous les cours en un appel.
    const tracked = new Set((await rt.db.all(`SELECT DISTINCT a.course_id FROM assignments a LEFT JOIN submissions s ON s.assign_id = a.id LEFT JOIN done_marks m ON m.kind = 'assign' AND m.ref = a.id
      WHERE a.mine = 1 AND a.gone_at IS NULL AND (${dueSql('a')} > ? OR ${dueSql('a')} > ? AND s.status IS NOT 'submitted' AND m.done_at IS NULL)`, st.t0, st.t0 - STATUS_WINDOW)).map((r) => r.course_id));
    const live = (c) => !c.enddate || c.enddate > st.t0 || tracked.has(c.id);
    const courses = st.courses = all.filter(live);
    st.ended = all.filter((c) => !live(c));
    await rt.db.tx(function* (t) { for (const c of st.ended) yield t.run('UPDATE courses SET enddate = ? WHERE id = ?', c.enddate, c.id); });
    st.queue.push(
      ...courses.map((c) => `groups:${c.id}`), 'assignments', 'quizzes',
      ...courses.map((c) => `contents:${c.id}`), 'calendar:0', 'calendar:1', 'calendar:2', 'calendar_commit',
      'forums', 'notifs', 'ical', 'scodoc', 'finish',
    );
  },

  async groups(st, id) {
    const c = st.courses.find((x) => x.id === Number(id));
    let groups;
    try {
      const r = await call('core_group_get_course_user_groups', { userid: st.userid, courseid: c.id });
      groups = (r.groups || []).flatMap((g) => [...groupTokens(g.name)]);
    } catch (e) {
      if (e.errorcode === 'invalidtoken') throw e;
      st.stats.errors++;
      // Échec ponctuel : on garde les groupes déjà connus plutôt que de les vider.
      groups = JSON.parse((await rt.db.get('SELECT groups_json FROM courses WHERE id = ?', c.id))?.groups_json ?? '[]');
    }
    st.groups[c.id] = groups;
    await rt.db.run(`INSERT INTO courses(id,fullname,shortname,enddate,groups_json) VALUES(?,?,?,?,?)
      ON CONFLICT(id) DO UPDATE SET fullname=excluded.fullname, shortname=excluded.shortname, enddate=excluded.enddate, groups_json=excluded.groups_json`,
    c.id, c.fullname, c.shortname, c.enddate, JSON.stringify(groups));
    st.stats.courses++;
  },

  async assignments(st) {
    const ended = st.ended ?? []; // absent d'une file laissée par une version précédente
    const res = await call('mod_assign_get_assignments', { courseids: [...st.courses, ...ended].map((c) => c.id) });
    const rows = new Map((await rt.db.all('SELECT a.id, a.cmid, a.course_id, a.extension, a.gone_at, s.synced_at FROM assignments a LEFT JOIN submissions s ON s.assign_id = a.id')).map((r) => [r.id, r]));
    // Groupes connus : ceux de cette synchro, sinon (cours terminé, pas relu) ceux de la base.
    const groups = new Map((await rt.db.all('SELECT id, groups_json FROM courses')).map((r) => [r.id, new Set(st.groups[r.id] ?? JSON.parse(r.groups_json))]));
    // Cours terminé où un de mes devoirs est encore à venir (date de fin mal réglée) : il est suivi comme les autres, ses groupes d'abord.
    const revived = ended.filter((c) => res.courses.find((x) => x.id === c.id)?.assignments.some((a) => a.duedate > st.t0 && (!groups.has(c.id) || isMine(a.name, groups.get(c.id)))));
    if (revived.length) {
      st.courses.push(...revived);
      st.ended = ended.filter((c) => !revived.includes(c));
      st.queue.unshift(...revived.map((c) => `groups:${c.id}`), 'assignments', ...revived.map((c) => `contents:${c.id}`));
      return;
    }
    const over = new Set([...ended, ...st.courses.filter((c) => c.enddate && c.enddate <= st.t0)].map((c) => c.id));
    const upAssign = `INSERT INTO assignments(id,cmid,course_id,name,intro_html,attachments_json,allowfrom,duedate,cutoff,direct,requires_statement,
        max_files,max_bytes,filetypes,file_enabled,text_enabled,mine,first_seen,synced_at)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
      ON CONFLICT(id) DO UPDATE SET cmid=excluded.cmid, course_id=excluded.course_id, name=excluded.name, intro_html=excluded.intro_html,
        attachments_json=excluded.attachments_json, allowfrom=excluded.allowfrom, duedate=excluded.duedate, cutoff=excluded.cutoff, direct=excluded.direct,
        requires_statement=excluded.requires_statement, max_files=excluded.max_files, max_bytes=excluded.max_bytes, filetypes=excluded.filetypes,
        file_enabled=excluded.file_enabled, text_enabled=excluded.text_enabled, mine=excluded.mine, synced_at=excluded.synced_at, gone_at=NULL`;
    const toStatus = [];
    // Avertissements de Moodle : un cours pas lu en entier, ou un devoir refusé (item « module », itemid : cmid), qu'il soit caché par le
    // prof ou d'accès restreint. La page du cours dira lequel des deux (tâche contents).
    const warnings = (item) => new Set((res.warnings ?? []).filter((w) => w.item === item).map((w) => w.itemid));
    const warned = warnings('course'), refused = warnings('module');
    st.refused = [];
    await rt.db.tx(function* (t) {
      for (const c of res.courses) {
        for (const a of c.assignments) {
          // Vieux devoir d'un cours terminé, jamais vu : il n'y a rien à suivre.
          if (over.has(c.id) && !rows.has(a.id) && !(a.duedate > st.t0)) continue;
          const cfg = (plugin, name) => a.configs.find((x) => x.plugin === plugin && x.name === name)?.value;
          const mine = isMine(a.name, groups.get(c.id) ?? new Set()) ? 1 : 0;
          yield t.run(upAssign, a.id, a.cmid, c.id, a.name, a.intro || '',
            JSON.stringify((a.introattachments || []).map((f) => ({ name: f.filename, size: f.filesize, url: f.fileurl, time: f.timemodified }))),
            a.allowsubmissionsfromdate || null, a.duedate || null, a.cutoffdate || null,
            a.submissiondrafts ? 0 : 1, a.requiresubmissionstatement ? 1 : 0,
            Number(cfg('file', 'maxfilesubmissions')) || null, Number(cfg('file', 'maxsubmissionsizebytes')) || null, cfg('file', 'filetypeslist') || null,
            cfg('file', 'enabled') === '1' ? 1 : 0, cfg('onlinetext', 'enabled') === '1' ? 1 : 0,
            mine, st.t0, st.t0);
          st.stats.assignments++;
          if (mine) {
            st.stats.mine++;
            const known = rows.get(a.id)?.synced_at, due = Math.max(a.duedate, rows.get(a.id)?.extension ?? 0);
            // Cours terminé : seulement ce qui est encore à suivre.
            if (due > st.t0 - STATUS_WINDOW || !a.duedate && !over.has(c.id) || (!known || known < st.t0 - 86400) && (!over.has(c.id) || !a.duedate)) toStatus.push(a.id);
          }
        }
        // Devoirs connus que ce cours, lu sans avertissement, ne donne plus : masqués, jamais effacés.
        if (warned.has(c.id)) continue;
        const present = new Set(c.assignments.map((a) => a.id));
        for (const r of rows.values()) {
          if (r.course_id !== c.id || present.has(r.id)) continue;
          if (refused.has(r.cmid)) st.refused.push({ id: r.id, cmid: r.cmid, course: c.id });
          else if (!r.gone_at) yield t.run('UPDATE assignments SET gone_at = ? WHERE id = ?', st.t0, r.id);
        }
      }
    });
    // Les statuts passent avant le reste de la file.
    st.queue.unshift(...toStatus.map((id) => `status:${id}`));
  },

  // Tests qui ferment bientôt : une page par passage de la tâche, écrits une fois la lecture finie.
  async quizzes(st, after, page) {
    const found = (st.quizzes ??= []);
    const r = await readQuizzes(found, st.t0, Number(after) || 0, Number(page) || 1);
    if (r.after) { st.queue.unshift(`quizzes:${r.after}:${(Number(page) || 1) + 1}`); return; }
    await saveQuizzes(found.map((q) => ({ ...q, name: decode(q.name) })), st.t0, r.complete);
    st.quizzes = [];
  },

  async status(st, id) {
    await syncSubmission(Number(id), st.t0);
    st.stats.statuses++;
  },

  // Contenu des cours : sections, fichiers, liens, textes.
  async contents(st, id) {
    const raw = await call('core_course_get_contents', { courseid: Number(id) });
    // Devoir refusé par eCampus : encore annoncé sur la page du cours (accès restreint, une condition reste à remplir), il reste à
    // rendre ; absent de la page, il est caché, donc retiré.
    const shown = new Set(raw.flatMap((s) => s.modules ?? []).map((m) => m.id));
    for (const r of (st.refused ?? []).filter((x) => x.course === Number(id))) await rt.db.run('UPDATE assignments SET gone_at = ? WHERE id = ?', shown.has(r.cmid) ? null : st.t0, r.id);
    const sections = raw
      .filter((s) => s.uservisible !== false)
      .map((s) => ({
        id: s.id, name: decode(s.name), summary: s.summary || '',
        modules: (s.modules || []).filter((m) => m.uservisible !== false && m.visible !== 0).map((m) => ({
          id: m.id, name: decode(m.name), modname: m.modname, url: m.url || null, desc: m.description || '',
          badge: m.activitybadge?.badgecontent || null,
          files: (m.contents || []).filter((f) => f.type === 'file').map((f) => ({ name: f.filename, size: f.filesize, url: f.fileurl, time: f.timemodified })),
          href: m.modname === 'url' ? (m.contents?.[0]?.fileurl ?? null) : null,
        })),
      }))
      .filter((s) => s.modules.length || text(s.summary));
    await rt.db.run('INSERT INTO course_contents(course_id,json,synced_at) VALUES(?,?,?) ON CONFLICT(course_id) DO UPDATE SET json=excluded.json, synced_at=excluded.synced_at',
      Number(id), JSON.stringify(sections), st.t0);
    st.stats.contents++;
  },

  // Calendrier : mois courant et deux suivants, regroupés puis écrits d'un coup par calendar_commit.
  async calendar(st, i) {
    const d = new Date();
    const m = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + Number(i), 1));
    try {
      const v = await call('core_calendar_get_calendar_monthly_view', { year: m.getUTCFullYear(), month: m.getUTCMonth() + 1, courseid: 1, day: 1, includenavigation: 0, mini: 0 });
      for (const w of v.weeks) for (const day of w.days) for (const e of day.events) {
        st.events.push({ id: e.id, name: decode(e.name), timestart: e.timestart, course: e.course?.id ?? null, kind: e.eventtype, module: e.modulename || null, url: e.url || null, overdue: e.overdue ? 1 : 0 });
      }
    } catch (e) {
      if (e.errorcode === 'invalidtoken') throw e;
      st.calErrors++; st.stats.errors++;
    }
  },
  async calendar_commit(st) {
    const events = new Map(st.events.map((e) => [e.id, e]));
    if (st.calErrors) return; // une lecture en échec : on garde l'ancien calendrier plutôt qu'un calendrier incomplet
    await rt.db.tx(function* (t) {
      yield t.exec('DELETE FROM calendar_events');
      for (const e of events.values()) yield t.run('INSERT INTO calendar_events(id,name,timestart,course_id,kind,module,url,overdue) VALUES(?,?,?,?,?,?,?,?)', e.id, e.name, e.timestart, e.course, e.kind, e.module, e.url, e.overdue);
    });
    st.stats.events = events.size;
    st.events = [];
  },

  // Tâche d'une file enregistrée par la version 1.7.0 ou avant : plus rien à faire.
  async grades() {},

  // Annonces : forums « news » qui ont des discussions.
  async forums(st) {
    const forums = await call('mod_forum_get_forums_by_courses', { courseids: st.courses.map((c) => c.id) });
    st.queue.unshift(...forums.filter((f) => f.type === 'news' && f.numdiscussions > 0).map((f) => `disc:${f.id}:${f.course}`));
  },
  async disc(st, forumId, courseId) {
    const r = await call('mod_forum_get_forum_discussions', { forumid: Number(forumId), perpage: 10 });
    for (const x of r.discussions) {
      await rt.db.run(`INSERT INTO announcements(id,course_id,subject,message,author,created,modified) VALUES(?,?,?,?,?,?,?)
        ON CONFLICT(id) DO UPDATE SET subject=excluded.subject, message=excluded.message, author=excluded.author, modified=excluded.modified`,
      x.discussion, Number(courseId), decode(x.name || x.subject), x.message || '', x.userfullname || null, x.created, x.timemodified);
    }
    st.stats.announcements += r.discussions.length;
  },

  // Notifications d'eCampus.
  async notifs(st) {
    const r = await call('message_popup_get_popup_notifications', { useridto: st.userid, limit: 30 });
    await rt.db.tx(function* (t) {
      yield t.exec('DELETE FROM notifications');
      for (const n of r.notifications) yield t.run('INSERT INTO notifications(id,subject,url,created,is_read) VALUES(?,?,?,?,?)', n.id, decode(n.smallmessage || n.subject), n.contexturl || null, n.timecreated, n.read ? 1 : 0);
    });
    st.stats.notifications = r.notifications.length;
  },

  // Emploi du temps et bulletin : une panne (gardée dans meta ical_error, scodoc_error) compte comme une erreur, sans plus.
  async ical(st) { st.stats.timetable = (await syncTimetable()).events ?? 0; },
  async scodoc(st) { st.stats.scodoc = (await syncScodoc()).semestres ?? 0; },

  // Fin d'une file demandée par requestTasks.
  async done(st) { await endSync(st); },

  async finish(st) {
    await setMeta('sync_finished', nowSec());
    await setMeta('sync_error', '');
    await rt.hooks.tokenOk();
    await endSync(st);
    // Rappels d'après les données fraîches ; une panne des notifications ne fait pas échouer la synchro.
    await rt.hooks.synced().catch(() => {});
  },
};

const endSync = (st, extra = {}) => rt.db.tx(function* (t) {
  yield t.run(SET_META, 'sync_last', JSON.stringify({ reason: st.reason, ...st.stats, ...extra }));
  yield t.run(SET_META, 'sync_state', '');
});

// État de la synchro en cours d'exécution dans ce processus (voir requestTasks), et passage en cours (un seul à la fois).
let active = null;
let stepping = null;
// Exécute des tâches de la file jusqu'à épuisement du budget d'appels (illimité par défaut). Rend { done, fatal? }.
export function stepSync(opts = {}) {
  stepping ??= doStep(opts).finally(() => { stepping = null; });
  return stepping;
}
async function doStep({ budget = Infinity } = {}) {
  // Lu et retenu d'un seul geste : une demande de tâches faite au même instant modifie bien l'état qui va s'exécuter.
  const st = await rt.db.tx(function* (t) { return (active = parseState((yield t.get(READ))?.value)); });
  if (!st) return { done: true, idle: true };
  try { return await runSteps(st, budget); } finally { active = null; }
}

async function runSteps(st, budget) {
  const start = rt.calls;
  while (st.queue.length) {
    const [name, ...args] = st.queue[0].replace(/#retry$/, '').split(':');
    const used = rt.calls - start;
    if (used > 0 && used + (COST[name] ?? 1) > budget) break;
    const task = st.queue.shift();
    if (rt.env.SYNC_TRACE === '1') console.warn(`trace tâche ${name}`);
    try {
      await TASKS[name](st, ...args);
    } catch (e) {
      let reason = null;
      // Token refusé : une reconnexion automatique par synchro (identifiants gardés), puis la même tâche est rejouée.
      if (e.errorcode === 'invalidtoken' && !st.renewTried && !st.renewed && await rt.auth.canRenew()) {
        // Tranche déjà entamée : la reconnexion dépasserait le plafond d'appels. On reporte la tâche à la tranche suivante, sans rien marquer.
        if (used > 0 && used + RENEW_COST > budget) { st.queue.unshift(task); await saveState(st); return { done: false }; }
        st.renewTried = true;
        const r = await rt.auth.renew().catch(() => ({ ok: false }));
        if (r.ok) { st.queue.unshift(task); await saveState(st); continue; }
        reason = r.reason ?? null;
      }
      // Token refusé, ou échec de la toute première tâche : la synchro s'arrête là, les données restent intactes.
      if (e.errorcode === 'invalidtoken' || e.errorcode === 'noconfig' || name === 'base') {
        const fatal = e.errorcode || e.message;
        await setMeta('sync_error', e.errorcode !== 'invalidtoken' ? e.message : reason ? `invalidtoken (renouvellement automatique : ${reason})` : 'invalidtoken');
        await endSync(st, { fatal });
        if (e.errorcode === 'invalidtoken') await rt.hooks.tokenExpired(reason).catch(() => {});
        return { done: true, fatal };
      }
      // Une tâche qui échoue sur le réseau est retentée une fois, juste avant la dernière (marque « #retry »).
      if ((e.errorcode === 'network' || e.errorcode === 'timeout') && !task.endsWith('#retry') && st.queue.length) st.queue.splice(-1, 0, `${task}#retry`);
      st.stats.errors++;
    }
    if (!st.queue.length || !(await saveState(st))) break;
    await pause();
  }
  return { done: !(await loadState()) };
}

// Synchro menée d'une traite, sans budget : reprend celle qui a été interrompue, ou en commence une. Rend null sans compte.
let running = null;
export function runSync(reason) {
  running ??= (async () => {
    if (!(await startSync(reason)) && !(await isSyncing())) return null;
    if (!(await rt.auth.canStart())) return null;
    rt.onSync('début');
    try {
      let r;
      do r = await stepSync(); while (!r.done);
      return r;
    } finally { rt.onSync('fin'); }
  })().finally(() => { running = null; });
  return running;
}

// Remise qui compte pour l'étudiant : celle du groupe sur un devoir rendu en équipe (teamsubmission, la sienne y reste
// vide), sinon la sienne.
export const submissionOf = (st) => st.lastattempt?.teamsubmission ?? st.lastattempt?.submission;
export const pluginOf = (sub, type) => sub?.plugins?.find((p) => p.type === type);

// Android ne relit pas une ligne de plus de 2 Mo (image collée dans le commentaire).
const MAX_COMMENT = 200000;

// Retour du professeur (bloc « feedback ») : note telle qu'eCampus l'affiche, date, commentaire (HTML brut) et fichiers
// rendus annotés. null quand il n'y a rien à montrer. SyncWorker.kt écrit la même forme.
function feedbackOf(st) {
  const f = st.feedback;
  if (!f) return null;
  const plug = (t) => pluginOf(f, t);
  const shown = text(f.gradefordisplay);
  const grade = shown && shown !== '-' ? shown : null;
  const raw = plug('comments')?.editorfields?.find((e) => e.name === 'comments')?.text ?? '';
  const comment = text(raw) || /<img/i.test(raw) ? raw : null;
  // editpdf range aussi ses images de pages dans ses autres zones : seul le PDF annoté (« download ») est à montrer.
  const files = [['file', 'feedback_files'], ['editpdf', 'download']]
    .flatMap(([t, area]) => plug(t)?.fileareas?.find((a) => a.area === area)?.files ?? [])
    .map((x) => ({ name: x.filename, size: x.filesize, url: x.fileurl, time: x.timemodified }));
  if (!grade && !comment && !files.length) return null;
  const attempt = f.grade?.attemptnumber ?? 0;
  // retry : une tentative plus récente que celle qui est notée est ouverte, il reste quelque chose à rendre.
  const retry = (submissionOf(st)?.attemptnumber ?? 0) > attempt;
  return { grade, date: f.gradeddate || f.grade?.timemodified || null, attempt, ...(retry ? { retry } : {}), comment: comment && comment.slice(0, MAX_COMMENT), files };
}

// Relit un seul devoir (utilisé aussi avant et après un dépôt). Rend { team } : la remise lue est celle d'une équipe.
export async function syncSubmission(assignId, now = nowSec()) {
  const st = await call('mod_assign_get_submission_status', { assignid: assignId });
  const sub = submissionOf(st);
  const plug = (t) => pluginOf(sub, t);
  const files = (plug('file')?.fileareas?.[0]?.files || []).map((f) => ({ name: f.filename, size: f.filesize, url: f.fileurl, time: f.timemodified }));
  const txt = plug('onlinetext')?.editorfields?.[0]?.text ?? null;
  const feedback = feedbackOf(st);
  // Première lecture du retour (ligne neuve, ou base d'avant cette colonne) : la note déjà là est notée comme connue, sans alerte.
  if (feedback?.grade && (await rt.db.get('SELECT feedback_json FROM submissions WHERE assign_id = ?', assignId))?.feedback_json == null) {
    await rt.db.run(CLAIM, gradeKey(assignId, feedback), now);
  }
  await rt.db.run(`INSERT INTO submissions(assign_id,status,can_edit,modified,files_json,onlinetext,synced_at,feedback_json) VALUES(?,?,?,?,?,?,?,?)
    ON CONFLICT(assign_id) DO UPDATE SET status=excluded.status, can_edit=excluded.can_edit, modified=excluded.modified,
      files_json=excluded.files_json, onlinetext=excluded.onlinetext, synced_at=excluded.synced_at, feedback_json=excluded.feedback_json`,
  assignId, sub?.status ?? 'new', st.lastattempt?.canedit ? 1 : 0, sub?.timemodified ?? null, JSON.stringify(files), txt, now, JSON.stringify(feedback));
  // Prolongation propre à l'étudiant (0 : aucune ; NULL en base : jamais lue).
  await rt.db.run('UPDATE assignments SET extension = ? WHERE id = ?', Number(st.lastattempt?.extensionduedate) || 0, assignId);
  return { team: !!st.lastattempt?.teamsubmission };
}

export const lastSync = async () => ({ finished: Number(await getMeta('sync_finished')) || null, error: (await getMeta('sync_error')) || null });
