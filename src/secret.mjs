// Chiffrement d'un secret gardé en base (AES-GCM). La clé vient de APP_PASSWORD, qui n'est pas dans la base : une copie de la base
// seule ne livre pas le secret. Sans mot de passe d'appli (usage local), la clé vient d'un secret aléatoire gardé dans la base :
// protection plus faible, réservée au poste de l'utilisateur. Changer APP_PASSWORD oblige à ressaisir le secret.
import { rt } from './runtime.mjs';
import { getMeta, setMeta } from './db.mjs';
import { b64u, unb64u } from './webpush.mjs';

const enc = new TextEncoder();
const subtle = globalThis.crypto.subtle;

async function key() {
  let material = rt.env.APP_PASSWORD;
  if (!material) {
    material = getMeta('secret_key');
    if (!material) { material = b64u(globalThis.crypto.getRandomValues(new Uint8Array(32))); setMeta('secret_key', material); }
  }
  const base = await subtle.importKey('raw', enc.encode(material), 'HKDF', false, ['deriveKey']);
  return subtle.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt: enc.encode('ecampus-open/secret/v1'), info: enc.encode('aes-gcm') }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}

export async function encryptSecret(plain) {
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await subtle.encrypt({ name: 'AES-GCM', iv }, await key(), enc.encode(plain)));
  return `${b64u(iv)}.${b64u(ct)}`;
}
export async function decryptSecret(blob) {
  const [iv, ct] = String(blob ?? '').split('.');
  if (!iv || !ct) throw new Error('secret illisible');
  try { return new TextDecoder().decode(await subtle.decrypt({ name: 'AES-GCM', iv: unb64u(iv) }, await key(), unb64u(ct))); }
  catch { throw new Error('secret illisible (le mot de passe de l’appli a changé ?)'); }
}
