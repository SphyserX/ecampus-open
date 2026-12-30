import { rt } from '../core/runtime.mjs';
import { getMeta, setMeta } from './db.mjs';
import { getPrefs, upcoming, freshNotices } from '../core/reminders.mjs';
import { internalHostError } from './net.mjs';
import { encryptSecret, decryptSecret } from './secret.mjs';
import { generateVapid, sendPush } from './webpush.mjs';

const db = () => rt.sql;

// Clés VAPID : générées une fois, gardées en base.
export async function getVapid() {
  if (rt.vapid) return rt.vapid;
  let v = null;
  try { v = JSON.parse(getMeta('vapid') || 'null'); } catch { v = null; }
  if (!v?.publicKey) { v = await generateVapid(); setMeta('vapid', JSON.stringify(v)); }
  return (rt.vapid = v);
}
export const publicKey = async () => (await getVapid()).publicKey;
// Le sujet VAPID est l'adresse publique de l'appli : aucune donnée personnelle ne part vers le service push.
const subject = () => rt.env.PUBLIC_URL || getMeta('public_origin') || 'https://ecampus.invalid';

export function addSubscription(sub) {
  if (!sub?.endpoint || !sub?.keys?.p256dh || !sub?.keys?.auth) throw new Error('abonnement invalide');
  // HTTPS obligatoire ; un récepteur local en HTTP n'est accepté que pour les tests (ALLOW_LOCAL_HTTP=1).
  const secure = /^https:\/\//.test(sub.endpoint);
  const local = rt.env.ALLOW_LOCAL_HTTP === '1' && /^http:\/\/(127\.0\.0\.1|localhost)[:/]/.test(sub.endpoint);
  let url = null;
  try { url = new URL(sub.endpoint); } catch { url = null; }
  if ((!secure && !local) || !url || internalHostError(url)) throw new Error('abonnement invalide');
  db().prepare(`INSERT INTO push_subs(endpoint,p256dh,auth,created_at) VALUES(?,?,?,?)
    ON CONFLICT(endpoint) DO UPDATE SET p256dh=excluded.p256dh, auth=excluded.auth`).run(sub.endpoint, sub.keys.p256dh, sub.keys.auth, Math.floor(Date.now() / 1000));
}
export const removeSubscription = (endpoint) => db().prepare('DELETE FROM push_subs WHERE endpoint = ?').run(endpoint);
export const subscriptionCount = () => db().prepare('SELECT COUNT(*) n FROM push_subs').get().n;

// Les abonnements suivent APP_PASSWORD : le sceau (meta « push_seal ») ne se relit qu'avec le même mot de passe, sinon les
// appareils sont oubliés. Sans sceau, il est posé et les abonnements restent. Sans mot de passe (usage local), rien n'est retiré.
export async function pruneSubscriptions() {
  if (!rt.env.APP_PASSWORD) return;
  const seal = getMeta('push_seal');
  if (seal) {
    try { await decryptSecret(seal); return; } catch {
      if (getMeta('push_seal') !== seal) return; // déjà traité par un appel simultané
      db().exec('DELETE FROM push_subs');
      setMeta('push_seal', '');
    }
  }
  const fresh = await encryptSecret('push');
  if (!getMeta('push_seal')) setMeta('push_seal', fresh);
}

// Envoi réel ; remplaçable dans les tests.
let transport = async (sub, payload) => sendPush(sub, payload, { vapid: await getVapid(), subject: subject(), ttl: 6 * 3600 });
export const setTransport = (fn) => { transport = fn; };

const logFailure = (endpoint, e) => console.warn(`push-envoi ${new URL(endpoint).host} ${e.statusCode ?? e.code ?? e.name} ${String(e.body ?? e.message ?? '').replace(/\s+/g, ' ').slice(0, 160)}`);

// Envoi à un seul abonnement, résultat rendu tel quel (sert à confirmer un abonnement neuf).
export async function pushOne(sub, message) {
  try {
    await transport(sub, JSON.stringify(message));
    return { ok: true };
  } catch (e) {
    logFailure(sub.endpoint, e);
    if (e.statusCode === 404 || e.statusCode === 410) removeSubscription(sub.endpoint);
    return { ok: false, status: e.statusCode ?? null, detail: String(e.body ?? e.message ?? '').slice(0, 160) };
  }
}

export async function pushAll(message) {
  const payload = JSON.stringify(message);
  let sent = 0;
  if (subscriptionCount()) await pruneSubscriptions();
  for (const s of db().prepare('SELECT * FROM push_subs').all()) {
    try {
      await transport({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, payload);
      sent++;
    } catch (e) {
      logFailure(s.endpoint, e);
      if (e.statusCode === 404 || e.statusCode === 410) removeSubscription(s.endpoint); // abonnement révoqué
    }
  }
  return sent;
}

// Jamais deux fois le même rappel : la clé est réservée avant l'envoi (lecture puis écriture sans attente entre les deux).
const claim = (key) => {
  if (db().prepare('SELECT 1 FROM notif_log WHERE key = ?').get(key)) return false;
  db().prepare('INSERT INTO notif_log(key, sent_at) VALUES(?,?)').run(key, Math.floor(Date.now() / 1000));
  return true;
};
const seen = (key) => !!db().prepare('SELECT 1 FROM notif_log WHERE key = ?').get(key);

// Le seuil à notifier : le plus proche déjà franchi. Les seuils plus lointains sont marqués faits sans envoi.
export function pickReminder(at, now, isSent, list) {
  if (!at || at <= now) return null;
  const crossed = list.filter((t) => now >= at - t.before);
  if (!crossed.length) return null;
  const latest = crossed[crossed.length - 1];
  return { latest, skip: crossed.slice(0, -1), already: isSent(latest.tag) };
}

const TAG = { assign: 'due', quiz: 'quiz', perso: 'perso', exam: 'exam' }; // une notification remplace la précédente du même devoir, test, tâche ou épreuve
const KEY = { assign: 'remind', quiz: 'quiz', perso: 'perso', exam: 'exam' };
// Envois au plus par passage : un Worker n'a droit qu'à 50 requêtes, synchro comprise. Le reste n'est pas encore réservé et part au
// passage suivant (5 minutes).
const MAX_SENDS = 20;
export async function runNotifications(now = Math.floor(Date.now() / 1000)) {
  if (!subscriptionCount()) {
    // Personne à prévenir : tout est quand même noté comme connu, pour que rien d'ancien ne ressorte au premier abonnement.
    for await (const _ of freshNotices(now));
    return { sent: 0, reason: 'aucun abonné' };
  }
  if (!getMeta('push_seal')) await pruneSubscriptions();
  let sent = 0, left = Math.max(1, Math.floor(MAX_SENDS / subscriptionCount()));
  for await (const n of freshNotices(now, { room: () => left > 0 })) { left--; sent += await pushAll({ title: n.title, body: n.body, url: `/${n.route}`, tag: n.key.replace(':', '-') }); }
  for (const u of await upcoming(now)) {
    const base = `${KEY[u.kind]}:${u.id}:${u.at}`;
    const r = pickReminder(u.at, now, (tag) => seen(`${base}:${tag}`), u.thresholds);
    if (!r || r.already) continue;
    if (left <= 0) break;
    for (const t of r.skip) claim(`${base}:${t.tag}`);
    if (claim(`${base}:${r.latest.tag}`)) left--, sent += await pushAll({ title: u.title(r.latest, now), body: u.body, url: `/${u.route}`, tag: `${TAG[u.kind]}-${u.id}` });
  }
  return { sent };
}

// Message de l'auteur marqué « notify », sauf si la préférence « msg » le coupe.
export async function notifyMessage(m) {
  if ((await getPrefs()).msg) await pushAll({ title: m.title, body: m.body ?? '', url: '/', tag: `msg-${m.id}` });
}

// Token refusé par eCampus : une seule alerte par épisode, remise à zéro quand une synchro réussit.
export async function notifyTokenExpired(renewReason) {
  if (getMeta('token_alert') === '1') return;
  setMeta('token_alert', '1');
  await pushAll({
    title: 'Token eCampus expiré',
    body: renewReason ? `Renouvellement automatique impossible : ${renewReason}` : 'Ouvre les réglages de l’appli et reconnecte-toi.',
    url: '/', tag: 'token',
  });
}
export const clearTokenAlert = () => setMeta('token_alert', '0');
