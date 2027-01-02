// Faux eCampus pour les tests : mêmes fonctions web service que le vrai, données inventées.
// mockMoodle() rend { handle(request) -> Response, state } ; lancé seul, il écoute sur le port MOCK_PORT (8788 par défaut).
export const MOCK_TOKEN = '0123456789abcdef0123456789abcdef';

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

// samlStyle : forme de la passerelle après le CAS : 'plain' (formulaire en guillemets doubles), 'single' (guillemets simples),
// 'meta' (redirection meta refresh), 'js' (redirection JavaScript), 'consent' (page de consentement façon Shibboleth avant la passerelle), 'dead' (page sans suite, pour tester le diagnostic), 'titre' (page sans suite dont le titre contient « refusé »).
export function mockMoodle({ courses = 6, assignmentsPerCourse = 3, token = MOCK_TOKEN, samlStyle = 'plain' } = {}) {
  const day = 86400;
  const now = () => Math.floor(Date.now() / 1000);
  // Origine des échéances, fixée au premier appel : sur un vrai serveur, une échéance ne bouge pas d'une synchro à l'autre.
  let origin = null;
  const epoch = () => (origin ??= now());
  // Token en vigueur : /__rotate?to=<32 hex> le change (le token précédent devient invalide, la connexion rend le nouveau).
  let valid = token;
  // feedback : retour du professeur par devoir (/__feedback).
  const state = { calls: 0, byFunction: {}, saved: [], uploads: [], submitted: [], feedback: new Map() };
  const course = (i) => ({ id: 100 + i, fullname: `2026_Cours fictif ${i}_(RT1R${String(i).padStart(2, '0')})`, shortname: `RT1R${String(i).padStart(2, '0')}`, enddate: state.course.get(100 + i)?.enddate ?? now() + 200 * day });

  // Ce que le prof change, par numéro : assign.get(id) = { duedate, extension (prolongation propre à l'étudiant), removed, access } ;
  // access : 'hidden' (caché par le prof) ou 'restricted' (accès restreint, encore annoncé sur la page du cours). Moodle ne donne alors pas
  // le devoir mais un avertissement « module » (itemid : cmid), et core_course_get_contents ne cite que le second (uservisible faux).
  // course.get(id) = { enddate, warning (cours illisible : avertissement, absent de « courses »), empty (cours absent de la réponse, sans avertissement) }.
  // quizzes : tests { cmid, course, name, closes, done } ; un test terminé (done) n'a plus d'évènement à action, comme sur Moodle.
  state.assign = new Map(); state.course = new Map(); state.quizzes = [];
  const aid = (ci, k) => 1000 + ci * 10 + k;
  const assignments = (c, ci) => Array.from({ length: assignmentsPerCourse }, (_, k) => ({
    id: aid(ci, k), cmid: 5000 + ci * 10 + k, name: k === 2 ? `TP${ci} groupe A2` : `Devoir ${ci}.${k}`,
    intro: `<p>Consigne du devoir ${ci}.${k}</p>`, introattachments: [], duedate: state.assign.get(aid(ci, k))?.duedate ?? epoch() + (k + 1) * 2 * day, cutoffdate: 0, allowsubmissionsfromdate: 0,
    submissiondrafts: 0, requiresubmissionstatement: 0,
    configs: [
      { plugin: 'file', name: 'enabled', value: '1' }, { plugin: 'file', name: 'maxfilesubmissions', value: '3' },
      { plugin: 'file', name: 'maxsubmissionsizebytes', value: '10485760' }, { plugin: 'file', name: 'filetypeslist', value: '.pdf .zip' },
      { plugin: 'onlinetext', name: 'enabled', value: '0' },
    ],
  })).filter((a) => !state.assign.get(a.id)?.removed);
  // Calculée à chaque appel : sur un Worker, Date.now() vaut 0 tant qu'aucune requête n'a commencé.
  const getList = () => Array.from({ length: courses }, (_, i) => course(i + 1));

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
      const files = (saved?.files ?? []).map((name) => ({ filename: name, filesize: 14, fileurl: `${state.base}/pluginfile.php/1/mod_assign/submission_files/1/${name}`, timemodified: (saved.at ??= now()) }));
      const fb = state.feedback.get(Number(p.assignid));
      return { lastattempt: { canedit: true, extensionduedate: state.assign.get(Number(p.assignid))?.extension ?? null, submission: { status: saved?.files.length ? 'submitted' : 'new', timemodified: now(), plugins: [{ type: 'file', fileareas: [{ files }] }] } },
        ...(fb ? { feedback: feedbackBlock(state.base, Number(p.assignid), fb) } : {}) };
    },
    core_course_get_contents: (p) => [{ id: 1, name: 'Général', summary: '', modules: [
      { id: 5000 + (Number(p.courseid) - 100) * 10, name: 'Un devoir', modname: 'assign', url: `${state.base}/mod/assign/view.php?id=${5000 + (Number(p.courseid) - 100) * 10}`, description: '', contents: [], uservisible: !state.assign.get(1000 + (Number(p.courseid) - 100) * 10)?.access },
      { id: 9000 + Number(p.courseid), name: 'Support de cours', modname: 'resource', url: `${state.base}/mod/resource/view.php?id=${9000 + Number(p.courseid)}`, description: '',
        contents: [{ type: 'file', filename: 'support.pdf', filesize: 12, fileurl: `${state.base}/pluginfile.php/1/mod_resource/content/0/support.pdf`, timemodified: now() }] },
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
    mod_forum_get_forum_discussions: (p) => ({ discussions: [{ discussion: 900 + Number(p.forumid), name: 'Annonce fictive', message: '<p>Bonjour</p>', userfullname: 'Prof Fictif', created: now(), timemodified: now() }] }),
    message_popup_get_popup_notifications: () => ({ notifications: [] }),
    mod_assign_save_submission: (p) => { state.saved.push({ assign: Number(p.assignmentid), files: state.uploads.splice(0).map((u) => u.name) }); return []; },
    mod_assign_submit_for_grading: (p) => { state.submitted.push(Number(p.assignmentid)); return []; },
    mod_assign_remove_submission: (p) => { state.saved.push({ assign: Number(p.assignid), files: [] }); return { status: true, warnings: [] }; },
  };

  async function handle(request) {
    const url = new URL(request.url);
    state.base ??= url.origin;
    // ---- Connexion par établissement (SAML) puis CAS, comme sur le vrai eCampus : identifiant etudiant / mot-de-passe-fictif ----
    const origin = url.origin;
    const logged = /(?:^|;\s*)mock_session=1/.test(request.headers.get('cookie') ?? '');
    const page = (body, status = 200, headers = {}) => new Response(`<!doctype html><html><body>${body}</body></html>`, { status, headers: { 'content-type': 'text/html; charset=utf-8', ...headers } });
    const go = (to, status = 302, headers = {}) => new Response(null, { status, headers: { location: to, ...headers } });
    const SAML = 'PHNhbWw+dGVzdD09';
    if (url.pathname === '/admin/tool/mobile/launch.php') return logged ? go(`moodlemobile://token=${btoa(`signature:::${valid}`)}`) : go('/login/index.php', 303);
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
        <input type="hidden" name="execution" value="e1s1"><input type="hidden" name="_eventId" value="submit"><input type="hidden" name="geolocation" value=""></form>`);
      if (request.method !== 'POST') return form();
      const f = new URLSearchParams(await request.text());
      state.logins = (state.logins ?? 0) + 1;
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
      return page(`<form method="post" action="${origin}/auth/saml2/sp/saml2-acs.php"><input type="hidden" name="SAMLResponse" value="${val}"><input type="hidden" name="RelayState" value="r1"></form>`);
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
    const scLogged = /(?:^|;\s*)scodoc_session=1/.test(request.headers.get('cookie') ?? '');
    if (url.pathname === '/scodoc/services/doAuth.php') {
      if (url.searchParams.get('ticket')) return new Response('ok', { headers: { 'set-cookie': 'scodoc_session=1; Path=/' } });
      return scLogged ? new Response('ok') : go(`${origin}/cas/login?service=${encodeURIComponent(`${origin}/scodoc/services/doAuth.php`)}`);
    }
    if (url.pathname === '/scodoc/services/data.php') {
      if (!scLogged) return Response.json({ redirect: 'login' });
      const q = url.searchParams.get('q');
      if (q === 'semestresEtudiant') return Response.json([{ formsemestre_id: 101, titre_num: 'Semestre 1 (fictif)', date_debut: '2026-09-01' }]);
      // Notes de la promo à une évaluation, sans nom : « too low » sous 6 notes ; l'IUT peut fermer cette lecture.
      if (q === 'listeNotes') {
        state.spreads = (state.spreads ?? 0) + 1;
        const list = { 1: [4.5, 6, 7.25, 8, 8.5, 9, 9.5, 10, 10, 10.5, 11, 11.5, 11.75, 12, 12, 12.5, 12.5, 13, 13.25, 13.5, 14, 14, 14.5, 15, 15.5, 16, 17, 18], 2: ['too low'] }[url.searchParams.get('eval')];
        return Response.json(list ?? { erreur: "L'histogramme n'est pas activé" });
      }
      // Réglages de la passerelle (avec l'identité de la session, que l'appli ne garde pas).
      if (q === 'donnéesAuthentification') {
        state.configReads = (state.configReads ?? 0) + 1;
        return Response.json({ session: 'etudiant', name: 'Étudiant Fictif', statut: 10, config: { afficher_absences: true, liste_dep_publi_absences: 'GEA,RT', ...state.absSetting } });
      }
      return Response.json({ ...fakeAbsences(state.absFormat, state.extraAbsence), 'relevé': { etudiant: { dept_acronym: 'RT', code_ine: 'INE-FICTIF' }, publie: true, semestre: { numero: 1, annee_universitaire: '2026-2027', notes: { value: '13.50' }, absences: { injustifie: 1, total: 3, metrique: '1/2 Jour.' } }, ues: { 'UE 1.1': { titre: 'Administrer les réseaux (fictif)', moyenne: { value: '14.10', moy: '11.90' }, bonus: '00.10', malus: '00.00', ECTS: { total: 41 }, ressources: { R101: { coef: 1, moyenne: '14.00' } }, saes: {} }, 'UE 1.2': { titre: 'Connecter les entreprises (fictif)', moyenne: { value: '09.40', moy: '12.30' }, bonus: '00.00', malus: '00.00', ECTS: { total: 6 }, ressources: { R101: { coef: 1, moyenne: '04.67' } }, saes: {} } }, ressources: { R101: { id: 501, titre: 'Cours fictif 1', moyenne: {}, evaluations: [{ id: 1, description: 'Contrôle', date: '2026-10-07', coef: '1', note: { value: '14.00', min: '04.50', max: '18.00', moy: '12.10' }, poids: { 'UE 1.1': 1, 'UE 1.2': 0.5 } }, { id: 2, description: 'TP noté', coef: '1', note: { value: 'ABS', min: '06.00', max: '17.00', moy: '11.80' }, poids: { 'UE 1.1': 0, 'UE 1.2': 1 } }, { id: 3, description: 'Examen', coef: '2', note: { value: '~', min: '~', max: '~', moy: '~' }, poids: { 'UE 1.1': 1, 'UE 1.2': 0 } }, { id: 4, description: 'Évaluation bloquée', coef: '1', note: {}, poids: {} }, ...(state.extraGrade ? [{ id: 5, description: 'Partiel fictif', coef: '2', note: { value: '09.00', min: '02.00', max: '16.50', moy: '10.40' }, poids: {} }] : [])] } }, saes: {} } });
    }
    // ---- Faux flux iCal de classe (DS, soutenance et TD à venir) ----
    if (url.pathname === '/cal/ical/G1-FICTIF/schedule.ics') {
      const at = (h) => new Date((Math.floor(Date.now() / 3600e3) + h) * 3600e3).toISOString().replace(/[-:]|\.\d{3}/g, '');
      const ev = (uid, h, summary, desc) => `BEGIN:VEVENT\r\nUID:${uid}\r\nDTSTART:${at(h)}\r\nDTEND:${at(h + 1.5)}\r\nSUMMARY:${summary}\r\nLOCATION:Amphi C\r\nDESCRIPTION:${desc}\r\nEND:VEVENT\r\n`;
      return new Response(`BEGIN:VCALENDAR\r\nVERSION:2.0\r\n${ev('ds-1', 60, 'R1.04 - Fondamentaux; DS', 'DUPONT Alex\\;Groupe B1')}${ev('sout-1', 120, 'SAE 1.01 - Hygiène informatique; Soutenance', 'Groupe B1')}${ev('td-1', 30, 'R1.04 - Fondamentaux; TD', 'MARTIN Léa\\;Groupe B1')}END:VCALENDAR\r\n`, { headers: { 'content-type': 'text/calendar; charset=utf-8' } });
    }
    // Redirections : vers le flux (valable) ou vers une adresse interne (à refuser).
    if (url.pathname === '/cal/redirect-ok') return new Response(null, { status: 302, headers: { location: '/cal/ical/G1-FICTIF/schedule.ics' } });
    if (url.pathname === '/cal/redirect-interne') return new Response(null, { status: 302, headers: { location: 'http://169.254.169.254/latest/meta-data/' } });
    if (url.pathname === '/cal/page.html') return new Response('<html>pas un calendrier</html>', { headers: { 'content-type': 'text/html' } });
    // /__feedback?assign=ID : le devoir est rendu et le professeur le note ; &on=0 retire le retour.
    if (url.pathname === '/__feedback') {
      const id = Number(url.searchParams.get('assign'));
      if (url.searchParams.get('on') === '0') state.feedback.delete(id);
      else { state.feedback.set(id, { grade: '14,00 / 20,00', comment: '<p>Bon travail, <b>revois</b> la conclusion.</p>', files: true }); state.saved.push({ assign: id, files: ['rapport.pdf'] }); }
      return Response.json({ ok: true });
    }
    // /__grade : une évaluation de plus est notée au bulletin (on=0 la retire).
    if (url.pathname === '/__grade') { state.extraGrade = url.searchParams.get('on') !== '0'; return Response.json({ ok: true }); }
    // /__absence : une absence de plus, à justifier. /__absences?format=passerelle&publie=0 : autre format, non publiées.
    if (url.pathname === '/__absence') { state.extraAbsence = (state.extraAbsence ?? 0) + 1; return Response.json({ ok: true }); }
    if (url.pathname === '/__absences') {
      state.absFormat = url.searchParams.get('format') ?? 'scodoc';
      state.absSetting = url.searchParams.get('publie') === '0' ? { afficher_absences: false } : {};
      return Response.json({ ok: true });
    }
    if (url.pathname === '/__casse') { state.casse = url.searchParams.get('on') === '1'; return Response.json({ ok: true }); }
    if (url.pathname === '/__rotate') { valid = url.searchParams.get('to') || 'fedcba9876543210fedcba9876543210'; return Response.json({ ok: true }); }
    if (url.pathname === '/__stats') return Response.json({ calls: state.calls, byFunction: state.byFunction, saved: state.saved.length });
    const bad = (errorcode) => Response.json({ exception: 'moodle_exception', errorcode, message: errorcode });
    if (url.pathname === '/webservice/rest/server.php' && request.method === 'POST') {
      const p = Object.fromEntries(new URLSearchParams(await request.text()));
      state.calls++;
      state.byFunction[p.wsfunction] = (state.byFunction[p.wsfunction] ?? 0) + 1;
      if (p.wstoken !== valid) return bad('invalidtoken');
      const fn = fns[p.wsfunction];
      return fn ? Response.json(fn(p)) : bad('invalidfunction');
    }
    if (url.pathname === '/webservice/upload.php' && request.method === 'POST') {
      state.calls++;
      const form = await request.formData();
      if (form.get('token') !== valid) return Response.json({ error: 'invalidtoken' });
      const f = form.get('file_1');
      state.uploads.push({ name: f.name, size: f.size });
      return Response.json([{ itemid: 777, filename: f.name }]);
    }
    if (/^\/(webservice\/)?pluginfile\.php\//.test(url.pathname)) {
      state.calls++;
      if (url.searchParams.get('token') !== valid) return new Response('refusé', { status: 403 });
      // /__casse?on=1 : une erreur en JSON, code 200, à la place des fichiers.
      if (state.casse) return Response.json({ error: 'Fichier indisponible', errorcode: 'filenotfound' });
      return new Response('contenu fictif', { headers: { 'content-type': url.pathname.endsWith('.html') ? 'text/html' : 'application/pdf' } });
    }
    return new Response('introuvable', { status: 404 });
  }
  return { handle, state };
}

// Lancement seul : node scripts/mock-moodle.mjs
if (process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href) {
  const { createServer } = await import('node:http');
  const m = mockMoodle({ courses: Number(process.env.MOCK_COURSES || 15), assignmentsPerCourse: Number(process.env.MOCK_ASSIGN || 3) });
  const port = Number(process.env.MOCK_PORT || 8788);
  createServer(async (req, res) => {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const r = await m.handle(new Request(`http://${req.headers.host}${req.url}`, { method: req.method, headers: req.headers, body: ['GET', 'HEAD'].includes(req.method) ? undefined : Buffer.concat(chunks) }));
    res.writeHead(r.status, Object.fromEntries(r.headers));
    res.end(Buffer.from(await r.arrayBuffer()));
  }).listen(port, process.env.MOCK_HOST || '127.0.0.1', () => console.log(`faux eCampus sur http://${process.env.MOCK_HOST || '127.0.0.1'}:${port} (token ${MOCK_TOKEN})`));
}
