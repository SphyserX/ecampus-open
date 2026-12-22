// Messages du projet : un fichier publié dans le dépôt (announcements.json de la branche main), lu toutes les 6 h.
// Sens unique : rien de l'utilisateur n'est envoyé (ni cookie, ni identifiant, ni réponse). Un formulaire est un lien
// externe, ouvert seulement si l'utilisateur clique. Un échec ne gêne jamais l'appli.
import { rt } from './runtime.mjs';
import { getMeta, setMeta } from './db.mjs';
import { REPO } from './version.mjs';
import { getPrefs, pushAll } from './notify.mjs';

const EVERY = 6 * 3600;
const RETRY = 3600; // après un échec, nouvel essai dans l'heure
const TIMEOUT_MS = 3000;
const MAX_MESSAGES = 10;
const MAX_DISMISSED = 200;
const nowSec = () => Math.floor(Date.now() / 1000);
const enabled = () => !['off', '0', 'false'].includes(String(rt.env.BROADCAST_CHECK ?? '').trim().toLowerCase());
const sourceUrl = () => rt.env.BROADCAST_URL || `https://raw.githubusercontent.com/${REPO}/main/announcements.json`;

const ID = /^[A-Za-z0-9][A-Za-z0-9-]{0,63}$/;
const DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
export const validId = (id) => typeof id === 'string' && ID.test(id);
const text = (v, max) => typeof v === 'string' && v.length <= max;
const validDate = (s) => {
  const m = typeof s === 'string' && s.match(DATE);
  if (!m) return false;
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  return d.getUTCFullYear() === +m[1] && d.getUTCMonth() === +m[2] - 1 && d.getUTCDate() === +m[3];
};
const validLink = (s) => {
  if (!text(s, 500)) return false;
  try { const u = new URL(s); return u.protocol === 'https:' && !!u.hostname; } catch { return false; }
};

// Une entrée valide, réduite aux champs connus ; null sinon.
function clean(m) {
  if (!m || typeof m !== 'object' || !validId(m.id) || !text(m.title, 120) || !m.title.trim()) return null;
  const out = { id: m.id, title: m.title };
  if (m.body !== undefined) { if (!text(m.body, 1000)) return null; out.body = m.body; }
  if (m.link !== undefined) { if (!validLink(m.link)) return null; out.link = m.link; }
  if (m.linkLabel !== undefined) { if (!text(m.linkLabel, 40)) return null; out.linkLabel = m.linkLabel; }
  if (m.until !== undefined) { if (!validDate(m.until)) return null; out.until = m.until; }
  if (m.notify !== undefined) { if (typeof m.notify !== 'boolean') return null; out.notify = m.notify; }
  return out;
}

const readList = (key) => { try { const v = JSON.parse(getMeta(key) || '[]'); return Array.isArray(v) ? v : []; } catch { return []; } };
const today = (now) => new Date(now * 1000).toISOString().slice(0, 10);
const live = (m, now) => !m.until || m.until >= today(now);

// Messages à montrer : ni expirés (until = dernier jour affiché), ni masqués. Sans le champ notify.
export function activeMessages(now = nowSec()) {
  if (!enabled()) return [];
  const dismissed = new Set(readList('broadcast_dismissed'));
  return readList('broadcast_items').filter((m) => live(m, now) && !dismissed.has(m.id)).map(({ notify, ...m }) => m);
}

export function dismissMessage(id) {
  if (!validId(id)) return false;
  const list = readList('broadcast_dismissed').filter((x) => x !== id);
  list.push(id);
  setMeta('broadcast_dismissed', JSON.stringify(list.slice(-MAX_DISMISSED)));
  return true;
}

// Une notification par message marqué notify, une seule fois, si la préférence « msg » le permet.
async function notifyNew(items, now) {
  const notified = readList('broadcast_notified');
  const dismissed = new Set(readList('broadcast_dismissed'));
  const fresh = items.filter((m) => m.notify && live(m, now) && !dismissed.has(m.id) && !notified.includes(m.id));
  if (!fresh.length) return;
  // Marqués avant l'envoi : un envoi qui échoue n'est pas répété à chaque lecture.
  setMeta('broadcast_notified', JSON.stringify([...notified, ...fresh.map((m) => m.id)].slice(-MAX_DISMISSED)));
  if (getPrefs().msg === false) return;
  for (const m of fresh) await pushAll({ title: m.title, body: m.body ?? '', url: '/', tag: `msg-${m.id}` });
}

let checking = false;
export async function checkBroadcast(now = nowSec()) {
  if (checking) return;
  checking = true;
  try { await runCheck(now); } finally { checking = false; }
}

async function runCheck(now) {
  if (!enabled()) return;
  const last = getMeta('broadcast_checked');
  if (last !== null && Number(last) <= now && now - Number(last) < EVERY) return; // une date future (horloge déréglée) ne bloque pas
  try {
    const res = await fetch(sourceUrl(), { headers: { accept: 'application/json', 'user-agent': 'ecampus-open' }, signal: AbortSignal.timeout(TIMEOUT_MS) });
    let items;
    if (res.status === 404) { // fichier retiré : plus de messages
      await res.body?.cancel();
      items = [];
    } else {
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const j = await res.json();
      if (!j || !Array.isArray(j.messages)) throw new Error('réponse inattendue');
      items = j.messages.map(clean).filter(Boolean).slice(0, MAX_MESSAGES);
    }
    setMeta('broadcast_items', JSON.stringify(items));
    setMeta('broadcast_checked', now);
    await notifyNew(items, now);
  } catch (e) {
    console.warn(`messages du projet : lecture échouée (${String(e?.message ?? e).slice(0, 80)}), nouvel essai dans une heure`);
    setMeta('broadcast_checked', now - EVERY + RETRY);
  }
}
