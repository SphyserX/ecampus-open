import { Hono } from 'hono';
import { getCookie, setCookie, deleteCookie } from 'hono/cookie';
import { bodyLimit } from 'hono/body-limit';
import { rt } from './runtime.mjs';
import { getMeta, setMeta } from './db.mjs';
import { call, uploadDraft, siteUrl, hasToken } from './moodle.mjs';
import { startSync, requestTasks, isSyncing, lastSync, syncSubmission } from './sync.mjs';
import { isEcampusFile, serveFile, fetchFile } from './files.mjs';
import { cleanHtml, withProxy, webUrl } from './html.mjs';
import { isMine, myGroups } from './groups.mjs';
import { courseLabel, defaultName, hasAlias } from './names.mjs';
import { upcomingExams, icalUrl, normalizeIcalUrl, checkIcal } from './ical.mjs';
import { tokenFromCredentials, SsoError, SsoRefusedError } from './sso.mjs';
import { latestBulletin, scodocStatus, saveCredentials, clearCredentials, disableNotes, hasStoredCredentials, notesEnabled, storedCredentials, query as scodocQuery, CredentialsRefused, HostChanged, notesSource } from './scodoc.mjs';
import { renewEnabled, renewState } from './renew.mjs';
import { publicKey, getPrefs, setPrefs, PRESETS, addSubscription, removeSubscription, subscriptionCount, pruneSubscriptions, pushAll, pushOne } from './notify.mjs';
import { extractToken } from './token.mjs';
import { VERSION } from './version.mjs';
import { updateInfo } from './update.mjs';
import { activeMessages, dismissMessage, validId } from './broadcast.mjs';
import { updateStatus, setUpdateToken, clearUpdateToken, applyUpdate } from './selfupdate.mjs';
import { COOKIE, DEVICE, MAX_FAILS, MAX_FAILS_UNKNOWN, authRequired, passwordSet, issueSession, checkSession, issueDevice, checkDevice, checkPassword, lockedFor, recordFailure, releaseFailure, clearFailures } from './auth.mjs';

const nowSec = () => Math.floor(Date.now() / 1000);
const err = (c, status, error) => c.json({ error }, status);
const body = async (c) => { try { return (await c.req.json()) ?? {}; } catch { return {}; } };
// Taille maximale d'un corps de requête, contrôlée avant de le garder en mémoire.
const limit = (maxSize, message = 'requête trop grosse') => bodyLimit({ maxSize, onError: (c) => err(c, 413, message) });
const LOCAL_HOSTS = ['127.0.0.1', 'localhost', '[::1]'];
const tooBig = (maxBytes) => `Dépôt trop gros (${Math.round(maxBytes / 1048576)} Mo au plus sur cette installation).`;
// HTTPS direct, ou derrière un reverse proxy qui termine le TLS.
const isHttps = (c) => new URL(c.req.url).protocol === 'https:' || c.req.header('x-forwarded-proto') === 'https';
const sameSite = (origin, host) => { try { return new URL(origin).host === host; } catch { return false; } };
const syncMinutes = () => Math.max(15, Number(rt.env.SYNC_MINUTES) || 45);
async function setDevice(c) {
  const d = await issueDevice();
  setCookie(c, DEVICE, d.value, { httpOnly: true, sameSite: 'Lax', secure: isHttps(c), path: '/', maxAge: d.maxAge });
}
const cmidOf = (url) => Number(url?.match(/[?&]id=(\d+)/)?.[1]) || null;

// État affiché : non rendu, brouillon, soumis, en retard.
function stateOf(a, now) {
  const sub = a.sub_status;
  if (sub === 'submitted') return 'rendu';
  if (sub === 'draft') return a.duedate && a.duedate < now ? 'retard' : 'brouillon';
  return a.duedate && a.duedate < now ? 'retard' : 'non_rendu';
}
// État d'un devoir listé dans un cours.
function moduleState(assignmentId, now) {
  const r = assignmentId ? rt.sql.prepare('SELECT a.duedate, s.status FROM assignments a LEFT JOIN submissions s ON s.assign_id = a.id WHERE a.id = ?').get(assignmentId) : null;
  if (!r || r.status == null) return { state: null, duedate: r?.duedate ?? null };
  const late = r.duedate && r.duedate < now;
  return { state: r.status === 'submitted' ? 'rendu' : late ? 'retard' : r.status === 'draft' ? 'brouillon' : 'non_rendu', duedate: r.duedate };
}
const assignmentByCmid = (cmid) => rt.sql.prepare('SELECT id FROM assignments WHERE cmid = ? AND mine = 1').get(cmid);

const extOk = (name, types) => {
  const exts = (types || '').split(/[\s,;]+/).filter((t) => t.startsWith('.')).map((t) => t.toLowerCase());
  return !exts.length || exts.some((e) => name.toLowerCase().endsWith(e));
};

export function createApp() {
  const app = new Hono();

  // Aucune réponse servie ici ne s'affiche dans un cadre, sauf le relais de fichiers. Sur Cloudflare, l'interface est servie sans passer par ce code.
  app.use('*', async (c, next) => {
    await next();
    if (c.req.path !== '/api/file') c.res.headers.set('x-frame-options', 'DENY');
  });

  app.use('*', async (c, next) => {
    const url = new URL(c.req.url);
    // Une requête d'écriture venue d'un autre site est refusée (en plus du SameSite du cookie).
    const origin = c.req.header('origin');
    if (!['GET', 'HEAD', 'OPTIONS'].includes(c.req.method) && origin && !sameSite(origin, c.req.header('x-forwarded-host') || url.host)) return err(c, 403, 'origine refusée');
    await next();
    c.res.headers.set('x-content-type-options', 'nosniff');
    c.res.headers.set('referrer-policy', 'no-referrer');
    if (c.req.path.startsWith('/api/') && !c.req.path.startsWith('/api/file')) c.res.headers.set('cache-control', 'no-store');
  });

  app.get('/api/health', (c) => c.json({ ok: true }));

  // Sans mot de passe, l'API ne répond qu'à un nom local : le nom d'un autre site pointé vers 127.0.0.1 ne lit rien. Contrôle posé sur la
  // route, comme la garde de session : une adresse écrite autrement (/%61pi/…) passe par le même.
  app.use('/api/*', (c, next) => (!authRequired() && rt.env.ALLOW_NO_PASSWORD !== '1' && !LOCAL_HOSTS.includes(new URL(c.req.url).hostname) ? err(c, 403, 'Sans mot de passe (APP_PASSWORD), l’appli ne répond qu’à localhost ou 127.0.0.1.') : next()));

  // ---- Accès ----
  // Session lue dans le cookie. Refusée, son cookie est effacé : les fichiers de cours gardés par le navigateur (Vary: Cookie) ne
  // lui correspondent plus.
  const session = async (c) => {
    const value = getCookie(c, COOKIE);
    if (await checkSession(value)) return true;
    if (value !== undefined) deleteCookie(c, COOKIE, { path: '/' });
    return false;
  };
  app.get('/api/auth/state', async (c) => c.json({
    required: authRequired(), configured: !authRequired() || passwordSet(),
    authenticated: !authRequired() || (passwordSet() && (await session(c))),
  }));
  // Verrous : un appareil reconnu a le sien ; un appareil inconnu est compté par adresse et dans un plafond commun.
  app.post('/api/auth/login', limit(4096), async (c) => {
    if (!passwordSet()) return err(c, 503, 'Aucun mot de passe configuré (variable APP_PASSWORD).');
    const password = (await body(c)).password;
    const known = await checkDevice(getCookie(c, DEVICE));
    const now = nowSec();
    const locks = known ? [['login_fail:device', MAX_FAILS]] : [[`login_fail:ip:${rt.clientIp?.(c) || 'inconnue'}`, MAX_FAILS], ['login_fail:unknown', MAX_FAILS_UNKNOWN]];
    const wait = Math.max(...locks.map(([k, max]) => lockedFor(now, k, max)));
    if (wait) return err(c, 429, `Trop d'essais. Réessaie dans ${Math.ceil(wait / 60)} min.`);
    // L'essai est compté avant la vérification (asynchrone) : des essais simultanés ne passent pas tous avant le verrou.
    rt.sql.prepare("DELETE FROM meta WHERE key LIKE 'login_fail:ip:%' AND (NOT json_valid(value) OR json_extract(value, '$.at') < ?)").run(now - 3600);
    for (const [k] of locks) recordFailure(now, k);
    if (!(await checkPassword(password))) return err(c, 401, 'Mot de passe incorrect.');
    for (const [k] of locks) (k === 'login_fail:unknown' ? releaseFailure(k) : clearFailures(k));
    const s = await issueSession();
    setCookie(c, COOKIE, s.value, { httpOnly: true, sameSite: 'Lax', secure: isHttps(c), path: '/', maxAge: s.maxAge });
    await setDevice(c);
    return c.json({ ok: true });
  });
  app.post('/api/auth/logout', (c) => { deleteCookie(c, COOKIE, { path: '/' }); return c.json({ ok: true }); });

  app.use('/api/*', async (c, next) => {
    if (!authRequired()) return next();
    if (!passwordSet()) return err(c, 503, 'Aucun mot de passe configuré (variable APP_PASSWORD).');
    if (!(await session(c))) return err(c, 401, 'connexion requise');
    // Session ouverte avant l'arrivée du cookie d'appareil (ou d'un ancien mot de passe) : l'appareil est reconnu maintenant.
    if (passwordSet() && !(await checkDevice(getCookie(c, DEVICE)))) await setDevice(c);
    return next();
  });
  // Après la session : un corps sans taille annoncée est lu en entier pour être mesuré.
  app.use('/api/*', (c, next) => {
    if (!c.req.path.endsWith('/deposit')) return limit(262144)(c, next);
    const mb = Number(rt.env.MAX_UPLOAD_MB || 50);
    return limit(mb * 1048576 + 65536, tooBig(mb * 1048576))(c, next);
  });
  // L'adresse publique en HTTPS sert de sujet VAPID (Apple refuse un sujet qui n'est pas une vraie adresse).
  app.use('/api/*', (c, next) => {
    const host = c.req.header('x-forwarded-host') || new URL(c.req.url).host;
    if (isHttps(c) && /^[a-z0-9.:[\]-]{1,253}$/i.test(host) && getMeta('public_origin') !== `https://${host}`) setMeta('public_origin', `https://${host}`);
    return next();
  });

  // ---- Token eCampus ----
  // Vérifié auprès d'eCampus avant d'être gardé ; ne sort jamais de la base.
  const siteInfo = async (token) => {
    try { return await call('core_webservice_get_site_info', {}, { token }); } catch (e) { throw new SsoError(`eCampus refuse ce token (${e.errorcode || e.message}).`); }
  };
  function saveToken(c, token, info) {
    setMeta('ecampus_token', token);
    setMeta('token_alert', '0');
    setMeta('sync_error', '');
    setMeta('renew_error', '');
    if (startSync('token')) rt.kick();
    return c.json({ ok: true, site: info.sitename ?? null });
  }
  app.post('/api/token', async (c) => {
    let token, info;
    try { token = extractToken((await body(c)).value).token; info = await siteInfo(token); } catch (e) { return err(c, 400, e.message); }
    return saveToken(c, token, info);
  });
  // Connexion automatique : identifiant et mot de passe de l'établissement, utilisés une seule fois pour obtenir le token.
  app.post('/api/token/login', async (c) => {
    const b = await body(c);
    const wait = lockedFor(nowSec(), 'sso_fail');
    if (wait) return err(c, 429, `Trop d'essais. Réessaie dans ${Math.ceil(wait / 60)} min.`);
    // Compté avant l'attente du réseau (des essais simultanés ne passent pas tous), rendu si ce n'est pas un refus.
    recordFailure(nowSec(), 'sso_fail');
    let token, info;
    try {
      token = await tokenFromCredentials({ username: String(b.username ?? '').trim(), password: String(b.password ?? ''), accept: async (t) => { info = await siteInfo(t); } });
    } catch (e) {
      if (!(e instanceof SsoRefusedError)) releaseFailure('sso_fail');
      if (e instanceof SsoError) return err(c, 400, e.message);
      return err(c, 502, 'Connexion à eCampus impossible pour le moment. Réessaie, ou colle le token à la main.');
    }
    clearFailures('sso_fail');
    const saved = saveToken(c, token, info);
    // Case « renouveler automatiquement » cochée : les identifiants sont gardés chiffrés et le renouvellement activé.
    if (b.keep === true) {
      if (!hasStoredCredentials()) setMeta('notes_on', ''); // identifiants gardés pour le token seulement : les notes restent à activer
      await saveCredentials(String(b.username).trim(), String(b.password));
      setMeta('renew_token', '1'); setMeta('renew_error', '');
    }
    return saved;
  });
  // Renouvellement automatique du token. Activer : avec identifiants déjà gardés (notes), sans ressaisie ; sinon identifiant et mot
  // de passe, vérifiés par une vraie connexion. Désactiver : efface les identifiants s'ils ne servent plus aux notes.
  app.put('/api/settings/renew', async (c) => {
    const b = await body(c);
    if (b.enabled !== true) {
      setMeta('renew_token', ''); setMeta('renew_error', '');
      if (!notesEnabled()) clearCredentials();
      return c.json({ ok: true, renew: renewState() });
    }
    const wait = lockedFor(nowSec(), 'sso_fail');
    if (wait) return err(c, 429, `Trop d'essais. Réessaie dans ${Math.ceil(wait / 60)} min.`);
    let user = String(b.username ?? '').trim(), password = String(b.password ?? '');
    // Identifiants gardés : envoyés au même hôte de connexion seulement ; saisis à l'instant : l'hôte est appris.
    let expectedHost = null;
    if (!user && !password) {
      // Identifiants gardés mais illisibles (APP_PASSWORD changé depuis) : comme s'il n'y en avait pas.
      const stored = await storedCredentials().catch(() => null);
      if (!stored) return err(c, 400, 'Identifiant et mot de passe requis (ceux qui étaient gardés sont illisibles : ressaisis-les).');
      ({ user, password } = stored);
      expectedHost = getMeta('sso_host');
    }
    // Le verrou est relu après la lecture des identifiants, puis l'essai est compté avant l'attente du réseau.
    const locked = lockedFor(nowSec(), 'sso_fail');
    if (locked) return err(c, 429, `Trop d'essais. Réessaie dans ${Math.ceil(locked / 60)} min.`);
    recordFailure(nowSec(), 'sso_fail');
    let token, info;
    try { token = await tokenFromCredentials({ username: user, password, expectedHost, accept: async (t) => { info = await siteInfo(t); } }); } catch (e) {
      if (!(e instanceof SsoRefusedError)) releaseFailure('sso_fail');
      if (e instanceof SsoError) return err(c, 400, e.message);
      return err(c, 502, 'Connexion à eCampus impossible pour le moment. Réessaie plus tard.');
    }
    clearFailures('sso_fail');
    saveToken(c, token, info);
    if (!hasStoredCredentials()) setMeta('notes_on', '');
    await saveCredentials(user, password);
    setMeta('renew_token', '1'); setMeta('renew_error', '');
    return c.json({ ok: true, renew: renewState() });
  });

  // Lien iCal de l'emploi du temps, saisi dans l'appli (vide : retire le lien). « webcal(s):// » est converti en https, et le lien
  // est vérifié (il doit renvoyer un calendrier) avant d'être gardé.
  app.put('/api/settings/ical', async (c) => {
    const raw = normalizeIcalUrl((await body(c)).url);
    if (!raw) {
      setMeta('ical_url', ''); setMeta('ical_error', '');
      // Si la configuration (ICAL_URL) fournit encore un lien, l'emploi du temps est relu avec lui ; sinon il est vidé.
      if (icalUrl()) requestTasks('ical', ['ical']) && rt.kick(); else rt.sql.exec('DELETE FROM timetable');
      return c.json({ ok: true, configured: !!icalUrl() });
    }
    let u;
    try { u = new URL(raw); } catch { return err(c, 400, 'Adresse invalide.'); }
    const localHttp = rt.env.ALLOW_LOCAL_HTTP === '1' && u.protocol === 'http:' && ['127.0.0.1', 'localhost'].includes(u.hostname);
    if ((u.protocol !== 'https:' && !localHttp) || raw.length > 2000) return err(c, 400, 'Le lien doit commencer par https:// (ou webcals://).');
    try { await checkIcal(raw); } catch (e) { return err(c, 400, e.message); }
    setMeta('ical_url', raw);
    requestTasks('ical', ['ical']) && rt.kick();
    return c.json({ ok: true, configured: true });
  });

  // Notes (bulletin ScoDoc) : identifiant et mot de passe de l'établissement, vérifiés puis gardés chiffrés (le mot de passe
  // est nécessaire à chaque synchro). « Oublier » efface tout.
  app.put('/api/settings/scodoc', async (c) => {
    const wait = lockedFor(nowSec(), 'scodoc_fail');
    if (wait) return err(c, 429, `Trop d'essais. Réessaie dans ${Math.ceil(wait / 60)} min.`);
    const b = await body(c);
    let user = String(b.username ?? '').trim(), password = String(b.password ?? '');
    let fromStore = false;
    if (b.useStored === true && !user && !password) {
      // Identifiants déjà gardés (renouvellement du token) : réutilisés sur demande explicite, sans ressaisie.
      const stored = await storedCredentials().catch(() => null);
      if (!stored) return err(c, 400, 'Identifiants gardés absents ou illisibles : ressaisis-les.');
      ({ user, password } = stored);
      fromStore = true;
    }
    if (!user || !password) return err(c, 400, 'Identifiant et mot de passe requis.');
    const locked = lockedFor(nowSec(), 'scodoc_fail');
    if (locked) return err(c, 429, `Trop d'essais. Réessaie dans ${Math.ceil(locked / 60)} min.`);
    recordFailure(nowSec(), 'scodoc_fail');
    try {
      await scodocQuery('semestresEtudiant', {}, { user, password, stored: fromStore });
    } catch (e) {
      // Seul un vrai refus du CAS compte dans le blocage ; une page de maintenance ou d'erreur est un problème passager.
      if (e instanceof CredentialsRefused) return err(c, 400, b.useStored === true ? 'Les identifiants gardés sont refusés : ressaisis-les.' : 'Identifiant ou mot de passe refusé.');
      releaseFailure('scodoc_fail');
      if (e instanceof HostChanged) return err(c, 400, e.message);
      return err(c, 502, 'Le site des bulletins ne répond pas pour le moment. Réessaie plus tard.');
    }
    clearFailures('scodoc_fail');
    await saveCredentials(user, password);
    setMeta('notes_on', '1');
    requestTasks('notes', ['scodoc']) && rt.kick();
    return c.json({ ok: true });
  });
  // Désactive les notes ; les identifiants ne restent que si le renouvellement automatique du token en a besoin.
  app.delete('/api/settings/scodoc', (c) => {
    disableNotes();
    if (!renewEnabled()) clearCredentials();
    // On dit ce qui reste : les notes restent actives si les identifiants sont dans la configuration du serveur, et les identifiants
    // gardés servent encore au renouvellement du token s'il est actif.
    return c.json({ ok: true, stillOn: notesEnabled(), keptForRenew: renewEnabled() && hasStoredCredentials() });
  });

  // ---- Données ----
  app.get('/api/overview', (c) => {
    const now = nowSec();
    const rows = rt.sql.prepare(`SELECT a.id, a.name, a.duedate, a.course_id, a.direct, s.status AS sub_status, s.modified, s.files_json
      FROM assignments a LEFT JOIN submissions s ON s.assign_id = a.id
      WHERE a.mine = 1 AND (a.duedate IS NULL OR a.duedate > ? - 30*86400 OR s.status IS NOT NULL AND s.status != 'submitted')
      ORDER BY a.duedate IS NULL, a.duedate`).all(now);
    const courses = rt.sql.prepare('SELECT id, fullname, shortname FROM courses ORDER BY fullname').all().map((x) => ({ ...x, name: courseLabel(x.id, x.fullname) }));
    return c.json({
      now,
      version: VERSION,
      update: updateInfo(),
      messages: activeMessages(now),
      selfUpdate: updateStatus(),
      setup: { tokenSet: hasToken(), site: siteUrl(), ical: !!icalUrl(), icalError: getMeta('ical_error') || null, scodoc: scodocStatus().configured, notesFrom: notesSource(), renew: { ...renewState(), stored: hasStoredCredentials() }, icalEvents: rt.sql.prepare('SELECT COUNT(*) n FROM timetable').get().n },
      sync: { ...lastSync(), running: isSyncing(), everyMinutes: syncMinutes() },
      courses,
      assignments: rows.map((r) => ({
        id: r.id, name: r.name, duedate: r.duedate, courseId: r.course_id, direct: !!r.direct,
        state: stateOf(r, now), filesCount: JSON.parse(r.files_json || '[]').length, modified: r.modified,
      })),
      exams: upcomingExams(now).map((e) => ({
        id: `ex-${e.uid}`, kind: e.kind, name: e.courseId ? courseLabel(e.courseId, e.courseFull) : e.title, title: e.title, code: e.code,
        courseId: e.courseId, start: e.start, end: e.end, location: e.location,
      })),
    });
  });

  app.get('/api/assignments/:id', (c) => {
    const now = nowSec();
    const a = rt.sql.prepare(`SELECT a.*, c.fullname AS course, s.status AS sub_status, s.can_edit, s.modified, s.files_json, s.onlinetext, n.body AS note
      FROM assignments a JOIN courses c ON c.id = a.course_id LEFT JOIN submissions s ON s.assign_id = a.id LEFT JOIN notes n ON n.assign_id = a.id
      WHERE a.id = ?`).get(Number(c.req.param('id')));
    if (!a) return err(c, 404, 'devoir inconnu');
    return c.json({
      id: a.id, name: a.name, course: courseLabel(a.course_id, a.course), courseId: a.course_id, state: stateOf(a, now),
      allowfrom: a.allowfrom, duedate: a.duedate, cutoff: a.cutoff, direct: !!a.direct,
      requiresStatement: !!a.requires_statement, ecampusUrl: `${siteUrl()}/mod/assign/view.php?id=${a.cmid}`,
      intro: cleanHtml(a.intro_html), attachments: withProxy(JSON.parse(a.attachments_json)),
      rules: { maxFiles: a.max_files, maxBytes: a.max_bytes, fileTypes: a.filetypes, files: !!a.file_enabled, text: !!a.text_enabled },
      submission: { status: a.sub_status ?? null, canEdit: !!a.can_edit, modified: a.modified, files: withProxy(JSON.parse(a.files_json || '[]')), text: a.onlinetext ? cleanHtml(a.onlinetext) : null },
      note: a.note ?? '',
    });
  });

  app.put('/api/assignments/:id/note', async (c) => {
    const text = String((await body(c)).body ?? '').slice(0, 20000);
    rt.sql.prepare(`INSERT INTO notes(assign_id, body, updated_at) VALUES(?,?,?)
      ON CONFLICT(assign_id) DO UPDATE SET body=excluded.body, updated_at=excluded.updated_at`).run(Number(c.req.param('id')), text, nowSec());
    return c.json({ ok: true });
  });

  app.post('/api/sync', (c) => { if (startSync('bouton')) rt.kick(); return c.json({ started: true }); });

  app.get('/api/file', (c) => {
    const { u, download, name } = c.req.query();
    if (!u || !isEcampusFile(u)) return err(c, 400, 'adresse refusée');
    return serveFile(u, { download: download === '1', name: name || 'fichier' });
  });

  // Dépôt de fichiers. Moodle remplace toute la zone de fichiers : on renvoie donc l'état final complet
  // (fichiers conservés + nouveaux), après avoir relu le serveur pour ne rien écraser par accident.
  app.post('/api/assignments/:id/deposit', async (c) => {
    const id = Number(c.req.param('id'));
    const a = rt.sql.prepare('SELECT * FROM assignments WHERE id = ?').get(id);
    if (!a) return err(c, 404, 'devoir inconnu');
    if (!a.file_enabled) return err(c, 400, "Ce devoir n'accepte pas de fichiers.");

    const maxBytes = Number(rt.env.MAX_UPLOAD_MB || 50) * 1024 * 1024;
    if (Number(c.req.header('content-length') || 0) > maxBytes) return err(c, 413, tooBig(maxBytes));
    let form;
    try { form = await c.req.formData(); } catch { return err(c, 400, 'formulaire illisible'); }
    let base = null, keep = [];
    const uploads = [];
    try {
      for (const [k, v] of form.entries()) {
        if (typeof v !== 'string') uploads.push({ name: v.name, data: new Uint8Array(await v.arrayBuffer()) });
        else if (k === 'keep') keep = JSON.parse(v);
        else if (k === 'base') base = JSON.parse(v);
      }
    } catch { return err(c, 400, 'formulaire illisible'); }
    if (!Array.isArray(keep) || (base && !Array.isArray(base))) return err(c, 400, 'formulaire illisible');
    if (uploads.reduce((n, u) => n + u.data.length, 0) > maxBytes) return err(c, 413, tooBig(maxBytes));

    try { await syncSubmission(id); } catch (e) { return err(c, 502, `Lecture du dépôt impossible : ${e.message}`); }
    const sub = rt.sql.prepare('SELECT can_edit, files_json FROM submissions WHERE assign_id = ?').get(id);
    const current = JSON.parse(sub?.files_json || '[]');
    if (!sub?.can_edit && !(sub == null)) return err(c, 403, 'Le dépôt est verrouillé sur eCampus.');
    const names = current.map((f) => f.name).sort();
    if (base && JSON.stringify([...base].sort()) !== JSON.stringify(names)) {
      return err(c, 409, 'Le dépôt a changé sur eCampus depuis ton dernier affichage. Recharge le devoir avant de continuer.');
    }

    const kept = current.filter((f) => keep.includes(f.name));
    if (kept.length !== keep.length) return err(c, 400, 'Un fichier à conserver est introuvable sur eCampus.');
    const finalNames = [...kept.map((f) => f.name), ...uploads.map((u) => u.name)];
    if (!finalNames.length) return err(c, 400, 'Le dépôt ne peut pas être vide.');
    if (new Set(finalNames.map((n) => n.toLowerCase())).size !== finalNames.length) return err(c, 400, 'Deux fichiers portent le même nom.');
    if (a.max_files && finalNames.length > a.max_files) return err(c, 400, `${a.max_files} fichier(s) maximum.`);
    for (const u of uploads) {
      if (a.max_bytes && u.data.length > a.max_bytes) return err(c, 400, `« ${u.name} » dépasse la taille maximale.`);
      if (!extOk(u.name, a.filetypes)) return err(c, 400, `« ${u.name} » : type refusé (attendu : ${a.filetypes}).`);
    }

    try {
      let itemid = 0;
      for (const f of kept) {
        if (!isEcampusFile(f.url)) return err(c, 500, `Adresse inattendue pour « ${f.name} ».`);
        itemid = await uploadDraft(itemid, f.name, await (await fetchFile(f.url)).arrayBuffer());
      }
      for (const u of uploads) itemid = await uploadDraft(itemid, u.name, u.data);
      const warnings = await call('mod_assign_save_submission', { assignmentid: id, plugindata: { files_filemanager: itemid } });
      if (Array.isArray(warnings) && warnings.length) return err(c, 422, warnings.map((w) => w.message).join(' '));
    } catch (e) {
      return err(c, 502, `Échec du dépôt : ${e.message}`);
    }

    await syncSubmission(id).catch(() => {});
    const after = rt.sql.prepare('SELECT status, files_json FROM submissions WHERE assign_id = ?').get(id);
    const actual = JSON.parse(after?.files_json || '[]').map((f) => ({ name: f.name, size: f.size }));
    const match = JSON.stringify(actual.map((f) => f.name).sort()) === JSON.stringify([...finalNames].sort());
    return c.json({ ok: match, status: after?.status, expected: finalNames, actual });
  });

  // Soumission pour évaluation : seulement pour les devoirs en deux temps, jamais déclenchée par un dépôt.
  app.post('/api/assignments/:id/finalize', async (c) => {
    const id = Number(c.req.param('id'));
    const a = rt.sql.prepare('SELECT direct, requires_statement FROM assignments WHERE id = ?').get(id);
    if (!a) return err(c, 404, 'devoir inconnu');
    if (a.direct) return err(c, 400, "Ce devoir n'a pas d'étape de soumission.");
    if (a.requires_statement && (await body(c)).acceptStatement !== true) return err(c, 400, 'La déclaration doit être acceptée.');
    try {
      const w = await call('mod_assign_submit_for_grading', { assignmentid: id, acceptsubmissionstatement: a.requires_statement ? 1 : 0 });
      if (Array.isArray(w) && w.length) return err(c, 422, w.map((x) => x.message).join(' '));
    } catch (e) { return err(c, 502, `Échec de la soumission : ${e.message}`); }
    await syncSubmission(id).catch(() => {});
    return c.json({ ok: true, status: rt.sql.prepare('SELECT status FROM submissions WHERE assign_id = ?').get(id)?.status });
  });

  // ---- Notifications Web Push ----
  app.get('/api/push/key', async (c) => c.json({ publicKey: await publicKey(), subscribers: subscriptionCount() }));
  // Abonnement : enregistré puis confirmé par une vraie notification ; un refus du service push est renvoyé au téléphone.
  app.post('/api/push/subscribe', async (c) => {
    const sub = await body(c);
    await pruneSubscriptions();
    try { addSubscription(sub); } catch (e) { return err(c, 400, e.message); }
    // Réenregistrement d'un appareil déjà abonné : pas de notification.
    if (sub.silent === true) return c.json({ ok: true });
    const r = await pushOne(sub, { title: 'eCampus', body: 'Notifications activées sur cet appareil.', url: '/', tag: 'test' });
    return r.ok ? c.json({ ok: true }) : err(c, 502, `le service push refuse l’abonnement (${r.status ?? 'erreur'} : ${r.detail})`);
  });
  app.post('/api/push/unsubscribe', async (c) => { removeSubscription(String((await body(c)).endpoint ?? '')); return c.json({ ok: true }); });
  // Trace du parcours d'activation envoyée par le téléphone (diagnostic).
  app.post('/api/push/trace', async (c) => {
    const t = await body(c);
    const clean = (v) => String(v ?? '').replace(/[^\p{L}\p{N} ._:/()=,'’-]/gu, '').slice(0, 160);
    console.warn(`push-trace ${clean(t.step)} ${clean(t.detail)}`);
    return c.json({ ok: true });
  });
  app.post('/api/push/test', async (c) => c.json({ sent: await pushAll({ title: 'eCampus', body: 'Les notifications fonctionnent.', url: '/', tag: 'test' }) }));
  // Mise à jour en un clic (Cloudflare) : état, token (jamais renvoyé), lancement.
  app.get('/api/selfupdate', (c) => c.json(updateStatus()));
  app.put('/api/selfupdate/token', async (c) => {
    const b = await body(c);
    try { return c.json(await setUpdateToken({ token: b.token, account: b.account, script: b.script, host: c.req.header('x-forwarded-host') || new URL(c.req.url).host })); } catch (e) { return err(c, 400, e.message); }
  });
  app.delete('/api/selfupdate/token', (c) => { try { return c.json(clearUpdateToken()); } catch (e) { return err(c, 400, e.message); } });
  app.post('/api/selfupdate/apply', async (c) => {
    try { return c.json(await applyUpdate()); } catch (e) { return err(c, 400, e.message); }
  });
  // Messages du projet : masquer un message pour de bon.
  app.post('/api/messages/:id/dismiss', (c) => {
    const id = c.req.param('id');
    if (!validId(id)) return err(c, 400, 'message inconnu');
    dismissMessage(id);
    return c.json({ ok: true });
  });
  // Réglages des rappels : fréquence pour les devoirs, pour les DS, nouveaux devoirs et annonces.
  app.get('/api/notif-prefs', (c) => c.json({ ...getPrefs(), presets: PRESETS }));
  app.put('/api/notif-prefs', async (c) => {
    try { return c.json({ ...setPrefs(await body(c)), presets: PRESETS }); } catch (e) { return err(c, 400, e.message); }
  });

  registerTabs(app);
  app.notFound((c) => (c.req.path.startsWith('/api/') ? err(c, 404, 'introuvable') : c.text('Not found', 404)));
  app.onError((e, c) => { console.warn(`erreur ${c.req.method} ${c.req.path} : ${e.message}`); return err(c, 500, 'erreur interne'); });
  return app;
}

function registerTabs(app) {
  const groups = () => myGroups(rt.sql);

  app.get('/api/courses', (c) => {
    const rows = rt.sql.prepare('SELECT c.id, c.fullname, cc.json FROM courses c LEFT JOIN course_contents cc ON cc.course_id = c.id ORDER BY c.fullname').all();
    const g = groups();
    return c.json(rows.map((r) => {
      const mods = JSON.parse(r.json || '[]').flatMap((s) => s.modules).filter((m) => isMine(m.name, g));
      return {
        id: r.id, name: courseLabel(r.id, r.fullname), original: defaultName(r.fullname), renamed: hasAlias(r.id), code: r.fullname.match(/\(([^)]+)\)$/)?.[1] ?? '',
        files: mods.reduce((n, m) => n + m.files.length, 0), activities: mods.filter((m) => m.modname === 'assign').length,
      };
    }));
  });

  // Renommer une matière (nom vide : retour au nom d'eCampus).
  app.put('/api/courses/:id/alias', async (c) => {
    const id = Number(c.req.param('id'));
    if (!rt.sql.prepare('SELECT 1 FROM courses WHERE id = ?').get(id)) return err(c, 404, 'cours inconnu');
    const alias = String((await body(c)).alias ?? '').replace(/\s+/g, ' ').trim().slice(0, 60);
    if (alias) rt.sql.prepare('INSERT INTO course_alias(course_id, alias) VALUES(?,?) ON CONFLICT(course_id) DO UPDATE SET alias = excluded.alias').run(id, alias);
    else rt.sql.prepare('DELETE FROM course_alias WHERE course_id = ?').run(id);
    return c.json({ ok: true, name: courseLabel(id, rt.sql.prepare('SELECT fullname FROM courses WHERE id = ?').get(id).fullname) });
  });

  app.get('/api/courses/:id', (c) => {
    const row = rt.sql.prepare('SELECT c.id, c.fullname, cc.json FROM courses c LEFT JOIN course_contents cc ON cc.course_id = c.id WHERE c.id = ?').get(Number(c.req.param('id')));
    if (!row) return err(c, 404, 'cours inconnu');
    const g = groups();
    const now = nowSec();
    const sections = JSON.parse(row.json || '[]').map((s) => ({
      id: s.id, name: s.name, summary: cleanHtml(s.summary),
      modules: s.modules.filter((m) => isMine(m.name, g)).map((m) => {
        const aid = m.modname === 'assign' ? (assignmentByCmid(m.id)?.id ?? null) : null;
        return {
          id: m.id, name: m.name, modname: m.modname, badge: m.badge, href: webUrl(m.href),
          desc: cleanHtml(m.desc), files: withProxy(m.files),
          // Un devoir ouvre notre page de devoir ; les autres activités ouvrent eCampus.
          assignmentId: aid, ...(m.modname === 'assign' ? moduleState(aid, now) : {}), ecampusUrl: webUrl(m.url),
        };
      }),
    }));
    return c.json({ id: row.id, name: courseLabel(row.id, row.fullname), original: defaultName(row.fullname), renamed: hasAlias(row.id), code: row.fullname.match(/\(([^)]+)\)$/)?.[1] ?? '', ecampusUrl: `${siteUrl()}/course/view.php?id=${row.id}`, sections });
  });

  app.get('/api/calendar', (c) => {
    const edt = rt.sql.prepare('SELECT * FROM timetable ORDER BY start').all().map((e) => ({
      id: `edt-${e.uid}`, kind: 'edt', start: e.start, end: e.end, name: e.title, code: e.code, type: e.type, location: e.location, teacher: e.teacher, group: e.grp,
    }));
    const rows = rt.sql.prepare('SELECT e.*, c.fullname FROM calendar_events e LEFT JOIN courses c ON c.id = e.course_id ORDER BY e.timestart').all();
    const g = groups();
    const now = nowSec();
    const tasks = rows.filter((e) => isMine(e.name, g)).map((e) => {
      const assignmentId = e.module === 'assign' ? (assignmentByCmid(cmidOf(e.url))?.id ?? null) : null;
      // « En retard » = échéance passée ET devoir pas rendu, d'après l'état réel du dépôt (pas le drapeau de Moodle).
      const done = assignmentId ? rt.sql.prepare('SELECT s.status FROM assignments a LEFT JOIN submissions s ON s.assign_id = a.id WHERE a.id = ?').get(assignmentId)?.status === 'submitted' : false;
      return {
        id: e.id, start: e.timestart, kind: e.kind, overdue: e.kind === 'due' && !done && e.timestart < now, done, module: e.module,
        name: e.kind === 'due' ? e.name.replace(/ doit être rendu$/, '') : e.name,
        courseId: e.course_id, course: courseLabel(e.course_id, e.fullname), url: webUrl(e.url), assignmentId, state: moduleState(assignmentId, now).state,
      };
    });
    return c.json([...edt, ...tasks].sort((a, b) => a.start - b.start));
  });

  // Notes : bulletin ScoDoc (les notes Moodle ne sont plus affichées).
  app.get('/api/grades', (c) => c.json({ status: scodocStatus(), bulletin: latestBulletin() }));

  app.get('/api/news', (c) => {
    const g = groups();
    const announcements = rt.sql.prepare('SELECT a.*, c.fullname FROM announcements a LEFT JOIN courses c ON c.id = a.course_id ORDER BY a.created DESC LIMIT 40').all()
      .filter((a) => isMine(a.subject, g)).map((a) => ({ id: a.id, subject: a.subject, message: cleanHtml(a.message), author: a.author, created: a.created, courseId: a.course_id, course: courseLabel(a.course_id, a.fullname) }));
    const notifications = rt.sql.prepare('SELECT * FROM notifications ORDER BY created DESC').all().filter((n) => isMine(n.subject, g)).map((n) => ({
      id: n.id, subject: n.subject, created: n.created, read: !!n.is_read,
      assignmentId: /\/mod\/assign\//.test(n.url ?? '') ? (assignmentByCmid(cmidOf(n.url))?.id ?? null) : null, url: webUrl(n.url),
    }));
    return c.json({ announcements, notifications });
  });
}
