// Messages de l'auteur : annonces.json de la branche main, lu au plus toutes les 6 heures. Sens unique : rien n'est envoyé.
// Appli ouverte, la lecture se fait ici et le message s'affiche en bandeau ; appli fermée, Broadcast.kt lit le même fichier,
// range les mêmes clés meta (broadcast_*) et envoie la notification.
import { rt } from './runtime.mjs';
import { getMeta, setMeta } from './db.mjs';

const EVERY = 6 * 3600;
const MAX_MESSAGES = 10;
const MAX_IDS = 200;
const nowSec = () => Math.floor(Date.now() / 1000);
const text = (v, max) => typeof v === 'string' && v.trim() !== '' && v.length <= max;
export const validId = (id) => typeof id === 'string' && /^[a-z0-9][a-z0-9-]{0,63}$/.test(id);
const validDate = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s)) && new Date(s).toISOString().startsWith(s);
const validLink = (s) => { try { return text(s, 500) && new URL(s).protocol === 'https:'; } catch { return false; } };

// Une entrée réduite aux champs connus, ou null si l'un d'eux est invalide.
export function cleanMessage(m) {
  if (!m || typeof m !== 'object' || !validId(m.id) || !text(m.title, 120)) return null;
  const rules = { body: (v) => text(v, 1000), link: validLink, linkLabel: (v) => text(v, 40), until: validDate, notify: (v) => typeof v === 'boolean' };
  const out = { id: m.id, title: m.title };
  for (const [k, ok] of Object.entries(rules)) {
    if (m[k] === undefined) continue;
    if (!ok(m[k])) return null;
    out[k] = m[k];
  }
  return out;
}

const list = async (key) => { try { const v = JSON.parse((await getMeta(key)) || '[]'); return Array.isArray(v) ? v : []; } catch { return []; } };
const live = (m, now) => !m.until || m.until >= new Date(now * 1000).toISOString().slice(0, 10);

// Messages à montrer : ni expirés (until = dernier jour affiché), ni masqués.
export async function activeMessages(now = nowSec()) {
  const hidden = new Set(await list('broadcast_dismissed'));
  return (await list('broadcast_items')).map(cleanMessage).filter((m) => m && live(m, now) && !hidden.has(m.id));
}

export async function dismissMessage(id) {
  if (!validId(id)) return false;
  await setMeta('broadcast_dismissed', JSON.stringify([...(await list('broadcast_dismissed')).filter((x) => x !== id), id].slice(-MAX_IDS)));
  return true;
}

// Rend true si une lecture a eu lieu. Un échec ne gêne jamais l'appli : nouvel essai à la prochaine ouverture.
export async function checkMessages(now = nowSec()) {
  const url = rt.env.BROADCAST_URL;
  const last = Number(await getMeta('broadcast_checked')) || 0;
  if (!url || (last <= now && now - last < Number(rt.env.BROADCAST_EVERY_S ?? EVERY))) return false;
  try {
    const res = await rt.net.get(url, { timeoutMs: 10000 });
    if (res.status !== 200 && res.status !== 404) return false;
    const raw = res.status === 404 ? { messages: [] } : JSON.parse(res.body);
    if (!Array.isArray(raw?.messages)) return false;
    const items = raw.messages.map(cleanMessage).filter(Boolean).slice(0, MAX_MESSAGES);
    await setMeta('broadcast_items', JSON.stringify(items));
    // Le bandeau est à l'écran : pas de notification en double plus tard, appli fermée.
    await setMeta('broadcast_notified', JSON.stringify([...new Set([...(await list('broadcast_notified')), ...items.map((m) => m.id)])].slice(-MAX_IDS)));
    await setMeta('broadcast_checked', now);
    return true;
  } catch { return false; }
}
