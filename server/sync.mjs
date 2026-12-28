// Synchronisation avec eCampus, découpée en tâches reprenables : la file est enregistrée en base (meta « sync_state »)
// et exécutée par tranches. Sur Workers, une invocation n'a droit qu'à une cinquantaine d'appels sortants : chaque tranche
// s'arrête avant d'y arriver et la suivante repart de la file. Sur Node, il n'y a pas de plafond.
import { rt } from './runtime.mjs';
import { setMeta, getMeta } from './db.mjs';
import { call, sleep, hasToken } from './moodle.mjs';
import { syncTimetable } from './ical.mjs';
import { syncScodoc } from './scodoc.mjs';
import { groupTokens, isMine } from './groups.mjs';
import { runNotifications, notifyTokenExpired, clearTokenAlert } from './notify.mjs';
import { renewEnabled, renewToken } from './renew.mjs';
import { checkUpdate } from './update.mjs';
import { checkBroadcast } from './broadcast.mjs';

const STATUS_WINDOW = 30 * 86400; // statut détaillé : devoirs récents ou à venir seulement
const STALE_STATE = 2 * 3600; // une synchro commencée il y a plus longtemps est abandonnée
const COST = { scodoc: 14, base: 2 };
// Appels d'une reconnexion complète (page de connexion, serveur d'identité, CAS, consentement, passerelle, retour du token, vérification).
const RENEW_COST = 20;

const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
export const decode = (s) => (s ?? '')
  .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
  .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
  .replace(/&(amp|lt|gt|quot|apos|nbsp);/g, (_, k) => ENT[k]);
// Une « < » jamais refermée est gardée telle quelle ; la lecture reste linéaire.
export const text = (html) => decode((html ?? '').replace(/<[^>]*(>?)/g, (tag, closed) => (closed ? ' ' : tag))).replace(/\s+/g, ' ').trim();

const pause = () => sleep(Number(rt.env.PAUSE_MS ?? 300));
const nowSec = () => Math.floor(Date.now() / 1000);

function loadState() {
  const raw = getMeta('sync_state');
  if (!raw) return null;
  try {
    const st = JSON.parse(raw);
    if (st?.t0 && nowSec() - st.t0 < STALE_STATE) return st;
  } catch { /* état illisible : abandonné */ }
  setMeta('sync_state', '');
  return null;
}
const saveState = (st) => setMeta('sync_state', JSON.stringify(st));

export const isSyncing = () => loadState() !== null;

// Démarre une synchro (file vide hormis la première tâche). Rien sans token.
export function startSync(reason = 'manual') {
  if (loadState() || (!hasToken() && !renewEnabled())) return false;
  const t0 = nowSec();
  saveState({
    t0, reason, queue: ['base'], userid: null, courses: [], groups: {}, events: [], calErrors: 0,
    stats: { courses: 0, assignments: 0, mine: 0, statuses: 0, contents: 0, timetable: 0, events: 0, grades: 0, announcements: 0, notifications: 0, errors: 0 },
  });
  setMeta('sync_started', t0);
  return true;
}

// Demande des tâches précises (relire l'emploi du temps ou les notes après un réglage). Si une synchro est en cours, elles passent
// en tête de sa file ; sinon une file minimale est créée. Rend false sans token.
export function requestTasks(reason, tasks) {
  // Une synchro est en train de tourner dans ce processus : on modifie son état en mémoire, sinon elle l'écraserait en le sauvegardant.
  const stored = loadState();
  const st = stored ? (active ?? stored) : null;
  if (st) {
    for (const t of [...tasks].reverse()) if (!st.queue.includes(t)) st.queue.unshift(t);
    saveState(st);
    return true;
  }
  if (!hasToken() && !renewEnabled()) return false;
  const t0 = nowSec();
  saveState({ t0, reason, queue: [...tasks, 'done'], userid: null, courses: [], groups: {}, events: [], calErrors: 0, stats: { errors: 0 } });
  setMeta('sync_started', t0);
  return true;
}

const TASKS = {
  async base(st) {
    const info = await call('core_webservice_get_site_info');
    st.userid = info.userid;
    await pause();
    const courses = (await call('core_enrol_get_users_courses', { userid: info.userid })).filter((c) => !c.enddate || c.enddate > st.t0);
    st.courses = courses.map((c) => ({ id: c.id, fullname: c.fullname, shortname: c.shortname, enddate: c.enddate || null }));
    st.queue.push(
      ...courses.map((c) => `groups:${c.id}`), 'assignments',
      ...courses.map((c) => `contents:${c.id}`), 'calendar:0', 'calendar:1', 'calendar:2', 'calendar_commit',
      ...courses.map((c) => `grades:${c.id}`), 'forums', 'notifs', 'ical', 'scodoc', 'finish',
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
      groups = JSON.parse(rt.sql.prepare('SELECT groups_json FROM courses WHERE id = ?').get(c.id)?.groups_json ?? '[]');
    }
    st.groups[c.id] = groups;
    rt.sql.prepare(`INSERT INTO courses(id,fullname,shortname,enddate,groups_json) VALUES(?,?,?,?,?)
      ON CONFLICT(id) DO UPDATE SET fullname=excluded.fullname, shortname=excluded.shortname, enddate=excluded.enddate, groups_json=excluded.groups_json`)
      .run(c.id, c.fullname, c.shortname, c.enddate, JSON.stringify(groups));
    st.stats.courses++;
  },

  async assignments(st) {
    const res = await call('mod_assign_get_assignments', { courseids: st.courses.map((c) => c.id) });
    const upAssign = rt.sql.prepare(`INSERT INTO assignments(id,cmid,course_id,name,intro_html,attachments_json,allowfrom,duedate,cutoff,direct,requires_statement,
        max_files,max_bytes,filetypes,file_enabled,text_enabled,mine,first_seen,synced_at)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
      ON CONFLICT(id) DO UPDATE SET cmid=excluded.cmid, course_id=excluded.course_id, name=excluded.name, intro_html=excluded.intro_html,
        attachments_json=excluded.attachments_json, allowfrom=excluded.allowfrom, duedate=excluded.duedate, cutoff=excluded.cutoff, direct=excluded.direct,
        requires_statement=excluded.requires_statement, max_files=excluded.max_files, max_bytes=excluded.max_bytes, filetypes=excluded.filetypes,
        file_enabled=excluded.file_enabled, text_enabled=excluded.text_enabled, mine=excluded.mine, synced_at=excluded.synced_at`);
    const knownStatus = new Map(rt.sql.prepare('SELECT assign_id, synced_at FROM submissions').all().map((r) => [r.assign_id, r.synced_at]));
    const toStatus = [];
    rt.sql.tx(() => {
      for (const c of res.courses) {
        for (const a of c.assignments) {
          const cfg = (plugin, name) => a.configs.find((x) => x.plugin === plugin && x.name === name)?.value;
          const mine = isMine(a.name, new Set(st.groups[c.id] ?? [])) ? 1 : 0;
          upAssign.run(a.id, a.cmid, c.id, a.name, a.intro || '',
            JSON.stringify((a.introattachments || []).map((f) => ({ name: f.filename, size: f.filesize, url: f.fileurl, time: f.timemodified }))),
            a.allowsubmissionsfromdate || null, a.duedate || null, a.cutoffdate || null,
            a.submissiondrafts ? 0 : 1, a.requiresubmissionstatement ? 1 : 0,
            Number(cfg('file', 'maxfilesubmissions')) || null, Number(cfg('file', 'maxsubmissionsizebytes')) || null, cfg('file', 'filetypeslist') || null,
            cfg('file', 'enabled') === '1' ? 1 : 0, cfg('onlinetext', 'enabled') === '1' ? 1 : 0,
            mine, st.t0, st.t0);
          st.stats.assignments++;
          if (mine) {
            st.stats.mine++;
            const known = knownStatus.get(a.id);
            if (!a.duedate || a.duedate > st.t0 - STATUS_WINDOW || !known || known < st.t0 - 86400) toStatus.push(a.id);
          }
        }
      }
    });
    // Les statuts passent avant le reste de la file.
    st.queue.unshift(...toStatus.map((id) => `status:${id}`));
  },

  async status(st, id) {
    await syncSubmission(Number(id), st.t0);
    st.stats.statuses++;
  },

  // Contenu des cours : sections, fichiers, liens, textes.
  async contents(st, id) {
    const sections = (await call('core_course_get_contents', { courseid: Number(id) }))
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
    rt.sql.prepare('INSERT INTO course_contents(course_id,json,synced_at) VALUES(?,?,?) ON CONFLICT(course_id) DO UPDATE SET json=excluded.json, synced_at=excluded.synced_at')
      .run(Number(id), JSON.stringify(sections), st.t0);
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
    if (!events.size && st.calErrors) return; // lecture en échec : on garde l'ancien calendrier
    const ins = rt.sql.prepare('INSERT INTO calendar_events(id,name,timestart,course_id,kind,module,url,overdue) VALUES(?,?,?,?,?,?,?,?)');
    rt.sql.tx(() => {
      rt.sql.exec('DELETE FROM calendar_events');
      for (const e of events.values()) ins.run(e.id, e.name, e.timestart, e.course, e.kind, e.module, e.url, e.overdue);
    });
    st.stats.events = events.size;
    st.events = [];
  },

  // Notes eCampus : éléments notés de chaque cours, avec le commentaire du professeur.
  async grades(st, id) {
    const g = await call('gradereport_user_get_grade_items', { courseid: Number(id), userid: st.userid });
    const all = g.usergrades?.[0]?.gradeitems ?? [];
    const row = (i) => ({
      name: decode(i.itemname) || 'Total du cours', grade: i.gradeformatted, max: i.grademax, pct: i.percentageformatted,
      weight: i.weightformatted, feedback: text(i.feedback), graded: i.gradedategraded || null, hidden: !!i.gradeishidden,
    });
    rt.sql.prepare('INSERT INTO grades(course_id,json,synced_at) VALUES(?,?,?) ON CONFLICT(course_id) DO UPDATE SET json=excluded.json, synced_at=excluded.synced_at')
      .run(Number(id), JSON.stringify({ items: all.filter((i) => i.itemtype !== 'course').map(row), total: all.filter((i) => i.itemtype === 'course').map(row)[0] ?? null }), st.t0);
    st.stats.grades++;
  },

  // Annonces : forums « news » qui ont des discussions.
  async forums(st) {
    const forums = await call('mod_forum_get_forums_by_courses', { courseids: st.courses.map((c) => c.id) });
    st.queue.unshift(...forums.filter((f) => f.type === 'news' && f.numdiscussions > 0).map((f) => `disc:${f.id}:${f.course}`));
  },
  async disc(st, forumId, courseId) {
    const r = await call('mod_forum_get_forum_discussions', { forumid: Number(forumId), perpage: 10 });
    const ins = rt.sql.prepare(`INSERT INTO announcements(id,course_id,subject,message,author,created,modified) VALUES(?,?,?,?,?,?,?)
      ON CONFLICT(id) DO UPDATE SET subject=excluded.subject, message=excluded.message, author=excluded.author, modified=excluded.modified`);
    for (const x of r.discussions) ins.run(x.discussion, Number(courseId), decode(x.name || x.subject), x.message || '', x.userfullname || null, x.created, x.timemodified);
    st.stats.announcements += r.discussions.length;
  },

  // Notifications d'eCampus.
  async notifs(st) {
    const r = await call('message_popup_get_popup_notifications', { useridto: st.userid, limit: 30 });
    const ins = rt.sql.prepare('INSERT INTO notifications(id,subject,url,created,is_read) VALUES(?,?,?,?,?)');
    rt.sql.tx(() => {
      rt.sql.exec('DELETE FROM notifications');
      for (const n of r.notifications) ins.run(n.id, decode(n.smallmessage || n.subject), n.contexturl || null, n.timecreated, n.read ? 1 : 0);
    });
    st.stats.notifications = r.notifications.length;
  },

  async ical(st) { st.stats.timetable = (await syncTimetable()).events ?? 0; },
  async scodoc(st) { st.stats.scodoc = (await syncScodoc()).semestres ?? 0; },

  async done(st) { endSync(st); },

  async finish(st) {
    setMeta('sync_finished', nowSec());
    setMeta('sync_error', '');
    setMeta('renew_error', ''); // la synchro a abouti : une erreur de renouvellement passée n'a plus lieu d'être affichée
    clearTokenAlert();
    endSync(st);
    await runNotifications().catch(() => {});
  },
};

function endSync(st, extra = {}) {
  setMeta('sync_last', JSON.stringify({ reason: st.reason, ...st.stats, ...extra }));
  setMeta('sync_state', '');
}

// État de la synchro en cours d'exécution dans ce processus (voir requestTasks).
let active = null;
let stepping = null;
// Exécute des tâches de la file jusqu'à épuisement du budget d'appels (illimité par défaut).
export function stepSync(opts = {}) {
  if (!stepping) stepping = doStep(opts).finally(() => { stepping = null; });
  return stepping;
}

async function doStep(opts = {}) {
  const st = loadState();
  if (!st) return { done: true, idle: true };
  active = st;
  try { return await runSteps(st, opts); } finally { active = null; }
}

async function runSteps(st, { budget = Infinity } = {}) {
  const start = rt.calls;
  while (st.queue.length) {
    const [name, ...args] = st.queue[0].split(':');
    const used = rt.calls - start;
    if (used > 0 && used + (COST[name] ?? 1) > budget) break;
    const task = st.queue.shift();
    if (rt.env.SYNC_TRACE === '1') console.warn(`trace tâche ${name}`);
    try {
      await TASKS[name](st, ...args);
    } catch (e) {
      let reason = null;
      // Token refusé : si le renouvellement automatique est activé, on se reconnecte une fois puis on refait la tâche.
      if (e.errorcode === 'invalidtoken' && !st.renewTried && renewEnabled()) {
        // Tranche déjà entamée : la reconnexion dépasserait le plafond d'appels. On reporte la tâche à la tranche suivante, sans rien marquer.
        if (used > 0 && used + RENEW_COST > budget) { st.queue.unshift(task); saveState(st); return { done: false }; }
        st.renewTried = true;
        const r = await renewToken();
        if (r.ok) { st.queue.unshift(task); saveState(st); continue; }
        reason = r.reason;
      }
      // Token refusé, ou échec de la toute première tâche : la synchro s'arrête là.
      if (e.errorcode === 'invalidtoken' || e.errorcode === 'noconfig' || name === 'base') {
        setMeta('sync_error', reason ? `${e.message} (renouvellement automatique : ${reason})` : e.message);
        endSync(st, { fatal: e.errorcode || e.message });
        if (e.errorcode === 'invalidtoken') await notifyTokenExpired(reason).catch(() => {});
        return { done: true, fatal: e.message };
      }
      st.stats.errors++;
    }
    if (!st.queue.length || !loadState()) break;
    saveState(st);
    await pause();
  }
  return { done: !loadState() };
}

// Synchro complète d'une traite (Node, scripts, tests) ; rend les compteurs.
export async function syncAll({ reason = 'manual' } = {}) {
  startSync(reason);
  while (!(await stepSync()).done);
  try { return JSON.parse(getMeta('sync_last') || '{}'); } catch { return {}; }
}

// Un passage du planificateur : lance une synchro si la dernière est trop ancienne, avance la file, envoie les rappels.
// Rend { done: false } quand il reste des tâches (le Worker se rappelle alors tout de suite).
export async function tick(opts = {}) {
  let r;
  try {
    r = await runTick(opts);
    return r;
  } finally {
    // Pas sur une tranche qui a épuisé son budget d'appels : le plafond d'appels sortants d'une invocation Worker est proche.
    if (!r || r.done) {
      await checkUpdate().catch(() => {});
      await checkBroadcast().catch(() => {});
    }
  }
}

async function runTick({ budget = Infinity, minutes = 45 } = {}) {
  if (!isSyncing() && nowSec() - (Number(getMeta('sync_finished')) || 0) >= minutes * 60) startSync('planifiée');
  const r = isSyncing() ? await stepSync({ budget }) : { done: true, idle: true };
  // Une synchro qui vient d'aboutir a déjà envoyé les rappels ; après un échec (token expiré, eCampus en panne), ils partent ici.
  if (r.done && !r.idle && !r.fatal) return r;
  // Pas avant la première synchro : les devoirs qu'elle apporte passeraient pour nouveaux.
  if (!isSyncing() && getMeta('sync_finished')) await runNotifications().catch(() => {});
  return r;
}

// Relit un seul devoir (utilisé aussi après un dépôt).
export async function syncSubmission(assignId, now = nowSec()) {
  const st = await call('mod_assign_get_submission_status', { assignid: assignId });
  const sub = st.lastattempt?.submission;
  const plug = (t) => sub?.plugins?.find((p) => p.type === t);
  const files = (plug('file')?.fileareas?.[0]?.files || []).map((f) => ({ name: f.filename, size: f.filesize, url: f.fileurl, time: f.timemodified }));
  const txt = plug('onlinetext')?.editorfields?.[0]?.text ?? null;
  rt.sql.prepare(`INSERT INTO submissions(assign_id,status,can_edit,modified,files_json,onlinetext,synced_at) VALUES(?,?,?,?,?,?,?)
    ON CONFLICT(assign_id) DO UPDATE SET status=excluded.status, can_edit=excluded.can_edit, modified=excluded.modified,
      files_json=excluded.files_json, onlinetext=excluded.onlinetext, synced_at=excluded.synced_at`)
    .run(assignId, sub?.status ?? 'new', st.lastattempt?.canedit ? 1 : 0, sub?.timemodified ?? null, JSON.stringify(files), txt, now);
}

export const lastSync = () => ({ finished: Number(getMeta('sync_finished')) || null, error: getMeta('sync_error') || null });
