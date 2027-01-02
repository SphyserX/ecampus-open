import { Hono } from 'hono';
import { searchUpdate, setChannel } from './update.mjs';
import { getCookie, setCookie, deleteCookie } from 'hono/cookie';
import { bodyLimit } from 'hono/body-limit';
import { rt } from '../core/runtime.mjs';
import { mountCore, err, body } from '../core/api.mjs';
import { call } from '../core/moodle.mjs';
import { startSync, requestTasks } from '../core/sync.mjs';
import { isEcampusFile } from '../core/files.mjs';
import { depositRoute } from '../core/deposit.mjs';
import { extractToken } from '../core/token.mjs';
import { getMeta, setMeta } from './db.mjs';
import { serveFile } from './files.mjs';
import { deposit, checkWithdraw, maxUploadBytes, tooBig } from './deposit.mjs';
import { tokenFromCredentials, SsoError, SsoRefusedError } from './sso.mjs';
import { saveCredentials, clearCredentials, disableNotes, hasStoredCredentials, notesEnabled, storedCredentials, query as scodocQuery, CredentialsRefused, HostChanged } from './scodoc.mjs';
import { renewEnabled, renewState } from './renew.mjs';
import { publicKey, addSubscription, removeSubscription, subscriptionCount, pruneSubscriptions, pushAll, pushOne } from './notify.mjs';
import { updateStatus, setUpdateToken, clearUpdateToken, applyUpdate } from './selfupdate.mjs';
import { COOKIE, DEVICE, MAX_FAILS, MAX_FAILS_UNKNOWN, authRequired, passwordSet, issueSession, checkSession, issueDevice, checkDevice, checkPassword, lockedFor, recordFailure, releaseFailure, clearFailures } from './auth.mjs';

const nowSec = () => Math.floor(Date.now() / 1000);
// Taille maximale d'un corps de requête, contrôlée avant de le garder en mémoire.
const limit = (maxSize, message = 'requête trop grosse') => bodyLimit({ maxSize, onError: (c) => err(c, 413, message) });
const LOCAL_HOSTS = ['127.0.0.1', 'localhost', '[::1]'];
// HTTPS direct, ou derrière un reverse proxy qui termine le TLS.
const isHttps = (c) => new URL(c.req.url).protocol === 'https:' || c.req.header('x-forwarded-proto') === 'https';
const sameSite = (origin, host) => { try { return new URL(origin).host === host; } catch { return false; } };
async function setDevice(c) {
  const d = await issueDevice();
  setCookie(c, DEVICE, d.value, { httpOnly: true, sameSite: 'Lax', secure: isHttps(c), path: '/', maxAge: d.maxAge });
}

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
    if (c.req.path === '/api/notes/import') return limit(5242880)(c, next);
    if (!c.req.path.endsWith('/deposit')) return limit(262144)(c, next);
    return limit(maxUploadBytes() + 65536, tooBig(maxUploadBytes()))(c, next);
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
  async function saveToken(c, token, info) {
    setMeta('ecampus_token', token);
    setMeta('token_alert', '0');
    setMeta('sync_error', '');
    setMeta('renew_error', '');
    if (await startSync('token')) rt.kick();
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
    const saved = await saveToken(c, token, info);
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
    let expectedHost = null, fromStore = false;
    if (!user && !password) {
      // Identifiants gardés mais illisibles (APP_PASSWORD changé depuis) : comme s'il n'y en avait pas.
      const stored = await storedCredentials().catch(() => null);
      if (!stored) return err(c, 400, 'Identifiant et mot de passe requis (ceux qui étaient gardés sont illisibles : ressaisis-les).');
      ({ user, password } = stored);
      expectedHost = getMeta('sso_host');
      fromStore = true;
    }
    // Le verrou est relu après la lecture des identifiants, puis l'essai est compté avant l'attente du réseau.
    const locked = lockedFor(nowSec(), 'sso_fail');
    if (locked) return err(c, 429, `Trop d'essais. Réessaie dans ${Math.ceil(locked / 60)} min.`);
    recordFailure(nowSec(), 'sso_fail');
    let token, info;
    try { token = await tokenFromCredentials({ username: user, password, expectedHost, stored: fromStore, accept: async (t) => { info = await siteInfo(t); } }); } catch (e) {
      if (!(e instanceof SsoRefusedError) || e.unsent) releaseFailure('sso_fail');
      if (e instanceof SsoError) return err(c, 400, e.message);
      return err(c, 502, 'Connexion à eCampus impossible pour le moment. Réessaie plus tard.');
    }
    clearFailures('sso_fail');
    await saveToken(c, token, info);
    if (!hasStoredCredentials()) setMeta('notes_on', '');
    if (!fromStore) await saveCredentials(user, password); // déjà gardés : un refus par un autre CAS reste retenu
    setMeta('renew_token', '1'); setMeta('renew_error', '');
    return c.json({ ok: true, renew: renewState() });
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
      // Seul un refus du CAS après envoi compte dans le blocage ; une page de maintenance ou d'erreur est un problème passager.
      if (e.unsent) releaseFailure('scodoc_fail');
      if (e instanceof CredentialsRefused) return err(c, 400, b.useStored === true ? 'Les identifiants gardés sont refusés : ressaisis-les.' : 'Identifiant ou mot de passe refusé.');
      releaseFailure('scodoc_fail');
      if (e instanceof HostChanged) return err(c, 400, e.message);
      return err(c, 502, 'Le site des bulletins ne répond pas pour le moment. Réessaie plus tard.');
    }
    clearFailures('scodoc_fail');
    if (fromStore) setMeta('scodoc_blocked', ''); else await saveCredentials(user, password);
    setMeta('notes_on', '1');
    if (await requestTasks('notes', ['scodoc'])) rt.kick();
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
  mountCore(app);

  app.get('/api/file', (c) => {
    const { u, download, name } = c.req.query();
    if (!u || !isEcampusFile(u)) return err(c, 400, 'adresse refusée');
    return serveFile(u, { download: download === '1', name: name || 'fichier' });
  });

  app.post('/api/assignments/:id/deposit', depositRoute(deposit));
  app.post('/api/assignments/:id/withdraw/check', depositRoute(checkWithdraw));

  // ---- Notifications Web Push ----
  app.get('/api/push/key', async (c) => c.json({ publicKey: await publicKey(), subscribers: subscriptionCount() }));
  // Abonnement : enregistré puis confirmé par une vraie notification ; un refus du service push est renvoyé au téléphone.
  app.post('/api/push/subscribe', async (c) => {
    const sub = await body(c);
    await pruneSubscriptions();
    try { addSubscription(sub); } catch (e) { return err(c, 400, e.message); }
    // Réenregistrement d'un appareil déjà abonné : pas de notification.
    if (sub.silent === true) return c.json({ ok: true });
    const r = await pushOne(sub, { title: 'Campuni', body: 'Notifications activées sur cet appareil.', url: '/', tag: 'test' });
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
  app.post('/api/push/test', async (c) => c.json({ sent: await pushAll({ title: 'Campuni', body: 'Les notifications fonctionnent.', url: '/', tag: 'test' }) }));
  // Recherche d'une nouvelle version, à la demande (Réglages).
  app.post('/api/update/check', async (c) => c.json(await searchUpdate()));
  // Canal de mise à jour : stable ou dev.
  app.put('/api/update/channel', async (c) => {
    const { channel } = await body(c);
    try { return c.json(await setChannel(channel)); } catch (e) { return err(c, 400, e.message); }
  });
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
  app.notFound((c) => (c.req.path.startsWith('/api/') ? err(c, 404, 'introuvable') : c.text('Not found', 404)));
  app.onError((e, c) => { console.warn(`erreur ${c.req.method} ${c.req.path} : ${e.message}`); return err(c, 500, 'erreur interne'); });
  return app;
}
