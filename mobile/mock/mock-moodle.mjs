import { readFile } from 'node:fs/promises';
import { md5 } from '../../core/md5.mjs';
import { paramFile, phpBasename, typeAllowed } from '../../core/moodlefile.mjs';
// Faux eCampus pour les tests : mêmes fonctions web service que le vrai, données inventées.
// mockMoodle() rend { handle(request) -> Response, state } ; lancé seul, il écoute sur le port MOCK_PORT (8788 par défaut).
export const MOCK_TOKEN = '0123456789abcdef0123456789abcdef';

// samlStyle : forme de la passerelle après le CAS : 'plain' (formulaire en guillemets doubles), 'single' (guillemets simples),
// 'meta' (redirection meta refresh), 'js' (redirection JavaScript), 'consent' (page de consentement façon Shibboleth avant la passerelle), 'dead' (page sans suite, pour tester le diagnostic), 'titre' (page sans suite dont le titre contient « refusé »).
// Contenu hostile servi par /__evil?on=1 (audit) : chaque morceau, s'il s'exécutait, poserait window.__pwned.
const EVIL = '<p>Consigne piégée</p><script>window.__pwned="script"</script><img src=x onerror="window.__pwned=\'img\'">'
  + '<svg onload="window.__pwned=\'svg\'"></svg><a id="jl" href="javascript:window.__pwned=\'lien\'">clic</a>'
  + '<iframe srcdoc="<script>parent.__pwned=\'iframe\'</script>"></iframe><details open ontoggle="window.__pwned=\'details\'">d</details>'
  + '<a href="intent://x#Intent;package=com.evil;end">intent</a><img src="https://tracker.example/p.gif">';

// Corps de N Ko envoyé par morceaux de 64 Ko au débit demandé (téléchargement long, que l'on peut couper).
function slowBody({ kb, kbps }) {
  let sent = 0;
  const chunk = new Uint8Array(64 * 1024).fill(0x25);
  const stream = new ReadableStream({
    async pull(ctl) {
      if (sent >= kb * 1024) { ctl.close(); return; }
      const n = Math.min(chunk.length, kb * 1024 - sent);
      await new Promise((r) => setTimeout(r, (n / 1024 / kbps) * 1000));
      ctl.enqueue(chunk.subarray(0, n));
      sent += n;
    },
  });
  return new Response(stream, { headers: { 'content-type': 'application/pdf', 'content-length': String(kb * 1024) } });
}

// Absences et retards tels que la passerelle les joint au relevé, dans ses deux formats : lus dans ScoDoc, ou tenus par la
// passerelle (« passerelle » : justifie en texte, matière en texte, pas de dateFin). `extra` : absences de plus, à justifier.
function fakeAbsences(format, extra = 0) {
  const local = format === 'passerelle';
  const entry = (date, debut, fin, statut, justifie, matiere) => [date, {
    debut, fin, statut, justifie: local ? String(justifie) : justifie, enseignant: 'PROF-FICTIF',
    ...(local ? { matiere: 'R101', matiereComplet: matiere === 501 ? 'R101 - Cours fictif 1' : String(matiere) }
      : { idAbs: debut, idJustif: justifie ? [7] : [], matiereComplet: matiere, dateFin: date }),
  }];
  const list = [entry('2026-12-16', 8, 10, 'absent', false, 501), entry('2026-12-16', 14, 16, 'present', false, 501),
    entry('2026-12-09', 10.5, 12, 'retard', false, 'Non défini'), entry('2026-11-24', 8, 18, 'absent', true, 999),
    ...Array.from({ length: extra }, (_, i) => entry(`2026-12-${18 + i}`, 14, 16, 'absent', false, 'Non défini'))];
  const absences = {};
  for (const [date, a] of list) (absences[date] ??= []).push(a);
  const n = (demi) => ({ journee: demi / 2, demi, heure: demi * 4, compte: demi });
  return { absences, totauxAbsences: { present: n(1), retard: { ...n(1), justifie: n(0), non_justifie: n(1) },
    absent: { ...n(3 + extra), justifie: n(2), non_justifie: n(1 + extra) }, total: n(5 + extra) } };
}

// Retour du professeur tel que mod_assign_get_submission_status le renvoie (Moodle 4.5, bloc « feedback ») : note mise en
// forme, date, commentaire (plugin « comments »), fichiers de retour (« file ») et PDF annoté (« editpdf », zone « download » ;
// ses autres zones sont des fichiers de travail, dont les images de chaque page). f : { grade, comment, files }.
function feedbackBlock(base, id, f) {
  const at = f.date ?? Math.floor(Date.now() / 1000);
  const file = (component, area, filename) => ({ filename, filepath: '/', filesize: 14, mimetype: 'application/pdf', isexternalfile: false,
    fileurl: `${base}/webservice/pluginfile.php/1/${component}/${area}/${id}/${filename}`, timemodified: at });
  const area = (component, name, files) => ({ area: name, files: files.map((n) => file(component, name, n)) });
  return {
    ...(f.grade == null ? {} : { grade: { id: 800 + id, assignment: id, userid: 42, attemptnumber: f.attempt ?? 0, timecreated: at, timemodified: at, grader: -1, grade: '14.00000' } }),
    gradefordisplay: f.grade?.replace(' / ', '&nbsp;/&nbsp;') ?? null,
    gradeddate: f.grade == null ? null : at,
    plugins: [
      { type: 'comments', name: 'Feedback comments', fileareas: [area('assignfeedback_comments', 'feedback', [])],
        editorfields: [{ name: 'comments', description: 'Feedback comments', text: f.comment ?? '', format: 1 }] },
      { type: 'file', name: 'Feedback files', fileareas: [area('assignfeedback_file', 'feedback_files', f.files ? ['corrige.pdf'] : [])] },
      { type: 'editpdf', name: 'Annotate PDF', fileareas: [area('assignfeedback_editpdf', 'download', f.files ? ['annote.pdf'] : []),
        area('assignfeedback_editpdf', 'pages', f.files ? ['image_page0.png'] : [])] },
    ],
  };
}

export function mockMoodle({ courses = 6, assignmentsPerCourse = 3, token = MOCK_TOKEN, samlStyle = 'plain' } = {}) {
  const day = 86400;
  const now = () => Math.floor(Date.now() / 1000);
  // Origine des échéances, fixée au premier appel (comme sur un vrai serveur, une échéance ne bouge pas d'une synchro à
  // l'autre).
  let origin = null;
  const epoch = () => (origin ??= now());
  // Token en vigueur : /__rotate?to=<32 hex> le change (le token précédent devient invalide, la connexion rend le nouveau).
  let valid = token;
  // fileTime / fileBody : version du support de cours ; /__touch en publie une nouvelle (fichier modifié sur eCampus).
  const state = { calls: 0, byFunction: {}, saved: [], drafts: new Map(), submitted: [], invalid: [], fileTime: 1798000000, fileBody: 'contenu fictif', extraAssign: 0, opts: new Map(), feedback: new Map() };
  const course = (i) => ({ id: 100 + i, fullname: `2026_Cours fictif ${i}_(RT1R${String(i).padStart(2, '0')})`, shortname: `RT1R${String(i).padStart(2, '0')}`, enddate: state.course.get(100 + i)?.enddate ?? now() + 200 * day });
  // Devoirs ajoutés par /__newassign : numéros propres à ce lancement du faux eCampus, jamais déjà vus par l'appli.
  const extraBase = 20000 + (Date.now() % 100000) * 10;

  // Ce que le prof change, par numéro : assign.get(id) = { duedate, extension (prolongation propre à l'étudiant), removed, access } ;
  // access : 'hidden' (caché par le prof) ou 'restricted' (accès restreint, encore annoncé sur la page du cours). Moodle ne donne alors pas
  // le devoir mais un avertissement « module » (itemid : cmid), et core_course_get_contents ne cite que le second (uservisible faux).
  // course.get(id) = { enddate, warning (cours illisible : avertissement, absent de « courses »), empty (cours absent de la réponse, sans avertissement) }.
  // quizzes : tests { cmid, course, name, closes, done } ; un test terminé (done) n'a plus d'évènement à action, comme sur Moodle.
  state.assign = new Map(); state.course = new Map(); state.quizzes = [];
  const aid = (ci, k) => (k < assignmentsPerCourse ? 1000 + ci * 10 + k : extraBase + k - assignmentsPerCourse);
  // /__newassign publie un devoir de plus dans le premier cours (test des alertes « nouveau devoir »).
  const assignments = (c, ci) => Array.from({ length: assignmentsPerCourse + (ci === 1 ? state.extraAssign : 0) }, (_, k) => ({
    id: aid(ci, k), cmid: k < assignmentsPerCourse ? 5000 + ci * 10 + k : aid(ci, k) + 100000, name: k === 2 ? `TP${ci} groupe A2` : `Devoir ${ci}.${k}`,
    intro: state.evil && ci === 1 && k === 0 ? EVIL : `<p>Consigne du devoir ${ci}.${k}</p>`, introattachments: [], duedate: state.assign.get(aid(ci, k))?.duedate ?? epoch() + (k + 1) * 2 * day, cutoffdate: 0, allowsubmissionsfromdate: 0,
    submissiondrafts: 0, requiresubmissionstatement: 0, teamsubmission: state.opts.get(aid(ci, k))?.team ? 1 : 0,
    configs: [
      { plugin: 'file', name: 'enabled', value: '1' }, { plugin: 'file', name: 'maxfilesubmissions', value: '3' },
      { plugin: 'file', name: 'maxsubmissionsizebytes', value: '10485760' }, { plugin: 'file', name: 'filetypeslist', value: ci === 3 && k === 1 ? 'image' : '.pdf .zip' },
      { plugin: 'onlinetext', name: 'enabled', value: state.opts.get(aid(ci, k))?.text ? '1' : '0' },
    ],
  })).filter((a) => !state.assign.get(a.id)?.removed);
  // Calculée à chaque appel : sur un Worker, Date.now() vaut 0 tant qu'aucune requête n'a commencé.
  const getList = () => Array.from({ length: courses }, (_, i) => course(i + 1));

  // Paramètres acceptés par fonction, clés aplaties comme dans la requête REST. Comme Moodle (validate_parameters) :
  // clé inconnue, paramètre requis absent ou entier mal formé -> invalidparameter. « i » : entier, « s » : texte, « b » : booléen.
  const SCHEMAS = {
    core_webservice_get_site_info: { optional: [[/^serviceshortnames\[\d+\]$/, 's']] },
    core_enrol_get_users_courses: { required: [['userid', 'i']], optional: [['returnusercount', 'b']] },
    core_group_get_course_user_groups: { optional: [['courseid', 'i'], ['userid', 'i'], ['groupingid', 'i']] },
    mod_assign_get_assignments: { optional: [[/^courseids\[\d+\]$/, 'i'], [/^capabilities\[\d+\]$/, 's'], ['includenotenrolledcourses', 'b']] },
    mod_assign_get_submission_status: { required: [['assignid', 'i']], optional: [['userid', 'i'], ['groupid', 'i']] },
    core_course_get_contents: { required: [['courseid', 'i']], optional: [[/^options\[\d+\]\[(name|value)\]$/, 's']] },
    core_calendar_get_calendar_monthly_view: { required: [['year', 'i'], ['month', 'i']], optional: [['courseid', 'i'], ['categoryid', 'i'], ['includenavigation', 'b'], ['mini', 'b'], ['day', 'i'], ['view', 's']] },
    core_calendar_get_action_events_by_timesort: { optional: [['timesortfrom', 'i'], ['timesortto', 'i'], ['aftereventid', 'i'], ['limitnum', 'i'], ['limittononsuspendedevents', 'b'], ['userid', 'i'], ['searchvalue', 's']] },
    mod_forum_get_forums_by_courses: { optional: [[/^courseids\[\d+\]$/, 'i']] },
    mod_forum_get_forum_discussions: { required: [['forumid', 'i']], optional: [['sortorder', 'i'], ['page', 'i'], ['perpage', 'i'], ['groupid', 'i']] },
    message_popup_get_popup_notifications: { required: [['useridto', 'i']], optional: [['newestfirst', 'b'], ['limit', 'i'], ['offset', 'i']] },
    mod_assign_save_submission: { required: [['assignmentid', 'i']], optional: [['plugindata[files_filemanager]', 'i'], [/^plugindata\[onlinetext_editor\]\[(text|format|itemid)\]$/, 's']] },
    mod_assign_submit_for_grading: { required: [['assignmentid', 'i'], ['acceptsubmissionstatement', 'b']] },
    mod_assign_remove_submission: { required: [['userid', 'i'], ['assignid', 'i']] },
    core_files_get_unused_draft_itemid: {},
  };
  const TYPE_OK = { i: (v) => /^-?\d+$/.test(v), s: () => true, b: (v) => /^(0|1|true|false)$/.test(v) };
  function invalidParams(fn, p) {
    const schema = SCHEMAS[fn];
    if (!schema) return null;
    const rules = [...(schema.required ?? []), ...(schema.optional ?? [])];
    for (const [k, v] of Object.entries(p)) {
      if (['wstoken', 'wsfunction', 'moodlewsrestformat'].includes(k)) continue;
      const rule = rules.find(([name]) => (typeof name === 'string' ? name === k : name.test(k)));
      if (!rule) return `Unexpected keys (${k}) detected in parameter array.`;
      if (!TYPE_OK[rule[1]](v)) return `${k} => Invalid parameter value detected`;
    }
    for (const [name] of schema.required ?? []) if (!(name in p)) return `Missing required key in single structure: ${name}`;
    return null;
  }

  const findAssign = (id) => getList().flatMap((c, i) => assignments(c, i + 1)).find((x) => x.id === id);
  const quizEvents = () => state.quizzes.map((q) => ({ id: 800000 + q.cmid, name: `${q.name} se termine`, activityname: q.name, timestart: q.closes, timesort: q.closes, course: { id: q.course }, eventtype: 'close', modulename: 'quiz', instance: q.cmid, url: `${state.base}/mod/quiz/view.php?id=${q.cmid}`, overdue: false, done: !!q.done }));
  // Une prolongation ajoute un évènement personnel (« extension ») ; celui de l'échéance d'origine reste.
  const extensionEvents = () => getList().flatMap((c, i) => assignments(c, i + 1)).filter((a) => state.assign.get(a.id)?.extension).map((a) => ({ id: 900000 + a.id, name: `Prolongation pour ${a.name}`, activityname: a.name, timestart: state.assign.get(a.id).extension, eventtype: 'extension', modulename: 'assign', instance: a.cmid, url: `${state.base}/mod/assign/view.php?id=${a.cmid}`, overdue: false }));
  const fns = {
    core_webservice_get_site_info: () => ({ userid: 42, sitename: 'Faux eCampus', release: '4.5 (fictif)', functions: [] }),
    core_enrol_get_users_courses: () => getList(),
    core_group_get_course_user_groups: () => ({ groups: [{ name: 'Groupe B1' }] }),
    mod_assign_get_assignments: (p) => {
      // Comme Moodle : un cours refusé manque dans « courses » et porte un avertissement.
      const asked = Object.entries(p).filter(([k]) => k.startsWith('courseids[')).map(([, v]) => Number(v));
      const list = getList().map((c, i) => ({ id: c.id, assignments: assignments(c, i + 1) })).filter((c) => !asked.length || asked.includes(c.id));
      const blocked = list.flatMap((c) => c.assignments).filter((a) => state.assign.get(a.id)?.access);
      for (const c of list) c.assignments = c.assignments.filter((a) => !blocked.includes(a));
      return {
        courses: list.filter((c) => !state.course.get(c.id)?.warning && !state.course.get(c.id)?.empty),
        warnings: list.filter((c) => state.course.get(c.id)?.warning).map((c) => ({ item: 'course', itemid: c.id, warningcode: '1', message: 'No access rights in course context' }))
          .concat(blocked.map((a) => ({ item: 'module', itemid: a.cmid, warningcode: '1', message: 'No access rights in module context' }))),
      };
    },
    mod_assign_get_submission_status: (p) => {
      const saved = state.saved.filter((s) => s.assign === Number(p.assignid)).at(-1);
      const a = findAssign(Number(p.assignid));
      const files = (saved?.files ?? []).map((f) => ({ filename: f.name, filepath: '/', filesize: f.bytes.length, mimetype: 'application/octet-stream', isexternalfile: false,
        fileurl: `${state.base}/webservice/pluginfile.php/1/assignsubmission_file/submission_files/${saved.area}/${encodeURIComponent(f.name)}`, timemodified: (saved.at ??= now()) }));
      const status = !saved || saved.removed ? 'new' : a?.submissiondrafts && !state.submitted.includes(Number(p.assignid)) ? 'draft' : 'submitted';
      const extensionduedate = state.assign.get(Number(p.assignid))?.extension ?? null;
      const closed = a?.cutoffdate && Math.max(a.cutoffdate, extensionduedate) < now();
      const plugins = [{ type: 'file', name: 'File submissions', fileareas: [{ area: 'submission_files', files }] }];
      if (a?.configs.some((c) => c.plugin === 'onlinetext' && c.value === '1')) plugins.push({ type: 'onlinetext', name: 'Online text', editorfields: [{ name: 'onlinetext', text: saved?.text ?? '', format: 1 }] });
      if (state.opts.get(Number(p.assignid))?.audio) plugins.push({ type: 'onlineaudio', name: 'Enregistrement audio' });
      plugins.push({ type: 'comments', name: 'Submission comments' });
      const submission = { status, timemodified: now(), plugins };
      const fb = state.feedback.get(Number(p.assignid));
      const feedback = fb ? { feedback: feedbackBlock(state.base, Number(p.assignid), fb) } : {};
      // Devoir d'équipe, comme Moodle : la remise du groupe est dans teamsubmission ; celle de l'étudiant reste vide.
      if (a?.teamsubmission) return { lastattempt: { canedit: !closed, extensionduedate, cansubmit: false, submissiongroup: 1, submission: { status: 'new', timemodified: now(), plugins: [] }, teamsubmission: submission }, ...feedback };
      return { lastattempt: { canedit: !closed, extensionduedate, cansubmit: status === 'draft', submission }, ...feedback };
    },
    core_course_get_contents: (p) => [{ id: 1, name: 'Général', summary: '', modules: [
      { id: 5000 + (Number(p.courseid) - 100) * 10, name: 'Un devoir', modname: 'assign', url: `${state.base}/mod/assign/view.php?id=${5000 + (Number(p.courseid) - 100) * 10}`, description: '', contents: [], uservisible: !state.assign.get(1000 + (Number(p.courseid) - 100) * 10)?.access },
      { id: 9000 + Number(p.courseid), name: 'Support de cours', modname: 'resource', url: `${state.base}/mod/resource/view.php?id=${9000 + Number(p.courseid)}`, description: '',
        contents: [{ type: 'file', filename: 'support.pdf', filesize: state.big ? state.big.kb * 1024 : state.fileBody.length, fileurl: `${state.base}/pluginfile.php/1/mod_resource/content/0/support.pdf`, timemodified: state.fileTime }] },
    ].filter((m) => m.modname !== 'assign' || !(state.assign.get(1000 + (Number(p.courseid) - 100) * 10)?.removed || state.assign.get(1000 + (Number(p.courseid) - 100) * 10)?.access === 'hidden')) }],
    core_calendar_get_calendar_monthly_view: (p) => ({ weeks: [{ days: [{ events: [...(Number(p.month) === new Date().getUTCMonth() + 1
      ? [{ id: 700 + Number(p.month), name: 'Devoir 1.0 doit être rendu', timestart: epoch() + 2 * day, course: { id: 101 }, eventtype: 'due', modulename: 'assign', url: `${state.base}/mod/assign/view.php?id=5010`, overdue: false }] : []), ...quizEvents().filter((e) => new Date(e.timestart * 1000).getUTCMonth() + 1 === Number(p.month)), ...extensionEvents().filter((e) => new Date(e.timestart * 1000).getUTCMonth() + 1 === Number(p.month))] }] }] }),
    // Évènements qui demandent encore une action, triés par échéance ; 50 au plus par réponse.
    core_calendar_get_action_events_by_timesort: (p) => {
      if (Number(p.limitnum ?? 20) < 1 || Number(p.limitnum ?? 20) > 50) return { exception: 'moodle_exception', errorcode: 'error', message: 'Limit must be between 1 and 50 (inclusive)' };
      let list = quizEvents().filter((e) => !e.done && e.timesort > now() && e.timesort >= Number(p.timesortfrom ?? 0) && e.timesort <= Number(p.timesortto ?? Infinity)).sort((a, b) => a.timesort - b.timesort || a.id - b.id);
      if (Number(p.aftereventid)) list = list.slice(list.findIndex((e) => e.id === Number(p.aftereventid)) + 1);
      list = list.slice(0, Number(p.limitnum ?? 20)).map(({ done, ...e }) => ({ ...e, action: { name: 'Faire le test', url: e.url, itemcount: 1, actionable: true, showitemcount: false } }));
      return { events: list, firstid: list[0]?.id ?? null, lastid: list.at(-1)?.id ?? null };
    },
    mod_forum_get_forums_by_courses: () => getList().slice(0, 2).map((c) => ({ id: 300 + c.id, type: 'news', numdiscussions: 1, course: c.id })),
    mod_forum_get_forum_discussions: (p) => ({ discussions: [{ discussion: 900 + Number(p.forumid), name: 'Annonce fictive', message: state.evil ? EVIL : '<p>Bonjour</p>', userfullname: 'Prof Fictif', created: now(), timemodified: now() }] }),
    message_popup_get_popup_notifications: () => ({ notifications: [] }),
    // Comme Moodle : la soumission prend les fichiers de la seule zone de brouillon indiquée (files_filemanager).
    mod_assign_save_submission: (p) => {
      const area = Number(p['plugindata[files_filemanager]']);
      // Zone 0 : Moodle laisse les fichiers déjà déposés en place (file_postupdate_standard_filemanager).
      const files = area ? state.drafts.get(area) : state.saved.filter((s) => s.assign === Number(p.assignmentid)).at(-1)?.files ?? [];
      if (!files) return { exception: 'moodle_exception', errorcode: 'invaliddraftitemid', message: 'zone de brouillon inconnue' };
      const a = findAssign(Number(p.assignmentid));
      const cfg = (name) => a?.configs.find((c) => c.plugin === 'file' && c.name === name)?.value;
      const warn = (message) => [{ item: 'Faux eCampus', itemid: Number(p.assignmentid), warningcode: 'couldnotsavesubmission', message }];
      if (a?.cutoffdate && a.cutoffdate < now()) return warn('Ce devoir n\'accepte plus de remises.');
      if (files.length > Number(cfg('maxfilesubmissions') || 20)) return warn('Trop de fichiers.');
      const bad = files.find((f) => !typeAllowed(f.name, cfg('filetypeslist')));
      if (bad) return warn(`Le type du fichier « ${bad.name} » n'est pas accepté.`);
      const big = files.find((f) => f.bytes.length > Number(cfg('maxsubmissionsizebytes') || Infinity));
      if (big) return warn(`« ${big.name} » est trop volumineux.`);
      // Texte en ligne activé : Moodle enregistre aussi le texte, et échoue en base quand l'éditeur n'est pas envoyé.
      const text = a?.configs.some((c) => c.plugin === 'onlinetext' && c.value === '1');
      if (text && p['plugindata[onlinetext_editor][format]'] == null) return { exception: 'dml_write_exception', errorcode: 'dmlwriteexception', message: 'Error writing to database' };
      // Ni fichier ni texte dans l'envoi : refusé, le dépôt déjà fait reste.
      if (!(area && files.length) && !/[^\s]/.test((p['plugindata[onlinetext_editor][text]'] ?? '').replace(/<[^>]*>/g, ''))) return warn('Rien n\'a été remis.');
      state.drafts.delete(area);
      state.saved.push({ assign: Number(p.assignmentid), area, files, text: text ? p['plugindata[onlinetext_editor][text]'] ?? '' : undefined });
      return [];
    },
    mod_assign_submit_for_grading: (p) => { state.submitted.push(Number(p.assignmentid)); return []; },
    core_files_get_unused_draft_itemid: () => {
      const itemid = 100000 + Math.floor(Math.random() * 899999999);
      state.drafts.set(itemid, []);
      return { component: 'user', contextid: 5, userid: 42, filearea: 'draft', itemid, warnings: [] };
    },
    // Comme Moodle 4.5 et suivants : efface toute la remise, fichiers et texte, et le devoir redevient « nouveau ». state.noRemove :
    // site où la fonction n'est pas ouverte.
    mod_assign_remove_submission: (p) => {
      if (state.noRemove) return { exception: 'webservice_access_exception', errorcode: 'accessexception', message: 'Exception - Access to the function mod_assign_remove_submission() is not allowed.' };
      const id = Number(p.assignid), a = findAssign(id), saved = state.saved.filter((s) => s.assign === id).at(-1);
      const refused = (warningcode) => ({ status: false, warnings: [{ item: 'assign', itemid: id, warningcode, message: 'Refus fictif' }] });
      if (Number(p.userid) !== 42) return refused('couldnotremovesubmission');
      if (!saved || saved.removed) return refused('submissionnotfoundtoremove');
      if ((a?.cutoffdate && a.cutoffdate < now()) || (a?.submissiondrafts && state.submitted.includes(id))) return refused('couldnotremovesubmission');
      state.saved.push({ assign: id, area: 0, files: [], removed: true });
      return { status: true, warnings: [] };
    },
  };

  async function handle(request) {
    const url = new URL(request.url);
    // Adresse des fichiers : MOCK_BASE (serveur vu sous un autre nom, ex. 10.0.2.2 depuis un émulateur), sinon la première requête.
    state.base ??= globalThis.process?.env?.MOCK_BASE || url.origin;
    // ---- Connexion par établissement (SAML) puis CAS, comme sur le vrai eCampus : identifiant etudiant / mot-de-passe-fictif ----
    const origin = url.origin;
    const logged = /(?:^|;\s*)mock_session=1/.test(request.headers.get('cookie') ?? '');
    const page = (body, status = 200, headers = {}) => new Response(`<!doctype html><html><body>${body}</body></html>`, { status, headers: { 'content-type': 'text/html; charset=utf-8', ...headers } });
    const go = (to, status = 302, headers = {}) => new Response(null, { status, headers: { location: to, ...headers } });
    const SAML = 'PHNhbWw+dGVzdD09';
    // Comme Moodle, launch.php garde le passport de la demande (session) et signe le retour avec md5(adresse + passport).
    if (url.pathname === '/admin/tool/mobile/launch.php') {
      if (url.searchParams.get('passport')) state.passport = url.searchParams.get('passport');
      if (!logged) return go('/login/index.php', 303);
      const sig = state.badSignature ? 'f'.repeat(32) : md5(origin + (state.passport ?? ''));
      return go(`moodlemobile://token=${btoa(`${sig}:::${valid}`)}`);
    }
    if (url.pathname === '/login/index.php') {
      const wants = encodeURIComponent(`${origin}/admin/tool/mobile/launch.php?service=moodle_mobile_app`);
      return page(`<form action="${origin}/login/index.php" method="post"><input name="username"><input type="password" name="password"></form>
        <a class="login-identityprovider-btn" href="${origin}/auth/saml2/login.php?wants=${wants}&amp;idp=aaa">Université Paris-Saclay</a>
        <a class="login-identityprovider-btn" href="${origin}/auth/saml2/login.php?wants=${wants}&amp;idp=bbb">
          Université de Versailles St. Quentin en Yvelines</a>`);
    }
    if (url.pathname === '/auth/saml2/login.php') return go(`/cas/login?service=${encodeURIComponent(`${origin}/saml/bridge`)}`);
    if (url.pathname === '/cas/login') {
      const form = (msg = '') => page(`${msg}<form method="post" id="fm1" action="login"><input name="username"><input type="password" name="password">
        <input type="hidden" name="execution" value="e1s1"><input type="hidden" name="_eventId" value="submit"><input type="hidden" name="geolocation" value=""><button type="submit">Se connecter</button></form>
        <script>{ const f = document.getElementById('fm1'), b = f.querySelector('button'); b.disabled = true; // comme le CAS de l'UVSQ
          f.addEventListener('input', () => { b.disabled = !(f.username.value && f.password.value); }); }</script>`);
      if (request.method !== 'POST') return form();
      const f = new URLSearchParams(await request.text());
      if (f.get('password') === 'maintenance') return page('<h1>Maintenance</h1><p>Requête invalid pour le moment, réessayez plus tard.</p>', 503);
      const service = url.searchParams.get('service') ?? '';
      return f.get('username') === 'etudiant' && f.get('password') === 'mot-de-passe-fictif' && f.get('execution') === 'e1s1'
        ? (service.startsWith(`${origin}/scodoc`) ? go(`${service}?ticket=ST-2`)
          : samlStyle === 'meta' ? page(`<meta http-equiv="refresh" content="0; url=${origin}/saml/bridge?ticket=ST-1">`)
          : samlStyle === 'js' ? page(`<script>window.location.href = '${origin}/saml/bridge?ticket=ST-1';</script>`)
          : go(`${origin}/saml/bridge?ticket=ST-1`))
        : form('<p class="error">Mot de passe invalide</p>');
    }
    if (url.pathname === '/saml/bridge') {
      const val = SAML.replace('+', '&#x2B;').replace(/=/g, '&#x3D;');
      if (samlStyle === 'titre') return new Response('<html><head><title>Accès refusé</title></head><body>Maintenance en cours.</body></html>', { headers: { 'content-type': 'text/html' } });
      if (samlStyle === 'dead') return page('<h1>Merci de patienter</h1><p>Une erreur est survenue.</p>');
      if (samlStyle === 'consent') {
        return page(`<h1>Consentement de l'utilisateur</h1><form action="${origin}/idp/consent?execution=e1s2" method="post">
          <input type="checkbox" name="_shib_idp_consentIds" value="displayName" checked><input type="checkbox" name="_shib_idp_consentIds" value="mail" checked>
          <input type="radio" name="_shib_idp_consentOptions" value="_shib_idp_doNotRememberConsent" checked>
          <input type="radio" name="_shib_idp_consentOptions" value="_shib_idp_rememberConsent">
          <input type="radio" name="_shib_idp_consentOptions" value="_shib_idp_globalConsent">
          <button type="submit" name="_eventId_AttributeReleaseRejected" value="Refuser">Refuser</button>
          <button type="submit" name="_eventId_proceed" value="Accepter">Accepter</button></form>`);
      }
      if (samlStyle === 'single') return page(`<body onload='document.forms[0].submit()'><form method='POST' action='${origin}/auth/saml2/sp/saml2-acs.php'><input type='hidden' name='SAMLResponse' value='${val}'/><input type='hidden' name='RelayState' value='r1'/><noscript><input type='submit' value='Continuer'/></noscript></form></body>`);
      return page(`<form method="post" action="${origin}/auth/saml2/sp/saml2-acs.php"><input type="hidden" name="SAMLResponse" value="${val}"><input type="hidden" name="RelayState" value="r1"></form><script>document.forms[0].submit()</script>`);
    }
    if (url.pathname === '/idp/consent' && request.method === 'POST') {
      const f = new URLSearchParams(await request.text());
      const ok = f.has('_eventId_proceed') && !f.has('_eventId_AttributeReleaseRejected') && f.getAll('_shib_idp_consentIds').join() === 'displayName,mail'
        && f.getAll('_shib_idp_consentOptions').join() === '_shib_idp_doNotRememberConsent' && url.searchParams.get('execution') === 'e1s2';
      if (!ok) return page('consentement refusé ou incomplet', 403);
      return page(`<form method="post" action="${origin}/auth/saml2/sp/saml2-acs.php"><input type="hidden" name="SAMLResponse" value="${SAML.replace('+', '&#x2B;').replace(/=/g, '&#x3D;')}"><input type="hidden" name="RelayState" value="r1"></form>`);
    }
    if (url.pathname === '/auth/saml2/sp/saml2-acs.php' && request.method === 'POST') {
      const f = new URLSearchParams(await request.text());
      return f.get('SAMLResponse') === SAML ? go(`${origin}/admin/tool/mobile/launch.php?service=moodle_mobile_app`, 302, { 'set-cookie': 'mock_session=1; Path=/' }) : page('refusé', 403);
    }
    // ---- Faux site de bulletins (ScoDoc) derrière le même CAS ----
    // Comme le vrai : PHPSESSID posé dès la première page, changé après le ticket, puis doAuth.php rappelé sans ticket. Un
    // PHPSESSID envoyé en double (cookies de la WebView ajoutés aux requêtes natives) n'ouvre pas la session.
    const scLogged = (request.headers.get('cookie') ?? '').match(/PHPSESSID=[^;,\s]*/g)?.join() === 'PHPSESSID=ouverte';
    if (url.pathname === '/scodoc/services/doAuth.php') {
      if (url.searchParams.get('ticket')) {
        return go(`${origin}/scodoc/services/doAuth.php`, 302, { 'set-cookie': 'PHPSESSID=ouverte; Path=/' });
      }
      return scLogged ? new Response('ok') : go(`${origin}/cas/login?service=${encodeURIComponent(`${origin}/scodoc/services/doAuth.php`)}`, 302, { 'set-cookie': 'PHPSESSID=provisoire; Path=/' });
    }
    if (url.pathname === '/scodoc/services/data.php') {
      if (!scLogged) return Response.json({ redirect: 'login' });
      const q = url.searchParams.get('q');
      if (q === 'semestresEtudiant') return Response.json([{ formsemestre_id: 101, titre_num: 'Semestre 1 (fictif)', date_debut: '2026-09-01' }]);
      // Notes de la promo à une évaluation, sans nom : « too low » sous 6 notes ; l'IUT peut fermer cette lecture.
      if (q === 'listeNotes') {
        state.spreads = (state.spreads ?? 0) + 1;
        const list = { 1: [4.5, 6, 7.25, 8, 8.5, 9, 9.5, 10, 10, 10.5, 11, 11.5, 11.75, 12, 12, 12.5, 12.5, 13, 13.25, 13.5, 14, 14, 14.5, 15, 15.5, 16, 17, 18], 2: [2, 6, 7.25, 8, 8.5, 9, 9.5, 10, 10, 10.5, 11, 11.5, 11.75, 12, 12, 12.5, 12.5, 13, 13.25, 13.5, 14, 14, 14.5, 15, 15.5, 16, 17, 18], 3: ['too low'], 5: [4.5, 6, 7.25, 8, 8.5, 9, 9.5, 10, 10, 10.5, 11, 11.5, 11.75, 12, 12, 12.5, 12.5, 13, 13.25, 13.5, 14, 14, 14.5, 15, 15.5, 16, 17, 18] }[url.searchParams.get('eval')];
        return Response.json(list ?? { erreur: "L'histogramme n'est pas activé" });
      }
      // Réglages de la passerelle (avec l'identité de la session, que l'appli ne garde pas).
      if (q === 'donnéesAuthentification') {
        state.configReads = (state.configReads ?? 0) + 1;
        return Response.json({ session: 'etudiant', name: 'Étudiant Fictif', statut: 10, config: { afficher_absences: true, liste_dep_publi_absences: 'GEA,RT', ...state.absSetting } });
      }
      return Response.json({ ...fakeAbsences(state.absFormat, state.extraAbsence), 'relevé': { etudiant: { nom: 'FICTIF-NOM', code_ine: 'INE-FICTIF', date_naissance: '01/01/2000', dept_acronym: 'RT' }, publie: true, semestre: { numero: 1, annee_universitaire: '2026-2027', notes: { value: '13.50' }, rang: { value: '7', total: '28' }, etudiant_ine: 'INE-FICTIF', absences: { injustifie: 1, total: 3, metrique: '1/2 Jour.' } },
        ues: {
          'UE 1.1': { titre: 'Administrer les réseaux (fictif)', moyenne: { value: '14.10', moy: '11.90', rang: '4', total: '28' }, bonus: '00.60', malus: '00.00', ECTS: { acquis: 5, total: 17 },
            ressources: { R101: { coef: 4, moyenne: '14.00' } }, saes: { SAE11: { coef: 1, moyenne: '11.50' } } },
          'UE 1.2': { titre: 'Connecter les entreprises (fictif)', moyenne: { value: '11.40', moy: '12.30', rang: '15', total: '28' }, bonus: '00.15', malus: '00.00', ECTS: { acquis: 5, total: 3 },
            ressources: { R101: { coef: 4, moyenne: '14.00' }, R102: { coef: 1, moyenne: '00.00' } }, saes: { SAE11: { coef: 1, moyenne: '11.50' } } },
          'UE 1.3': { titre: 'Programmer (fictif)', moyenne: { value: '9.60', moy: '10.80', rang: '19', total: '28' }, bonus: '00.00', malus: '00.00', ECTS: { acquis: 0, total: 1 },
            ressources: {}, saes: { SAE11: { coef: 1, moyenne: '11.50' } } },
        },
        ressources: {
          R101: { id: 501, titre: 'Cours fictif 1', moyenne: {}, evaluations: [{ id: 1, description: 'Contrôle', date: '2026-10-07', coef: '1', note: { value: '14.00', min: '04.50', max: '18.00', moy: '12.10' }, poids: { 'UE 1.1': 1, 'UE 1.2': 0.5, 'UE 1.3': 0 } },
            ...(state.extraGrade ? [{ id: 2, description: 'Partiel fictif', date: '2026-12-16', coef: '2', note: { value: '9.00', min: '02.00', max: '16.50', moy: '10.40' }, poids: { 'UE 1.1': 1, 'UE 1.2': 0, 'UE 1.3': 0 } }] : [])] },
          R102: { titre: 'Cours fictif 2', moyenne: {}, evaluations: [{ id: 3, description: 'TP noté', date: '2026-11-12', coef: '1', note: { value: 'ABS', min: '06.00', max: '17.00', moy: '11.80' }, poids: { 'UE 1.1': 0, 'UE 1.2': 1, 'UE 1.3': 0 } }, { id: 4, description: 'Examen', coef: '2', note: { value: '~', min: '~', max: '~', moy: '~' }, poids: { 'UE 1.1': 0, 'UE 1.2': 1, 'UE 1.3': 0 } }, { id: 6, description: 'Évaluation bloquée', coef: '1', note: {}, poids: {} }] },
          R103: { titre: 'Cours fictif 3', moyenne: {}, evaluations: [] },
        },
        saes: { SAE11: { titre: 'Projet fictif', moyenne: {}, evaluations: [{ id: 5, description: 'Soutenance', date: '2026-12-02', coef: '1', note: { value: '11.50', min: '07.00', max: '15.50', moy: '12.00' }, poids: { 'UE 1.1': 0.3, 'UE 1.2': 0.3, 'UE 1.3': 0.4 } }] } } } });
    }
    // ---- Faux flux iCal de classe (DS, soutenance et TD à venir ; ?encours=1 : en plus, un cours déjà commencé) ----
    if (url.pathname === '/cal/ical/G1-FICTIF/schedule.ics') {
      const at = (h) => new Date((Math.floor(epoch() / 3600) + h) * 3600e3).toISOString().replace(/[-:]|\.\d{3}/g, '');
      const ev = (uid, h, summary, desc, dur = 1.5) => `BEGIN:VEVENT\r\nUID:${uid}\r\nDTSTART:${at(h)}\r\nDTEND:${at(h + dur)}\r\nSUMMARY:${summary}\r\nLOCATION:Amphi C\r\nDESCRIPTION:${desc}\r\nEND:VEVENT\r\n`;
      return new Response(`BEGIN:VCALENDAR\r\nVERSION:2.0\r\n${ev('ds-1', 60, 'R1.04 - Fondamentaux; DS', 'DUPONT Alex\\;Groupe B1')}${ev('sout-1', 120, 'SAE 1.01 - Hygiène informatique; Soutenance', 'Groupe B1')}${ev('td-1', 30, 'R1.04 - Fondamentaux; TD', 'MARTIN Léa\\;Groupe B1')}${url.searchParams.has('encours') ? ev('td-0', -1, 'R1.01 - Cours commencé; TD', 'MARTIN Léa\\;Groupe B1', 4) : ''}END:VCALENDAR\r\n`, { headers: { 'content-type': 'text/calendar; charset=utf-8' } });
    }
    // ---- Mise à jour de l'appli : /__update/<nom> redirige vers /__update/f/<nom> (comme les releases GitHub), servi depuis
    // MOCK_UPDATE_DIR (update.json et APK posés par le test) ; /__update-dev/ : canal dev, dossier « MOCK_UPDATE_DIR-dev ».
    // Absent : 404, comme une release pas encore publiée.
    const maj = url.pathname.match(/^\/__update(-dev)?\/(f\/)?([A-Za-z0-9._-]+)$/);
    if (maj) {
      const [, dev = '', direct, name] = maj;
      if (!direct) return new Response(null, { status: 302, headers: { location: `/__update${dev}/f/${name}` } });
      const dir = `${process.env.MOCK_UPDATE_DIR || `${process.env.HOME}/build/ecampus-mobile/update-test`}${dev}`;
      try {
        const data = await readFile(`${dir}/${name}`);
        return new Response(data, { headers: { 'content-type': name.endsWith('.json') ? 'application/json' : 'application/vnd.android.package-archive' } });
      } catch { return new Response('', { status: 404 }); }
    }
    if (url.pathname.startsWith('/__update')) return new Response('', { status: 404 });
    // Redirections : vers le flux (valable) ou vers une adresse interne (à refuser).
    if (url.pathname === '/cal/redirect-ok') return new Response(null, { status: 302, headers: { location: '/cal/ical/G1-FICTIF/schedule.ics' } });
    if (url.pathname === '/cal/redirect-interne') return new Response(null, { status: 302, headers: { location: 'http://169.254.169.254/latest/meta-data/' } });
    if (url.pathname === '/cal/panne.ics') return new Response('Bad Gateway', { status: 502 });
    if (url.pathname === '/cal/page.html') return new Response('<html>pas un calendrier</html>', { headers: { 'content-type': 'text/html' } });
    // /__slow?ms=N : chaque réponse attend N ms (réseau très lent) ; /__badsig?on=1 : signature de connexion fausse.
    // /__setsub?assign=ID&files=a.pdf,b.pdf : dépôt fait ailleurs (site web), pour tester les conflits.
    if (url.pathname === '/__evil') { state.evil = url.searchParams.get('on') === '1'; return Response.json({ ok: true, evil: state.evil }); }
    // /__assignopts?assign=ID&text=1&team=1&audio=1 : texte en ligne activé, devoir rendu en équipe, module de remise d'un tiers.
    if (url.pathname === '/__assignopts') {
      state.opts.set(Number(url.searchParams.get('assign')), { text: url.searchParams.get('text') === '1', team: url.searchParams.get('team') === '1', audio: url.searchParams.get('audio') === '1' });
      return Response.json({ ok: true });
    }
    // /__prof?assign=ID&due=H&ext=H&removed=1 : échéance et prolongation dans H heures (H négatif : passées ; ext=0 : retirée), devoir retiré ;
    // access=hidden, restricted ou vide : devoir caché, à accès restreint, ou de nouveau ouvert.
    // /__prof?course=ID&end=H&warning=1 : fin du cours dans H heures, cours illisible. /__quiz?cmid=ID&closes=H&done=1&name=… : test.
    if (url.pathname === '/__prof') {
      const q = url.searchParams, at = (k) => (q.has(k) ? now() + Math.round(Number(q.get(k)) * 3600) : undefined);
      const set = (map, id, v) => map.set(id, { ...map.get(id), ...Object.fromEntries(Object.entries(v).filter(([, x]) => x !== undefined)) });
      if (q.has('assign')) set(state.assign, Number(q.get('assign')), { duedate: at('due'), extension: q.get('ext') === '0' ? 0 : at('ext'), removed: q.has('removed') ? q.get('removed') === '1' : undefined, access: q.get('access') ?? undefined });
      if (q.has('course')) set(state.course, Number(q.get('course')), { enddate: at('end'), warning: q.has('warning') ? q.get('warning') === '1' : undefined });
      return Response.json({ ok: true });
    }
    if (url.pathname === '/__quiz') {
      const q = url.searchParams, cmid = Number(q.get('cmid') ?? 7001), old = state.quizzes.find((x) => x.cmid === cmid);
      state.quizzes = [...state.quizzes.filter((x) => x.cmid !== cmid), { cmid, course: Number(q.get('course') ?? 101), name: q.get('name') ?? old?.name ?? 'QCM fictif', closes: q.has('closes') ? now() + Math.round(Number(q.get('closes')) * 3600) : old?.closes ?? now() + 2 * day, done: q.get('done') === '1' }];
      return Response.json({ ok: true });
    }
    if (url.pathname === '/__setsub') {
      const files = (url.searchParams.get('files') || '').split(',').filter(Boolean).map((name) => ({ name: paramFile(name), bytes: new TextEncoder().encode(`déposé sur le site : ${name}`) }));
      state.saved.push({ assign: Number(url.searchParams.get('assign')), area: 100000 + Math.floor(Math.random() * 899999999), files, text: url.searchParams.get('text') ?? undefined });
      return Response.json({ ok: true });
    }
    if (url.pathname === '/__slowupload') { state.upKbps = Number(url.searchParams.get('kbps')) || 0; return Response.json({ ok: true, kbps: state.upKbps }); }
    // /__bigfile?kb=N&kbps=M : le support de cours devient un fichier de N Ko envoyé à M Ko/s (kb=0 : retour au petit).
    if (url.pathname === '/__bigfile') {
      const kb = Number(url.searchParams.get('kb')) || 0;
      state.big = kb ? { kb, kbps: Number(url.searchParams.get('kbps')) || 256 } : null;
      state.fileTime += 1;
      return Response.json({ ok: true, big: state.big });
    }
    // Messages de l'auteur (annonces.json) : /__annonces les sert, /__annoncer?id=…&title=…&body=… en publie un.
    if (url.pathname === '/__annonces') state.annoncesLues = (state.annoncesLues ?? 0) + 1;
    if (url.pathname === '/__annonces') return Response.json({ messages: state.annonces ?? [] });
    if (url.pathname === '/__annoncer') { const id = url.searchParams.get('id'); state.annonces = id ? [{ id, title: url.searchParams.get('title'), body: url.searchParams.get('body'), notify: true }] : []; return Response.json({ ok: true }); }
    // Note ajoutée au faux bulletin (alerte « Nouvelle note » du Worker) ; ?on=0 la retire.
    if (url.pathname === '/__grade') { state.extraGrade = url.searchParams.get('on') !== '0'; return Response.json({ ok: true, extraGrade: state.extraGrade }); }
    // /__feedback?assign=ID : le professeur note le devoir (avec commentaire et fichiers) ; &on=0 retire le retour.
    if (url.pathname === '/__feedback') {
      const id = Number(url.searchParams.get('assign'));
      if (url.searchParams.get('on') === '0') state.feedback.delete(id); else state.feedback.set(id, { grade: '14,00 / 20,00', comment: '<p>Bon travail, <b>revois</b> la conclusion.</p>', files: true });
      return Response.json({ ok: true });
    }
    // /__absence : une absence de plus, à justifier. /__absences?format=passerelle&publie=0 : autre format, non publiées.
    if (url.pathname === '/__absence') { state.extraAbsence = (state.extraAbsence ?? 0) + 1; return Response.json({ ok: true }); }
    if (url.pathname === '/__absences') {
      state.absFormat = url.searchParams.get('format') ?? 'scodoc';
      state.absSetting = url.searchParams.get('publie') === '0' ? { afficher_absences: false } : {};
      return Response.json({ ok: true });
    }
    if (url.pathname === '/__newassign') { state.extraAssign++; return Response.json({ ok: true }); }
    if (url.pathname === '/__touch') { state.fileTime += 3600; state.fileBody += ' (v2)'; return Response.json({ ok: true, fileTime: state.fileTime }); }
    if (url.pathname === '/__slow') { state.delay = Number(url.searchParams.get('ms')) || 0; return Response.json({ ok: true, delay: state.delay }); }
    if (url.pathname === '/__badsig') { state.badSignature = url.searchParams.get('on') === '1'; return Response.json({ ok: true }); }
    if (state.delay) await new Promise((r) => setTimeout(r, state.delay));
    if (url.pathname === '/__rotate') { valid = url.searchParams.get('to') || 'fedcba9876543210fedcba9876543210'; return Response.json({ ok: true }); }
    if (url.pathname === '/__stats') return Response.json({ calls: state.calls, byFunction: state.byFunction, saved: state.saved.length, invalid: state.invalid, annoncesLues: state.annoncesLues ?? 0 });
    if (url.pathname === '/__saved') return Response.json(state.saved.map((x) => ({ assign: x.assign, files: x.files.map((f) => ({ name: f.name, size: f.bytes.length })) })));
    const bad = (errorcode) => Response.json({ exception: 'moodle_exception', errorcode, message: errorcode });
    if (url.pathname === '/webservice/rest/server.php' && request.method === 'POST') {
      const p = Object.fromEntries(new URLSearchParams(await request.text()));
      state.calls++;
      state.byFunction[p.wsfunction] = (state.byFunction[p.wsfunction] ?? 0) + 1;
      if (p.wstoken !== valid) return bad('invalidtoken');
      const fn = fns[p.wsfunction];
      if (!fn) return bad('invalidfunction');
      const invalid = invalidParams(p.wsfunction, p);
      if (invalid) { state.invalid.push({ fn: p.wsfunction, invalid }); return Response.json({ exception: 'invalid_parameter_exception', errorcode: 'invalidparameter', message: 'Invalid parameter value detected', debuginfo: invalid }); }
      return Response.json(fn(p));
    }
    if (url.pathname === '/webservice/upload.php' && request.method === 'POST') {
      state.calls++;
      const form = await request.formData();
      if (form.get('token') !== valid) return Response.json({ error: 'invalidtoken' });
      const f = form.get('file_1');
      if (form.get('filearea') !== 'draft') return Response.json({ error: 'zone non prise en charge', errorcode: 'invalidparameter' });
      // Comme Moodle : itemid 0 crée une zone de brouillon neuve ; un autre itemid désigne la zone de ce numéro (créée si
      // besoin), où les fichiers s'ajoutent.
      let area = Number(form.get('itemid') || 0);
      if (area === 0) area = 100000 + Math.floor(Math.random() * 899999999);
      if (!state.drafts.has(area)) state.drafts.set(area, []);
      // Comme PHP puis upload.php : fin du chemin seulement, puis clean_param(PARAM_FILE).
      const filename = paramFile(phpBasename(f.name));
      if (!filename) return Response.json({ error: 'Nom de fichier invalide', errorcode: 'storedfileproblem' });
      const filepath = form.get('filepath') || '/';
      if (state.drafts.get(area).some((x) => x.name === filename)) return Response.json([{ filename, filepath, errortype: 'filenameexist', error: `Le fichier « ${filename} » existe déjà` }]);
      state.drafts.get(area).push({ name: filename, bytes: new Uint8Array(await f.arrayBuffer()) });
      return Response.json([{ component: 'user', contextid: 5, userid: '42', filearea: 'draft', filename, filepath, itemid: area, license: 'unknown', author: 'Étudiant Fictif', source: '' }]);
    }
    if (/^\/(webservice\/)?pluginfile\.php\//.test(url.pathname)) {
      state.calls++;
      if (url.searchParams.get('token') !== valid) return new Response('refusé', { status: 403 });
      const sub = url.pathname.match(/\/assignsubmission_file\/submission_files\/(\d+)\/(.+)$/);
      if (sub) {
        const f = state.saved.find((x) => x.area === Number(sub[1]))?.files.find((x) => x.name === decodeURIComponent(sub[2]));
        return f ? new Response(f.bytes, { headers: { 'content-type': 'application/octet-stream' } }) : new Response('introuvable', { status: 404 });
      }
      if (state.big) return slowBody(state.big);
      return new Response(state.fileBody, { headers: { 'content-type': url.pathname.endsWith('.html') ? 'text/html' : 'application/pdf' } });
    }
    return new Response('introuvable', { status: 404 });
  }
  return { handle, state };
}

// Lancement seul : node scripts/mock-moodle.mjs
if (process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href) {
  const { createServer } = await import('node:http');
  const { Readable } = await import('node:stream');
  const { pipeline } = await import('node:stream/promises');
  const m = mockMoodle({ courses: Number(process.env.MOCK_COURSES || 15), assignmentsPerCourse: Number(process.env.MOCK_ASSIGN || 3) });
  const port = Number(process.env.MOCK_PORT || 8788);
  createServer(async (req, res) => {
    const chunks = [];
    // /__slowupload?kbps=N : les envois de fichiers (upload.php) sont lus à N Ko/s (envoi long, que l'on peut couper).
    const slow = req.url.startsWith('/webservice/upload.php') ? m.state.upKbps : 0;
    for await (const c of req) { chunks.push(c); if (slow) await new Promise((r) => setTimeout(r, (c.length / 1024 / slow) * 1000)); }
    const r = await m.handle(new Request(`http://${req.headers.host}${req.url}`, { method: req.method, headers: req.headers, body: ['GET', 'HEAD'].includes(req.method) ? undefined : Buffer.concat(chunks) }));
    const cookies = r.headers.getSetCookie();
    res.writeHead(r.status, { ...Object.fromEntries(r.headers), ...(cookies.length ? { 'set-cookie': cookies } : {}) });
    // Réponse transmise en flux (gros fichier lent) ; un client qui coupe en cours de route ne fait pas tomber le serveur.
    if (!r.body) { res.end(); return; }
    await pipeline(Readable.fromWeb(r.body), res).catch(() => {});
  }).listen(port, process.env.MOCK_HOST || '127.0.0.1', () => console.log(`faux eCampus sur http://${process.env.MOCK_HOST || '127.0.0.1'}:${port} (token ${MOCK_TOKEN})`));
}
