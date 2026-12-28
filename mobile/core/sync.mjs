// Synchronisation avec eCampus : la file de tâches est enregistrée en base (meta « sync_state ») et reprise si l'appli
// est tuée en cours de route. Les écrans ne lisent que la base ; la synchro la met à jour ensuite.
import { rt } from './runtime.mjs';
import { setMeta, getMeta } from './db.mjs';
import { call, sleep, hasToken } from './moodle.mjs';
import { groupTokens, isMine } from './groups.mjs';
import { syncTimetable } from './ical.mjs';
import { refreshReminders, tokenExpiredNotice, clearTokenNotice } from './reminders.mjs';
import { syncScodoc } from './scodoc.mjs';
import { renewToken } from './auth.mjs';

const STATUS_WINDOW = 30 * 86400; // statut détaillé : devoirs récents ou à venir seulement
const STALE_STATE = 2 * 3600; // une synchro commencée il y a plus longtemps est abandonnée

const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
export const decode = (s) => (s ?? '')
  .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
  .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
  .replace(/&(amp|lt|gt|quot|apos|nbsp);/g, (_, k) => ENT[k]);
// Une « < » jamais refermée est gardée telle quelle ; la lecture reste linéaire.
export const text = (html) => decode((html ?? '').replace(/<[^>]*(>?)/g, (tag, closed) => (closed ? ' ' : tag))).replace(/\s+/g, ' ').trim();

const pause = () => sleep(Number(rt.env.PAUSE_MS ?? 150));
const nowSec = () => Math.floor(Date.now() / 1000);

async function loadState() {
  const raw = await getMeta('sync_state');
  if (!raw) return null;
  try {
    const st = JSON.parse(raw);
    if (st?.t0 && nowSec() - st.t0 < STALE_STATE) return st;
  } catch { /* état illisible : abandonné */ }
  await setMeta('sync_state', '');
  return null;
}
const saveState = (st) => setMeta('sync_state', JSON.stringify(st));

// Synchro en cours dans ce processus (une seule à la fois).
let running = null;
export const isSyncing = async () => running !== null || (await loadState()) !== null;

// Démarre une synchro, ou reprend celle qu'une fermeture de l'appli a interrompue. Rend la promesse de fin, ou null sans token.
export async function startSync(reason = 'manuelle') {
  if (running) return running;
  if (!(await hasToken())) return null;
  let st = await loadState();
  if (!st) {
    st = {
      t0: nowSec(), reason, queue: ['base'], userid: null, courses: [], groups: {},
      events: [], calErrors: 0,
      stats: { courses: 0, assignments: 0, mine: 0, statuses: 0, contents: 0, events: 0, announcements: 0, notifications: 0, timetable: 0, errors: 0 },
    };
    await saveState(st);
    await setMeta('sync_started', st.t0);
  }
  running = runSteps(st).finally(() => { running = null; rt.onSync?.('fin'); });
  rt.onSync?.('début');
  return running;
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
    const res = await call('mod_assign_get_assignments', { courseids: st.courses.map((c) => c.id) });
    const upAssign = `INSERT INTO assignments(id,cmid,course_id,name,intro_html,attachments_json,allowfrom,duedate,cutoff,direct,requires_statement,
        max_files,max_bytes,filetypes,file_enabled,text_enabled,mine,first_seen,synced_at)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
      ON CONFLICT(id) DO UPDATE SET cmid=excluded.cmid, course_id=excluded.course_id, name=excluded.name, intro_html=excluded.intro_html,
        attachments_json=excluded.attachments_json, allowfrom=excluded.allowfrom, duedate=excluded.duedate, cutoff=excluded.cutoff, direct=excluded.direct,
        requires_statement=excluded.requires_statement, max_files=excluded.max_files, max_bytes=excluded.max_bytes, filetypes=excluded.filetypes,
        file_enabled=excluded.file_enabled, text_enabled=excluded.text_enabled, mine=excluded.mine, synced_at=excluded.synced_at`;
    const knownStatus = new Map((await rt.db.all('SELECT assign_id, synced_at FROM submissions')).map((r) => [r.assign_id, r.synced_at]));
    const toStatus = [];
    await rt.db.tx(async (t) => {
      for (const c of res.courses) {
        for (const a of c.assignments) {
          const cfg = (plugin, name) => a.configs.find((x) => x.plugin === plugin && x.name === name)?.value;
          const mine = isMine(a.name, new Set(st.groups[c.id] ?? [])) ? 1 : 0;
          await t.run(upAssign, a.id, a.cmid, c.id, a.name, a.intro || '',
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

  // Contenu des cours : sections, fichiers, liens, textes. Gardé en entier : tout reste lisible hors ligne.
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
    await rt.db.tx(async (t) => {
      await t.exec('DELETE FROM calendar_events');
      for (const e of events.values()) await t.run('INSERT INTO calendar_events(id,name,timestart,course_id,kind,module,url,overdue) VALUES(?,?,?,?,?,?,?,?)', e.id, e.name, e.timestart, e.course, e.kind, e.module, e.url, e.overdue);
    });
    st.stats.events = events.size;
    st.events = [];
  },

  // Annonces : forums « news » qui ont des discussions.
  async forums(st) {
    const forums = await call('mod_forum_get_forums_by_courses', { courseids: st.courses.map((c) => c.id) });
    st.queue.splice(st.queue.indexOf('notifs'), 0, ...forums.filter((f) => f.type === 'news' && f.numdiscussions > 0).map((f) => `disc:${f.id}:${f.course}`));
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
    await rt.db.tx(async (t) => {
      await t.exec('DELETE FROM notifications');
      for (const n of r.notifications) await t.run('INSERT INTO notifications(id,subject,url,created,is_read) VALUES(?,?,?,?,?)', n.id, decode(n.smallmessage || n.subject), n.contexturl || null, n.timecreated, n.read ? 1 : 0);
    });
    st.stats.notifications = r.notifications.length;
  },

  // Emploi du temps : une panne de Celcat ne fait pas échouer la synchro (erreur gardée dans meta ical_error).
  async ical(st) {
    try { st.stats.timetable = (await syncTimetable()).events ?? 0; } catch { st.stats.errors++; }
  },

  // Bulletin ScoDoc (identifiants gardés seulement) : une panne ne fait pas échouer la synchro (erreur dans meta scodoc_error).
  async scodoc() {
    await syncScodoc().catch(() => {});
  },

  async finish(st) {
    await setMeta('sync_finished', nowSec());
    await setMeta('sync_error', '');
    await clearTokenNotice();
    await endSync(st);
    // Rappels refaits d'après les données fraîches ; une panne des notifications ne fait pas échouer la synchro.
    await refreshReminders().catch(() => {});
  },
};

async function endSync(st, extra = {}) {
  await setMeta('sync_last', JSON.stringify({ reason: st.reason, ...st.stats, ...extra }));
  await setMeta('sync_state', '');
}

// Exécute la file jusqu'au bout. L'état est enregistré après chaque tâche : une appli tuée reprend à la tâche suivante.
async function runSteps(st) {
  while (st.queue.length) {
    const [name, ...args] = st.queue[0].replace(/#retry$/, '').split(':');
    const task = st.queue.shift();
    try {
      await TASKS[name](st, ...args);
    } catch (e) {
      // Token refusé : une reconnexion automatique (identifiants gardés) par synchro, puis la même tâche est rejouée.
      if (e.errorcode === 'invalidtoken' && !st.renewed) {
        st.renewed = true;
        if ((await renewToken().catch(() => ({ ok: false }))).ok) { st.queue.unshift(task); await saveState(st); continue; }
      }
      // Token refusé, réseau absent dès la première tâche : la synchro s'arrête là, les données locales restent intactes.
      if (e.errorcode === 'invalidtoken' || e.errorcode === 'noconfig' || name === 'base') {
        await setMeta('sync_error', e.errorcode === 'invalidtoken' ? 'invalidtoken' : e.message);
        await endSync(st, { fatal: e.errorcode || e.message });
        if (e.errorcode === 'invalidtoken') await tokenExpiredNotice().catch(() => {});
        return { done: true, fatal: e.errorcode || e.message };
      }
      // Une tâche qui échoue sur le réseau est retentée une fois, juste avant « finish » (marque « #retry »).
      if ((e.errorcode === 'network' || e.errorcode === 'timeout') && !task.endsWith('#retry') && name !== 'finish') st.queue.splice(-1, 0, `${task}#retry`);
      st.stats.errors++;
    }
    if (!st.queue.length) break;
    await saveState(st);
    await pause();
  }
  return { done: true };
}

// Remise qui compte pour l'étudiant : celle du groupe sur un devoir rendu en équipe (teamsubmission, la sienne y reste
// vide), sinon la sienne.
export const submissionOf = (st) => st.lastattempt?.teamsubmission ?? st.lastattempt?.submission;
export const pluginOf = (sub, type) => sub?.plugins?.find((p) => p.type === type);

// Relit un seul devoir (utilisé aussi après un dépôt).
export async function syncSubmission(assignId, now = nowSec()) {
  const st = await call('mod_assign_get_submission_status', { assignid: assignId });
  const sub = submissionOf(st);
  const plug = (t) => pluginOf(sub, t);
  const files = (plug('file')?.fileareas?.[0]?.files || []).map((f) => ({ name: f.filename, size: f.filesize, url: f.fileurl, time: f.timemodified }));
  const txt = plug('onlinetext')?.editorfields?.[0]?.text ?? null;
  await rt.db.run(`INSERT INTO submissions(assign_id,status,can_edit,modified,files_json,onlinetext,synced_at) VALUES(?,?,?,?,?,?,?)
    ON CONFLICT(assign_id) DO UPDATE SET status=excluded.status, can_edit=excluded.can_edit, modified=excluded.modified,
      files_json=excluded.files_json, onlinetext=excluded.onlinetext, synced_at=excluded.synced_at`,
  assignId, sub?.status ?? 'new', st.lastattempt?.canedit ? 1 : 0, sub?.timemodified ?? null, JSON.stringify(files), txt, now);
}

export const lastSync = async () => ({ finished: Number(await getMeta('sync_finished')) || null, error: (await getMeta('sync_error')) || null });
