// Renouvellement automatique du token : quand eCampus le refuse et que l'utilisateur a choisi de garder ses identifiants
// (chiffrés), l'appli rejoue la connexion et enregistre le nouveau token. Désactivé par défaut.
import { rt } from '../core/runtime.mjs';
import { getMeta, setMeta } from './db.mjs';
import { call } from '../core/moodle.mjs';
import { tokenFromCredentials, SsoError, SsoRefusedError, SsoHostError } from './sso.mjs';
import { storedCredentials } from './scodoc.mjs';

const RETRY_AFTER = 600; // après un échec passager, pas de nouvel essai avant dix minutes (un refus d'identifiants désactive tout, lui)
const nowSec = () => Math.floor(Date.now() / 1000);

export const renewEnabled = () => getMeta('renew_token') === '1';
export const renewState = () => ({
  on: renewEnabled(),
  last: Number(getMeta('renew_last')) || null,
  error: getMeta('renew_error') || null,
});

// Connexion, vérification auprès d'eCampus, enregistrement du token. Rend { ok } ou { ok: false, reason }.
export async function renewToken() {
  if (!renewEnabled()) return { ok: false, reason: 'renouvellement automatique désactivé' };
  const failedAt = Number(getMeta('renew_last_try')) || 0;
  if (getMeta('renew_error') && nowSec() - failedAt < RETRY_AFTER) return { ok: false, reason: getMeta('renew_error') };
  setMeta('renew_last_try', nowSec());
  try {
    const creds = await storedCredentials();
    if (!creds) throw new SsoError('Identifiants non gardés.');
    const token = await tokenFromCredentials({ username: creds.user, password: creds.password, expectedHost: getMeta('sso_host'), stored: true, accept: (t) => call('core_webservice_get_site_info', {}, { token: t }) });
    setMeta('ecampus_token', token);
    setMeta('renew_last', nowSec());
    setMeta('renew_error', '');
    setMeta('token_alert', '0');
    return { ok: true };
  } catch (e) {
    let reason = e.message;
    // Mot de passe refusé : inutile de réessayer, et surtout de risquer un verrouillage du compte.
    if (e instanceof SsoRefusedError) { setMeta('renew_token', ''); reason = 'Identifiant ou mot de passe refusé : renouvellement automatique désactivé.'; }
    // Page de connexion déplacée : désactivé aussi, pour ne pas y revenir avec le mot de passe toutes les dix minutes.
    if (e instanceof SsoHostError) { setMeta('renew_token', ''); reason = `${e.message} Renouvellement automatique désactivé.`; }
    setMeta('renew_error', reason);
    return { ok: false, reason };
  }
}
