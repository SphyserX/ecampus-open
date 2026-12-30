// Mise à jour en un clic (Cloudflare Workers seulement) : l'appli télécharge le paquet de la release GitHub
// (ecampus-worker.json, construit par `npm run release`) et se redéploie par l'API Cloudflare avec un token de l'utilisateur
// limité à « Workers Scripts : Edit ». Variables, secrets, base (Durable Object) et crons sont gardés.
// Ordre : fichiers du front (session d'envoi, lots), puis le script, qui crée la nouvelle version et la déploie.
import { rt } from '../core/runtime.mjs';
import { getMeta, setMeta } from './db.mjs';
import { encryptSecret, decryptSecret } from './secret.mjs';
import { VERSION } from './version.mjs';
import { pendingUpdate } from './update.mjs';

const MAX_BUNDLE = 25 * 1024 * 1024;
const TIMEOUT_MS = 20000;
const KEEP = ['plain_text', 'json', 'secret_text', 'secret_key'];
const enc = new TextEncoder();
const apiBase = () => (rt.env.CF_API_URL || 'https://api.cloudflare.com/client/v4').replace(/\/$/, '');
const fail = (msg) => { throw new Error(msg); };

// ---- Paquet ----
const B64 = /^[A-Za-z0-9+/]*={0,2}$/;
const MODULE = /^[A-Za-z0-9_-][A-Za-z0-9_.-]{0,99}\.m?js$/;
const SEGMENT = /^[A-Za-z0-9._~@%+-]+$/;
// « /a/b.js » : segments non vides, sans « . » ni « .. ».
const validPath = (p) => typeof p === 'string' && p.length <= 300 && p.startsWith('/') && p.slice(1).split('/').every((s) => SEGMENT.test(s) && s !== '.' && s !== '..');
const b64Size = (s) => (s.length / 4) * 3 - (s.endsWith('==') ? 2 : s.endsWith('=') ? 1 : 0);

export function validateBundle(b, version) {
  if (!b || typeof b !== 'object' || Array.isArray(b)) fail('Paquet de mise à jour illisible.');
  if (b.format !== 1) fail('Paquet de mise à jour d\'un format inconnu.');
  if (b.version !== version) fail(`Le paquet annonce la version ${String(b.version).slice(0, 20)}, et non la ${version}.`);
  if (!Array.isArray(b.modules) || !b.modules.length || b.modules.length > 20) fail('Paquet sans module valide.');
  for (const m of b.modules) {
    if (!m || !MODULE.test(m.name ?? '') || typeof m.text !== 'string' || !['application/javascript+module', 'text/javascript+module'].includes(m.type)) fail('Paquet : module invalide.');
  }
  if (!b.modules.some((m) => m.name === b.main_module)) fail('Paquet : module principal absent.');
  if (typeof b.compatibility_date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(b.compatibility_date)) fail('Paquet : date de compatibilité invalide.');
  if (!Array.isArray(b.compatibility_flags) || b.compatibility_flags.some((f) => typeof f !== 'string')) fail('Paquet : options de compatibilité invalides.');
  if (!Array.isArray(b.durable_objects) || !b.durable_objects.some((d) => d?.name === 'ECAMPUS' && d?.class_name === 'EcampusDO')) fail('Paquet : Durable Object ECAMPUS manquant.');
  if (!Array.isArray(b.migrations) || !b.migrations.length || b.migrations.some((m) => typeof m?.tag !== 'string' || !m.tag)) fail('Paquet : migrations invalides.');
  if (!b.assets_config || typeof b.assets_config !== 'object') fail('Paquet : configuration des fichiers absente.');
  if (!Array.isArray(b.assets) || !b.assets.length || b.assets.length > 2000) fail('Paquet : fichiers du front absents.');
  for (const a of b.assets) {
    if (!a || !validPath(a.path)) fail(`Paquet : chemin de fichier invalide (${String(a?.path).slice(0, 60)}).`);
    if (typeof a.b64 !== 'string' || a.b64.length % 4 || !B64.test(a.b64)) fail(`Paquet : contenu invalide pour ${a.path}.`);
    if (a.type !== undefined && (typeof a.type !== 'string' || a.type.length > 100)) fail(`Paquet : type invalide pour ${a.path}.`);
  }
}

// Empreinte d'un fichier pour l'API des assets : SHA-256 du contenu en base64 suivi de l'extension, 32 caractères hexadécimaux.
export async function assetHash(path, b64) {
  const ext = path.match(/\.([^./]+)$/)?.[1] ?? '';
  const d = new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode(b64 + ext)));
  return [...d].map((x) => x.toString(16).padStart(2, '0')).join('').slice(0, 32);
}

// ---- Cible ----
export function scriptFromHost(host) {
  const m = String(host ?? '').toLowerCase().match(/^([a-z0-9][a-z0-9_-]{0,62})\.[a-z0-9-]+\.workers\.dev$/);
  return m ? m[1] : null;
}

export function downloadUrl(releaseUrl, version, env = rt.env) {
  if (env.UPDATE_DOWNLOAD_URL) return env.UPDATE_DOWNLOAD_URL.replaceAll('{version}', version);
  const m = String(releaseUrl ?? '').match(/^https:\/\/github\.com\/([A-Za-z0-9._-]+)\/([A-Za-z0-9._-]+)\/releases\/tag\/[^/?#]+$/);
  return m ? `https://github.com/${m[1]}/${m[2]}/releases/download/v${version}/ecampus-worker.json` : null;
}

async function cf(token, path, init = {}) {
  const res = await fetch(`${apiBase()}${path}`, { ...init, headers: { authorization: `Bearer ${token}`, ...(init.headers ?? {}) }, signal: AbortSignal.timeout(TIMEOUT_MS) });
  let j = null;
  try { j = await res.json(); } catch { /* réponse non JSON */ }
  if (!res.ok || !j?.success) {
    const e = j?.errors?.[0];
    const err = new Error(e ? `Cloudflare : ${String(e.message).slice(0, 300)} (code ${e.code})` : `Cloudflare répond ${res.status}`);
    err.status = res.status;
    throw err;
  }
  return { result: j.result, status: res.status };
}

const ACCOUNT = /^[A-Za-z0-9]{1,64}$/;
const SCRIPT = /^[a-z0-9][a-z0-9_-]{0,62}$/;
const TOKEN = /^[\x21-\x7e]{1,250}$/;
const available = () => rt.platform === 'worker';

export { TOKEN_URL } from './tokenlink.mjs';

// Secret CF_UPDATE posé par `npm run setup` : { token, account?, script }. Ignoré s'il est illisible ou incomplet.
function installCredentials() {
  try {
    const j = JSON.parse(rt.env.CF_UPDATE ?? '');
    if (j && typeof j.token === 'string' && TOKEN.test(j.token) && typeof j.script === 'string' && SCRIPT.test(j.script)
      && (j.account === undefined || (typeof j.account === 'string' && ACCOUNT.test(j.account)))) return { token: j.token, account: j.account ?? null, script: j.script };
  } catch { /* absent ou illisible */ }
  return null;
}

// Le token saisi dans l'appli prend le pas sur celui de l'installation.
function source() {
  if (!available()) return null;
  if (getMeta('selfupdate_token')) return 'app';
  return installCredentials() ? 'install' : null;
}

export function updateStatus() {
  const s = source();
  const script = s === 'app' ? getMeta('selfupdate_script') : s === 'install' ? installCredentials().script : null;
  return { available: available(), configured: !!s, script, source: s };
}

async function findScript(token, account, script) {
  const { result } = await cf(token, `/accounts/${account}/workers/scripts`);
  const s = (Array.isArray(result) ? result : []).find((x) => x?.id === script);
  if (!s) fail(`Worker « ${script} » introuvable sur ce compte Cloudflare.`);
  return s;
}

export async function setUpdateToken({ token, host, account, script }) {
  if (!available()) fail('La mise à jour en un clic n\'existe que sur Cloudflare.');
  if (typeof token !== 'string' || !TOKEN.test(token.trim())) fail('Colle le token Cloudflare (une seule ligne, sans espace).');
  token = token.trim();
  if (account !== undefined && account !== '' && !ACCOUNT.test(String(account))) fail('Identifiant de compte Cloudflare invalide.');
  if (script !== undefined && script !== '' && !SCRIPT.test(String(script))) fail('Nom de Worker invalide.');
  const name = script || scriptFromHost(host);
  if (!name) fail('Indique le nom du Worker : l\'adresse de l\'appli n\'est pas en workers.dev.');
  let acc = account;
  if (!acc) {
    let list;
    try { list = (await cf(token, '/accounts')).result; } catch (e) {
      if (e.status === 401 || e.status === 403) fail('Cloudflare refuse ce token, ou il ne permet pas de lister les comptes : vérifie-le, ou indique l\'identifiant du compte.');
      throw e;
    }
    if (!Array.isArray(list) || !list.length) fail('Ce token ne donne accès à aucun compte Cloudflare.');
    if (list.length > 1) fail('Ce token donne accès à plusieurs comptes : indique l\'identifiant du compte.');
    acc = list[0].id;
  }
  try { await findScript(token, acc, name); } catch (e) {
    if (e.status === 401 || e.status === 403) fail('Cloudflare refuse ce token pour les Workers : il faut la permission « Workers Scripts : Edit ».');
    throw e;
  }
  setMeta('selfupdate_token', await encryptSecret(token));
  setMeta('selfupdate_account', acc);
  setMeta('selfupdate_script', name);
  return updateStatus();
}

export function clearUpdateToken() {
  if (source() === 'install') fail('Activée par l\'assistant d\'installation : pour la retirer, lance npx wrangler secret delete CF_UPDATE dans le dossier du projet.');
  for (const k of ['selfupdate_token', 'selfupdate_account', 'selfupdate_script']) rt.sql.prepare('DELETE FROM meta WHERE key = ?').run(k);
  return updateStatus();
}

// ---- Déploiement ----
function migrationsFor(bundle, current) {
  const tags = bundle.migrations.map((m) => m.tag);
  const last = tags[tags.length - 1];
  if (current === last) return undefined;
  const i = tags.indexOf(current);
  if (i < 0) fail(`Étiquette de migration du Worker inconnue de cette version (${String(current).slice(0, 20)}) : mets à jour à la main.`);
  return { old_tag: current, new_tag: last, steps: bundle.migrations.slice(i + 1).map(({ tag, ...step }) => step) };
}

async function uploadAssets(token, account, script, bundle) {
  const manifest = {};
  const byHash = new Map();
  for (const a of bundle.assets) {
    const hash = await assetHash(a.path, a.b64);
    manifest[a.path] = { hash, size: b64Size(a.b64) };
    byHash.set(hash, a);
  }
  const { result: session } = await cf(token, `/accounts/${account}/workers/scripts/${script}/assets-upload-session`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ manifest }),
  });
  const buckets = Array.isArray(session?.buckets) ? session.buckets : [];
  let jwt = session?.jwt;
  if (!buckets.length) return jwt; // tout est déjà chez Cloudflare : le jeton de session vaut jeton final
  for (const bucket of buckets) {
    const form = new FormData();
    for (const hash of bucket) {
      const a = byHash.get(hash);
      if (!a) fail('Cloudflare demande un fichier inconnu du paquet.');
      form.append(hash, new File([a.b64], hash, { type: a.type || 'application/null' }));
    }
    const res = await fetch(`${apiBase()}/accounts/${account}/workers/assets/upload?base64=true`, { method: 'POST', headers: { authorization: `Bearer ${session.jwt}` }, body: form, signal: AbortSignal.timeout(TIMEOUT_MS) });
    let j = null;
    try { j = await res.json(); } catch { /* vide */ }
    if (!res.ok || j?.success === false) fail(`Cloudflare refuse l'envoi des fichiers (${j?.errors?.[0]?.message ?? res.status}).`);
    if (res.status === 201) jwt = j?.result?.jwt;
  }
  if (!jwt) fail('Cloudflare n\'a pas confirmé l\'envoi des fichiers.');
  return jwt;
}

let running = false;
export async function applyUpdate() {
  if (!available()) fail('La mise à jour en un clic n\'existe que sur Cloudflare.');
  if (running) fail('Une mise à jour est déjà en cours.');
  running = true;
  const pending = pendingUpdate();
  const latest = pending?.latest ?? null;
  try {
    const src = source();
    if (!src) fail('Aucun token Cloudflare : Réglages, « Mise à jour en un clic ».');
    if (!pending) fail('Cette installation est déjà à jour.');
    const url = downloadUrl(pending.url, latest);
    if (!url) fail('Adresse de la release inconnue.');
    const res = await fetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (!res.ok) fail(`Échec du téléchargement de la release (HTTP ${res.status}).`);
    if (Number(res.headers.get('content-length')) > MAX_BUNDLE) fail('Paquet de mise à jour trop gros.');
    const text = await res.text();
    if (text.length > MAX_BUNDLE) fail('Paquet de mise à jour trop gros.');
    let bundle;
    try { bundle = JSON.parse(text); } catch { fail('Paquet de mise à jour illisible.'); }
    validateBundle(bundle, latest);
    let token, account, script;
    if (src === 'app') {
      token = await decryptSecret(getMeta('selfupdate_token'));
      account = getMeta('selfupdate_account');
      script = getMeta('selfupdate_script');
    } else {
      ({ token, account, script } = installCredentials());
      if (!account) {
        const { result } = await cf(token, '/accounts');
        if (!Array.isArray(result) || result.length !== 1) fail('Le token de l\'installation donne accès à plusieurs comptes (ou aucun) : active la mise à jour dans les Réglages en précisant le compte.');
        account = result[0].id;
      }
    }
    const current = await findScript(token, account, script);
    const migrations = migrationsFor(bundle, current.migration_tag);
    const jwt = await uploadAssets(token, account, script, bundle);
    const metadata = {
      main_module: bundle.main_module,
      compatibility_date: bundle.compatibility_date,
      compatibility_flags: bundle.compatibility_flags,
      bindings: bundle.durable_objects.map((d) => ({ type: 'durable_object_namespace', name: d.name, class_name: d.class_name })),
      keep_bindings: KEEP,
      assets: { jwt, config: bundle.assets_config },
      ...(migrations ? { migrations } : {}),
    };
    const form = new FormData();
    form.append('metadata', new Blob([JSON.stringify(metadata)], { type: 'application/json' }));
    for (const m of bundle.modules) form.append(m.name, new File([m.text], m.name, { type: m.type }));
    await cf(token, `/accounts/${account}/workers/scripts/${script}`, { method: 'PUT', body: form });
    setMeta('selfupdate_last', JSON.stringify({ at: Math.floor(Date.now() / 1000), from: VERSION, to: latest, ok: true }));
    return { ok: true, from: VERSION, to: latest };
  } catch (e) {
    setMeta('selfupdate_last', JSON.stringify({ at: Math.floor(Date.now() / 1000), from: VERSION, to: latest, ok: false, error: String(e.message).slice(0, 300) }));
    throw e;
  } finally {
    running = false;
  }
}
