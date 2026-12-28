// Messages de l'auteur : un fichier publié sur la branche main du dépôt (web : announcements.json ; Android : annonces.json), lu
// toutes les 6 h. Sens unique : rien de l'utilisateur n'est envoyé (ni cookie, ni identifiant, ni réponse). Un formulaire est un
// lien externe, ouvert seulement si l'utilisateur le touche. Un échec ne gêne jamais l'appli. Sur Android, Broadcast.kt lit le
// même fichier appli fermée et range les mêmes clés meta (broadcast_*).
import { rt } from './runtime.mjs';
import { getMeta, setMeta, SET_META } from './db.mjs';

const MAX_MESSAGES = 10;
const MAX_IDS = 200;
const nowSec = () => Math.floor(Date.now() / 1000);

export const validId = (id) => typeof id === 'string' && /^[A-Za-z0-9][A-Za-z0-9-]{0,63}$/.test(id);
const text = (v, max) => typeof v === 'string' && v.length <= max;
const validDate = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s)) && new Date(s).toISOString().startsWith(s);
const validLink = (s) => {
  if (!text(s, 500)) return false;
  try { const u = new URL(s); return u.protocol === 'https:' && !!u.hostname; } catch { return false; }
};
const RULES = { body: (v) => text(v, 1000), link: validLink, linkLabel: (v) => text(v, 40), until: validDate, notify: (v) => typeof v === 'boolean' };

// Une entrée réduite aux champs connus, ou null si l'un d'eux est invalide.
export function cleanMessage(m) {
  if (!m || typeof m !== 'object' || !validId(m.id) || !text(m.title, 120) || !m.title.trim()) return null;
  const out = { id: m.id, title: m.title };
  for (const [k, ok] of Object.entries(RULES)) {
    if (m[k] === undefined) continue;
    if (!ok(m[k])) return null;
    out[k] = m[k];
  }
  return out;
}

const parseList = (raw) => { try { const v = JSON.parse(raw || '[]'); return Array.isArray(v) ? v : []; } catch { return []; } };
const list = async (key) => parseList(await getMeta(key));
// until : dernier jour affiché.
const live = (m, now) => !m.until || m.until >= new Date(now * 1000).toISOString().slice(0, 10);

// Messages à montrer : ni expirés, ni masqués. Sans le champ notify, qui ne regarde que les notifications.
export async function activeMessages(now = nowSec()) {
  if (!rt.messages.enabled()) return [];
  const hidden = new Set(await list('broadcast_dismissed'));
  return (await list('broadcast_items')).map(cleanMessage).filter((m) => m && live(m, now) && !hidden.has(m.id)).map(({ notify, ...m }) => m);
}

// Masqué, un message ne revient plus.
export async function dismissMessage(id) {
  if (!validId(id)) return false;
  await rt.db.tx(function* (t) {
    const hidden = parseList((yield t.get("SELECT value FROM meta WHERE key = 'broadcast_dismissed'"))?.value);
    yield t.run(SET_META, 'broadcast_dismissed', JSON.stringify([...hidden.filter((x) => x !== id), id].slice(-MAX_IDS)));
  });
  return true;
}

// Lit le fichier s'il date. Rend true si une lecture a abouti. Deux passages simultanés ne font qu'une requête.
let checking = false;
export async function checkMessages(now = nowSec()) {
  if (checking || !rt.messages.enabled()) return false;
  checking = true;
  try { return await read(now); } finally { checking = false; }
}

async function read(now) {
  const { everyS, retryS, onScreen } = rt.messages;
  const last = await getMeta('broadcast_checked');
  if (last !== null && Number(last) <= now && now - Number(last) < everyS) return false; // une date future (horloge déréglée) ne bloque pas
  let items;
  try {
    const res = await rt.messages.read();
    if (res.status !== 200 && res.status !== 404) throw new Error(`HTTP ${res.status}`);
    const raw = res.status === 404 ? { messages: [] } : JSON.parse(res.body); // fichier retiré : plus de messages
    if (!Array.isArray(raw?.messages)) throw new Error('réponse inattendue');
    items = raw.messages.map(cleanMessage).filter(Boolean).slice(0, MAX_MESSAGES);
  } catch (e) {
    if (retryS != null) {
      console.warn(`messages du projet : lecture échouée (${String(e?.message ?? e).slice(0, 80)}), nouvel essai plus tard`);
      await setMeta('broadcast_checked', now - everyS + retryS);
    }
    return false;
  }
  await setMeta('broadcast_items', JSON.stringify(items));
  await setMeta('broadcast_checked', now);
  const notified = await list('broadcast_notified');
  const hidden = new Set(await list('broadcast_dismissed'));
  const fresh = items.filter((m) => m.notify && live(m, now) && !hidden.has(m.id) && !notified.includes(m.id));
  // Marqués avant l'envoi : un envoi qui échoue n'est pas répété à chaque lecture. Bandeau déjà à l'écran : tous sont marqués,
  // sans notification en double plus tard.
  const done = (onScreen ? items : fresh).map((m) => m.id);
  if (done.length || onScreen) await setMeta('broadcast_notified', JSON.stringify([...new Set([...notified, ...done])].slice(-MAX_IDS)));
  if (!onScreen) for (const m of fresh) await rt.messages.notify(m);
  return true;
}
