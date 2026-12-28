// Accès à l'appli : mot de passe unique (APP_PASSWORD) et cookie de session signé (HMAC-SHA256, clé aléatoire gardée en base).
import { rt } from '../core/runtime.mjs';
import { getMeta, setMeta } from './db.mjs';
import { b64u } from './webpush.mjs';

const enc = new TextEncoder();
const subtle = globalThis.crypto.subtle;
export const COOKIE = 'ecampus_session';
// Appareil reconnu : posé à chaque connexion réussie, gardé à la déconnexion. Ses essais ont leur propre verrou, qu'un inconnu
// ne peut pas déclencher.
export const DEVICE = 'ecampus_device';
const SESSION_DAYS = 30;
const DEVICE_DAYS = 365;
export const MAX_FAILS = 5;
// Plafond commun à tous les appareils inconnus, quelle que soit leur adresse (attaque répartie sur beaucoup d'adresses).
export const MAX_FAILS_UNKNOWN = 50;
const LOCK_SECONDS = 10 * 60;

// Sur un Worker (public), le mot de passe est obligatoire. Ailleurs il est facultatif.
export const passwordSet = () => !!rt.env.APP_PASSWORD;
export const authRequired = () => passwordSet() || rt.requireAuth;

function sessionKey() {
  let k = getMeta('session_key');
  if (!k) { k = b64u(globalThis.crypto.getRandomValues(new Uint8Array(32))); setMeta('session_key', k); }
  return k;
}
// La clé de signature mêle le secret gardé en base et APP_PASSWORD : changer le mot de passe invalide toutes les sessions ouvertes.
const hmac = async (msg) => {
  const key = await subtle.importKey('raw', enc.encode(`${sessionKey()}|${rt.env.APP_PASSWORD ?? ''}`), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return b64u(await subtle.sign('HMAC', key, enc.encode(msg)));
};
const same = (a, b) => {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
};

export async function issueSession(now = Math.floor(Date.now() / 1000)) {
  const exp = now + SESSION_DAYS * 86400;
  return { value: `${exp}.${await hmac(`v1.${exp}`)}`, maxAge: SESSION_DAYS * 86400 };
}
async function checkSigned(prefix, value, now) {
  if (!value) return false;
  const [exp, sig] = String(value).split('.');
  if (!/^\d+$/.test(exp ?? '') || !sig || Number(exp) < now) return false;
  return same(sig, await hmac(`${prefix}.${exp}`));
}
export const checkSession = (value, now = Math.floor(Date.now() / 1000)) => checkSigned('v1', value, now);

export async function issueDevice(now = Math.floor(Date.now() / 1000)) {
  const exp = now + DEVICE_DAYS * 86400;
  return { value: `${exp}.${await hmac(`d1.${exp}`)}`, maxAge: DEVICE_DAYS * 86400 };
}
export const checkDevice = (value, now = Math.floor(Date.now() / 1000)) => checkSigned('d1', value, now);

// Comparaison à temps constant des deux mots de passe, passés par la même signature HMAC.
export async function checkPassword(input) {
  if (!passwordSet()) return false;
  return same(await hmac(`pw.${String(input ?? '')}`), await hmac(`pw.${rt.env.APP_PASSWORD}`));
}

// Cinq échecs de suite (max) verrouillent les essais dix minutes.
const readFails = (key) => { try { return JSON.parse(getMeta(key) || 'null'); } catch { return null; } };
export function lockedFor(now = Math.floor(Date.now() / 1000), key = 'login_fail', max = MAX_FAILS) {
  const f = readFails(key);
  if (!f || f.n < max) return 0;
  return Math.max(0, f.at + LOCK_SECONDS - now);
}
export function recordFailure(now = Math.floor(Date.now() / 1000), key = 'login_fail') {
  let f = readFails(key);
  if (!f || now - f.at > LOCK_SECONDS) f = { n: 0, at: now };
  setMeta(key, JSON.stringify({ n: f.n + 1, at: now, prev: f.at }));
}
// Rend un essai compté d'avance (mot de passe juste, panne), sans effacer les échecs des autres ni repousser leur date.
export function releaseFailure(key) {
  const f = readFails(key);
  if (f?.n > 0) setMeta(key, JSON.stringify({ n: f.n - 1, at: f.prev ?? f.at }));
}
export const clearFailures = (key = 'login_fail') => setMeta(key, '');
