// Savoir si une version plus récente est publiée : une requête par jour vers l'API des releases GitHub.
// Rien de l'utilisateur n'est envoyé (ni cookie, ni identifiant) ; un échec ne gêne jamais l'appli.
import { rt } from './runtime.mjs';
import { getMeta, setMeta } from './db.mjs';
import { VERSION, REPO } from './version.mjs';

const DAY = 86400;
const RETRY = 3600; // après un échec, nouvel essai dans l'heure
const TIMEOUT_MS = 3000;
const nowSec = () => Math.floor(Date.now() / 1000);
const enabled = () => !['off', '0', 'false'].includes(String(rt.env.UPDATE_CHECK ?? '').trim().toLowerCase());

// « v1.2.3 », « 1.2 » ou « 2 » : trois nombres, rien d'autre (les préversions sont refusées).
export function parseTag(tag) {
  const m = typeof tag === 'string' && tag.match(/^v?(\d{1,6})(?:\.(\d{1,6}))?(?:\.(\d{1,6}))?$/);
  return m ? [Number(m[1]), Number(m[2] ?? 0), Number(m[3] ?? 0)] : null;
}

export function isNewer(latest, current) {
  const a = parseTag(latest), b = parseTag(current);
  if (!a || !b) return false;
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] > b[i];
  return false;
}

// Le lien de la release doit rester sur github.com : il est affiché tel quel dans l'interface.
const RELEASE_URL = /^https:\/\/github\.com\/[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+(\/[A-Za-z0-9._~%/-]*)?$/;

let checking = false;
// Deux passages du planificateur qui se chevauchent (cron et alarme) ne font qu'une requête : le second ne fait rien
// (il n'attend pas la requête de l'autre, qui appartient à une autre invocation du Worker).
export async function checkUpdate(now = nowSec()) {
  if (checking) return;
  checking = true;
  try { await runCheck(now); } finally { checking = false; }
}

async function runCheck(now) {
  if (!enabled()) return;
  const last = getMeta('update_checked');
  if (last !== null && Number(last) <= now && now - Number(last) < DAY) return; // une date future (horloge déréglée) ne bloque pas
  try {
    const res = await fetch(rt.env.UPDATE_URL || `https://api.github.com/repos/${REPO}/releases/latest`, {
      headers: { accept: 'application/vnd.github+json', 'user-agent': 'ecampus-open' },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (res.status === 404) { // aucune release publiée
      if (rt.env.UPDATE_URL) console.warn(`mise à jour : ${rt.env.UPDATE_URL} répond 404 (adresse fausse, ou aucune release publiée)`);
      setMeta('update_latest', '');
      setMeta('update_url', '');
      setMeta('update_checked', now);
      return;
    }
    if (res.status === 403 || res.status === 429) { // limite de débit de l'API sans authentification : réessayer chaque heure ne servirait à rien
      console.warn(`mise à jour : GitHub répond ${res.status} (limite de débit), nouvel essai dans 24 h`);
      setMeta('update_checked', now);
      return;
    }
    if (!res.ok) throw new Error(`GitHub ${res.status}`);
    const j = await res.json();
    const v = parseTag(j?.tag_name);
    if (typeof j?.tag_name === 'string' && !v) { // étiquette qui n'est pas une version (préversion, nom libre) : on garde ce qui était annoncé
      console.warn(`mise à jour : étiquette ${JSON.stringify(j.tag_name.slice(0, 40))} ignorée (seules les étiquettes vX.Y.Z sont annoncées)`);
      setMeta('update_checked', now);
      return;
    }
    if (!v || typeof j.html_url !== 'string' || j.html_url.length > 300 || !RELEASE_URL.test(j.html_url)) throw new Error('réponse inattendue');
    // GitHub désigne « latest » : l'annonce suit cette release, qui est la dernière créée (publier dans l'ordre croissant).
    setMeta('update_latest', v.join('.'));
    setMeta('update_url', j.html_url);
    setMeta('update_checked', now);
  } catch (e) {
    console.warn(`mise à jour : contrôle échoué (${String(e?.message ?? e).slice(0, 80)}), nouvel essai dans une heure`);
    setMeta('update_checked', now - DAY + RETRY);
  }
}

// { current, latest, url } quand une version plus récente que la nôtre est publiée, sinon null.
export function updateInfo() {
  if (!enabled()) return null;
  const latest = getMeta('update_latest');
  const url = getMeta('update_url');
  return latest && url && isNewer(latest, VERSION) ? { current: VERSION, latest, url } : null;
}
