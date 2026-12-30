// Chiffrement d'un secret gardé en base (AES-GCM). La clé vient de APP_PASSWORD, qui n'est pas dans la base, par PBKDF2-SHA256 avec un
// sel aléatoire propre à chaque secret (le nombre d'itérations est écrit dans le blob). Une copie de la base seule ne livre donc pas le
// secret, MAIS un APP_PASSWORD faible peut être retrouvé par force brute hors ligne : plus il est long, plus la protection est réelle.
// Sans mot de passe d'appli (usage local), la clé vient d'un secret aléatoire gardé dans la base : protection plus faible, réservée au
// poste de l'utilisateur. Changer APP_PASSWORD oblige à ressaisir le secret.
// Format : « v2.<itérations>.<sel>.<iv>.<chiffré> ». L'ancien format « <iv>.<chiffré> » (HKDF, sans sel propre) reste lisible.
import { rt } from '../core/runtime.mjs';
import { getMeta, setMeta } from './db.mjs';
import { b64u, unb64u } from './webpush.mjs';

const enc = new TextEncoder();
const subtle = globalThis.crypto.subtle;

// Empreinte SHA-256 de plusieurs valeurs. Elle se casse vite sur un mot de passe : à garder chiffrée.
export const fingerprint = async (...parts) => [...new Uint8Array(await subtle.digest('SHA-256', enc.encode(parts.join('\0'))))].map((b) => b.toString(16).padStart(2, '0')).join('');

// 100 000 : plafond de WebCrypto sur Cloudflare Workers, valable aussi pour Node.
const DEFAULT_ITERATIONS = 100000;

function material() {
  let m = rt.env.APP_PASSWORD;
  if (!m) {
    m = getMeta('secret_key');
    if (!m) { m = b64u(globalThis.crypto.getRandomValues(new Uint8Array(32))); setMeta('secret_key', m); }
  }
  return m;
}

// Clés dérivées gardées en mémoire (une dérivation à 600 000 itérations coûte quelques centaines de millisecondes).
const cache = new Map();
async function pbkdf2Key(iterations, salt) {
  const id = `${material()}|${iterations}|${b64u(salt)}`;
  if (!cache.has(id)) {
    const base = await subtle.importKey('raw', enc.encode(material()), 'PBKDF2', false, ['deriveKey']);
    cache.set(id, await subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']));
    if (cache.size > 16) cache.delete(cache.keys().next().value);
  }
  return cache.get(id);
}
async function legacyKey() {
  const base = await subtle.importKey('raw', enc.encode(material()), 'HKDF', false, ['deriveKey']);
  return subtle.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt: enc.encode('ecampus-open/secret/v1'), info: enc.encode('aes-gcm') }, base, { name: 'AES-GCM', length: 256 }, false, ['decrypt']);
}

export async function encryptSecret(plain) {
  const iterations = Number(rt.env.SECRET_KDF_ITERATIONS) || DEFAULT_ITERATIONS;
  const salt = globalThis.crypto.getRandomValues(new Uint8Array(16));
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await subtle.encrypt({ name: 'AES-GCM', iv }, await pbkdf2Key(iterations, salt), enc.encode(plain)));
  return `v2.${iterations}.${b64u(salt)}.${b64u(iv)}.${b64u(ct)}`;
}

export async function decryptSecret(blob) {
  const parts = String(blob ?? '').split('.');
  try {
    let key, iv, ct;
    if (parts[0] === 'v2' && parts.length === 5) {
      const iterations = Number(parts[1]);
      if (!Number.isInteger(iterations) || iterations < 1 || iterations > 5000000) throw new Error('itérations invalides');
      key = await pbkdf2Key(iterations, unb64u(parts[2])); iv = unb64u(parts[3]); ct = unb64u(parts[4]);
    } else if (parts.length === 2) {
      key = await legacyKey(); iv = unb64u(parts[0]); ct = unb64u(parts[1]);
    } else throw new Error('format inconnu');
    return new TextDecoder().decode(await subtle.decrypt({ name: 'AES-GCM', iv }, key, ct));
  } catch { throw new Error('secret illisible (le mot de passe de l’appli a changé ?)'); }
}
