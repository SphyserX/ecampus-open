import { md5 } from './md5.mjs';

// Le token eCampus arrive sous trois formes : le token seul (32 caractères hexadécimaux), l'adresse
// moodlemobile://token=<base64> du flux SSO, ou le contenu base64 seul (signature:::token[:::clé privée]).
export function extractToken(input) {
  let s = String(input ?? '').trim().replace(/^["']|["']$/g, '');
  const m = s.match(/token=([^&\s]+)/);
  if (m) s = decodeURIComponent(m[1]);
  if (/^[0-9a-f]{32}$/i.test(s)) return { token: s, signature: null };
  let dec = '';
  try { dec = atob(s.replace(/-/g, '+').replace(/_/g, '/')); } catch { /* pas du base64 */ }
  if (!dec.includes(':::')) throw new Error('Format non reconnu : colle le token (32 caractères) ou l’adresse qui commence par moodlemobile://token=');
  const [signature, token] = dec.split(':::');
  if (!/^[0-9a-f]{32}$/i.test(token)) throw new Error('Le token décodé n’a pas le format attendu.');
  return { token, signature };
}

// Le retour de connexion de Moodle signe le token avec md5(adresse du site + passport), passport étant la valeur aléatoire
// envoyée à launch.php. Une signature absente ou différente veut dire que ce retour ne répond pas à notre demande : refusé.
// `site` est l'adresse configurée, sans « / » final (wwwroot de Moodle).
export function checkSignature({ signature }, site, passport) {
  if (!signature || !passport) return false;
  return signature.toLowerCase() === md5(String(site).replace(/\/$/, '') + passport);
}
