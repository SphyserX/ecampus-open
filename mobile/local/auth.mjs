// Connexion à eCampus et reconnexion automatique. La page de connexion s'ouvre dans une WebView native (rt.net.login) où
// l'utilisateur tape lui-même son mot de passe ; avec « Garder mes identifiants », le natif les garde chiffrés et peut
// rejouer la connexion seul (rt.net.renew) quand eCampus refuse le token. Dans les deux cas, le retour
// moodlemobile://token=… est vérifié ici (signature liée au passport), puis le token part dans le stockage chiffré natif ;
// il n'est gardé nulle part en JS.
import { rt } from '../../core/runtime.mjs';
import { getMeta, setMeta } from '../../core/db.mjs';
import { call, siteUrl, reason } from '../../core/moodle.mjs';
import { extractToken, checkSignature } from '../../core/token.mjs';

const nowSec = () => Math.floor(Date.now() / 1000);
const randomHex = (n) => [...globalThis.crypto.getRandomValues(new Uint8Array(n))].map((b) => b.toString(16).padStart(2, '0')).join('');
const launchUrl = (site, passport) => `${site}/admin/tool/mobile/launch.php?${new URLSearchParams({ service: 'moodle_mobile_app', passport, urlscheme: 'moodlemobile' })}`;

// Après un échec de reconnexion automatique (page inattendue, réseau), pas de nouvel essai avant 30 minutes.
const RENEW_RETRY_S = 1800;

async function acceptLogin(back, site, passport) {
  let parsed;
  try { parsed = extractToken(back); } catch { throw new Error('eCampus n’a pas renvoyé de token exploitable.'); }
  if (!checkSignature(parsed, site, passport)) throw new Error('Réponse de connexion refusée : sa signature ne correspond pas à cette demande.');
  await rt.net.setToken(parsed.token, site);
  try {
    const info = await call('core_webservice_get_site_info');
    if (!info?.userid) throw new Error('réponse inattendue');
    await setMeta('site_name', info.sitename ?? '');
  } catch (e) {
    await rt.net.clearToken();
    throw new Error(e.errorcode === 'invalidtoken' ? 'eCampus refuse ce token.' : `Vérification de la connexion impossible : ${reason(e.errorcode)}.`);
  }
  await setMeta('sync_error', '');
  await setMeta('renew_failed', '');
}

// `keep` : identifiant et mot de passe gardés chiffrés par le natif (bulletin ScoDoc, reconnexion automatique).
export async function connect({ keep = false } = {}) {
  const site = siteUrl();
  const passport = randomHex(8);
  const back = await rt.net.login(launchUrl(site, passport), { keep });
  if (!back) return { cancelled: true };
  await acceptLogin(back, site, passport);
  return { ok: true };
}

// Reconnexion sans geste de l'utilisateur, avec les identifiants gardés. Rend { ok } ou { ok: false, code }.
export async function renewToken() {
  const failed = Number(await getMeta('renew_failed')) || 0;
  if (failed && nowSec() - failed < RENEW_RETRY_S) return { ok: false, code: 'later' };
  const creds = await rt.net.credentials().catch(() => null);
  if (!creds?.stored) return { ok: false, code: 'nocreds' };
  if (creds.blocked) return { ok: false, code: 'blocked' };
  const site = siteUrl();
  const passport = randomHex(8);
  try {
    const back = await rt.net.renew(launchUrl(site, passport));
    await acceptLogin(back, site, passport);
    return { ok: true };
  } catch (e) {
    await setMeta('renew_failed', nowSec());
    return { ok: false, code: e.code || 'failed' };
  }
}
