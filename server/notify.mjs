import { rt } from './runtime.mjs';
import { getMeta, setMeta } from './db.mjs';
import { isMine, myGroups } from './groups.mjs';
import { courseLabel } from './names.mjs';
import { upcomingExams, internalHostError } from './ical.mjs';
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

// Jamais deux fois la même notification : la clé est réservée avant l'envoi (lecture puis écriture sans attente entre les deux).
const claim = (key) => {
  if (db().prepare('SELECT 1 FROM notif_log WHERE key = ?').get(key)) return false;
  db().prepare('INSERT INTO notif_log(key, sent_at) VALUES(?,?)').run(key, Math.floor(Date.now() / 1000));
  return true;
};
const seen = (key) => !!db().prepare('SELECT 1 FROM notif_log WHERE key = ?').get(key);

// Seuils de rappel, du plus lointain au plus proche : jours (d), heures (h) ou minutes (m).
const UNIT = { d: [86400, 'j'], h: [3600, 'h'], m: [60, 'm'] };
export function parseReminders(spec) {
  const out = [];
  for (const part of String(spec ?? '').split(',')) {
    const m = part.trim().match(/^(\d+)([dhm])$/i);
    if (!m) continue;
    const n = Number(m[1]), [sec, letter] = UNIT[m[2].toLowerCase()];
    if (n <= 0) continue;
    const label = letter === 'j' ? (n === 1 ? 'demain' : `dans ${n} jours`) : letter === 'h' ? `dans ${n} heure${n > 1 ? 's' : ''}` : `dans ${n} minutes`;
    out.push({ tag: `${letter}${n}`, token: `${n}${m[2].toLowerCase()}`, before: n * sec, label });
  }
  return out.sort((a, b) => b.before - a.before);
}

// Réglages de rappels, modifiables dans l'appli (meta « notif_prefs »). Sans réglage enregistré : REMINDERS (ou 3d,1d,3h)
// pour les devoirs, 2d pour les DS et soutenances, annonces et nouveaux devoirs activés.
export const PRESETS = { assign: ['7d', '3d', '2d', '1d', '12h', '6h', '3h', '1h'], exam: ['7d', '3d', '2d', '1d', '12h', '3h', '1h'] };
const MAX_LEAD = 60 * 86400;
export function getPrefs() {
  let saved = {};
  try { saved = JSON.parse(getMeta('notif_prefs') || '{}') ?? {}; } catch { saved = {}; }
  const fromEnv = parseReminders(rt.env.REMINDERS ?? '3d,1d,3h');
  const tokens = (v, dflt) => (Array.isArray(v) ? parseReminders(v.join(',')).map((t) => t.token) : dflt);
  return {
    assign: tokens(saved.assign, (fromEnv.length ? fromEnv : parseReminders('3d,1d,3h')).map((t) => t.token)),
    exam: tokens(saved.exam, ['2d']),
    news: saved.news !== false,
    ann: saved.ann !== false,
    msg: saved.msg !== false,
  };
}
export function setPrefs(p) {
  const cur = getPrefs();
  const norm = (v, key) => {
    if (v === undefined) return cur[key];
    if (!Array.isArray(v) || v.length > 12) throw new Error('liste de rappels invalide');
    const parsed = parseReminders(v.join(','));
    if (parsed.length !== v.length || parsed.some((t) => t.before > MAX_LEAD)) throw new Error('rappel invalide (exemples : 3d, 12h, 30m ; 60 jours au plus)');
    return [...new Set(parsed.map((t) => t.token))];
  };
  const next = {
    assign: norm(p.assign, 'assign'), exam: norm(p.exam, 'exam'),
    news: typeof p.news === 'boolean' ? p.news : cur.news, ann: typeof p.ann === 'boolean' ? p.ann : cur.ann,
    msg: typeof p.msg === 'boolean' ? p.msg : cur.msg,
  };
  setMeta('notif_prefs', JSON.stringify(next));
  return next;
}
const thresholds = (kind) => parseReminders(getPrefs()[kind].join(','));

// Le seuil à notifier : le plus proche déjà franchi. Les seuils plus lointains sont marqués faits sans envoi.
export function pickReminder(duedate, now, isSent, list = thresholds('assign')) {
  if (!duedate || duedate <= now) return null;
  const crossed = list.filter((t) => now >= duedate - t.before);
  if (!crossed.length) return null;
  const latest = crossed[crossed.length - 1];
  return { latest, skip: crossed.slice(0, -1), already: isSent(latest.tag) };
}

export async function runNotifications(now = Math.floor(Date.now() / 1000)) {
  if (!subscriptionCount()) return { sent: 0, reason: 'aucun abonné' };
  if (!getMeta('push_seal')) await pruneSubscriptions();

  // Première exécution : les devoirs déjà connus ne déclenchent pas d'alerte « nouveau ».
  if (!getMeta('notif_baseline')) {
    const ins = db().prepare('INSERT OR IGNORE INTO notif_log(key, sent_at) VALUES(?,?)');
    for (const r of db().prepare('SELECT id FROM assignments').all()) ins.run(`new:${r.id}`, now);
    setMeta('notif_baseline', now);
  }

  let sent = 0;
  const prefs = getPrefs();
  // Annonces des professeurs : une alerte par annonce, les annonces déjà connues ne comptent pas la première fois.
  const groups = myGroups(db());
  const anns = db().prepare('SELECT a.id, a.subject, a.course_id, c.fullname FROM announcements a LEFT JOIN courses c ON c.id = a.course_id').all().filter((a) => isMine(a.subject, groups));
  const firstAnn = !getMeta('notif_baseline_ann');
  for (const a of anns) {
    if (!claim(`ann:${a.id}`) || firstAnn || !prefs.ann) continue;
    sent += await pushAll({ title: `Annonce : ${a.subject}`, body: courseLabel(a.course_id, a.fullname), url: '/#/news', tag: `ann-${a.id}` });
  }
  if (firstAnn) setMeta('notif_baseline_ann', now);

  const rows = db().prepare(`SELECT a.id, a.name, a.duedate, a.course_id, c.fullname, s.status FROM assignments a
    JOIN courses c ON c.id = a.course_id LEFT JOIN submissions s ON s.assign_id = a.id WHERE a.mine = 1`).all();
  const when = new Intl.DateTimeFormat('fr-FR', { timeZone: 'Europe/Paris', weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

  for (const a of rows) {
    if (claim(`new:${a.id}`) && prefs.news) {
      sent += await pushAll({ title: 'Nouveau devoir', body: `${a.name} · ${courseLabel(a.course_id, a.fullname)}`, url: `/#/a/${a.id}`, tag: `new-${a.id}` });
    }
    if (a.status === 'submitted') continue; // rendu : plus de rappel
    const r = pickReminder(a.duedate, now, (tag) => seen(`remind:${a.id}:${a.duedate}:${tag}`));
    if (!r) continue;
    for (const t of r.skip) claim(`remind:${a.id}:${a.duedate}:${t.tag}`);
    if (claim(`remind:${a.id}:${a.duedate}:${r.latest.tag}`)) {
      const d = new Date(a.duedate * 1000);
      sent += await pushAll({
        title: `À rendre ${r.latest.label} : ${a.name}`,
        body: `${courseLabel(a.course_id, a.fullname)} · ${when.format(d).replace(':', 'h')}`,
        url: `/#/a/${a.id}`, tag: `due-${a.id}`,
      });
    }
  }
  // DS et soutenances : mêmes seuils réglables que les devoirs, avec leur propre liste (2d par défaut).
  const examThr = thresholds('exam');
  for (const e of upcomingExams(now)) {
    if (e.start <= now) continue;
    const base = `exam:${e.uid}:${e.start}`;
    const r = pickReminder(e.start, now, (tag) => seen(`${base}:${tag}`), examThr);
    if (!r) continue;
    for (const t of r.skip) claim(`${base}:${t.tag}`);
    if (!claim(`${base}:${r.latest.tag}`)) continue;
    const name = e.courseId ? courseLabel(e.courseId, e.courseFull) : e.title;
    sent += await pushAll({
      title: `${e.kind} ${r.latest.tag.startsWith('j') ? relativeDay(e.start, now) : r.latest.label} : ${name}`,
      body: [when.format(new Date(e.start * 1000)).replace(':', 'h'), e.location].filter(Boolean).join(' · '),
      url: '/#/', tag: `exam-${e.uid}`,
    });
  }
  return { sent };
}

// « dans 2 jours », « demain » ou « aujourd'hui », en jours calendaires à Paris.
const dayKey = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris' });
export function relativeDay(ts, now) {
  const d = Math.round((Date.parse(dayKey.format(new Date(ts * 1000))) - Date.parse(dayKey.format(new Date(now * 1000)))) / 86400000);
  return d <= 0 ? "aujourd'hui" : d === 1 ? 'demain' : `dans ${d} jours`;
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
