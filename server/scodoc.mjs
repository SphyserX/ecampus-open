// Bulletin de notes : passerelle ScoDoc (Scodoc_Notes) d'un IUT, connexion par un CAS.
// Les identifiants viennent de la configuration (UVSQ_USER, UVSQ_PASSWORD_B64) et ne sont jamais journalisés.
import { rt } from './runtime.mjs';
import { getMeta, setMeta } from './db.mjs';
import { courseLabel } from './names.mjs';
import { createSession } from './http-session.mjs';
import { formsOf, checkLoginHost } from './sso.mjs';
import { encryptSecret, decryptSecret } from './secret.mjs';

const BASE = () => String(rt.env.SCODOC_URL || 'https://bulletins.iut-velizy.uvsq.fr').replace(/\/$/, '');

let session = null;

// Identifiants de l'établissement. Gardés chiffrés en base quand l'utilisateur le demande (notes, renouvellement automatique du
// token) ; à défaut, UVSQ_USER / UVSQ_PASSWORD_B64 de la configuration pour les notes.
export const hasStoredCredentials = () => !!(getMeta('scodoc_user') && getMeta('scodoc_pass'));
const hasEnvCredentials = () => !!(rt.env.UVSQ_USER && rt.env.UVSQ_PASSWORD_B64);
// Les notes sont actives si des identifiants sont gardés et que l'utilisateur ne les a pas désactivées (notes_on vide).
export const notesEnabled = () => (hasStoredCredentials() && getMeta('notes_on') !== '') || hasEnvCredentials();
export const hasCredentials = notesEnabled;
// D'où viennent les identifiants des notes : « app » (saisis dans l'appli), « env » (configuration du serveur) ou null.
export const notesSource = () => (hasStoredCredentials() && getMeta('notes_on') !== '' ? 'app' : hasEnvCredentials() ? 'env' : null);
export async function storedCredentials() {
  if (!hasStoredCredentials()) return null;
  return { user: getMeta('scodoc_user'), password: await decryptSecret(getMeta('scodoc_pass')) };
}
export async function credentials() {
  if (hasStoredCredentials() && getMeta('notes_on') !== '') return storedCredentials();
  if (!hasEnvCredentials()) return null;
  return { user: rt.env.UVSQ_USER, password: new TextDecoder().decode(Uint8Array.from(atob(rt.env.UVSQ_PASSWORD_B64), (c) => c.charCodeAt(0))) };
}
export async function saveCredentials(user, password) {
  setMeta('scodoc_user', user);
  setMeta('scodoc_pass', await encryptSecret(password));
  setMeta('scodoc_blocked', ''); // identifiants saisis (et vérifiés par l'appelant) : on réessaie, même s'ils sont identiques aux précédents
  session = null;
}
// Efface l'identifiant, le mot de passe et les hôtes de connexion retenus.
export function clearCredentials() {
  setMeta('scodoc_user', ''); setMeta('scodoc_pass', ''); setMeta('scodoc_blocked', '');
  for (const k of ['sso_host', 'sso_base', 'scodoc_host', 'scodoc_base']) setMeta(k, '');
  session = null;
}
// Désactive les notes : efface le bulletin enregistré (les identifiants restent s'ils servent encore au renouvellement du token).
export function disableNotes() {
  setMeta('notes_on', ''); setMeta('scodoc_error', ''); setMeta('scodoc_synced', ''); setMeta('scodoc_blocked', '');
  rt.sql.exec('DELETE FROM scodoc');
  session = null;
}

export class AuthError extends Error {}
// Identifiants refusés par le CAS : inutile (et dangereux pour le compte) de réessayer avec les mêmes.
export class CredentialsRefused extends AuthError {}
// La page de connexion a changé d'hôte ou n'est pas en HTTPS : le mot de passe n'est pas envoyé.
export class HostChanged extends AuthError {}

// Hôte où le mot de passe a été envoyé à la dernière connexion réussie, oublié si SCODOC_URL a changé depuis.
const knownHost = () => {
  const base = getMeta('scodoc_base');
  return base && base !== BASE() ? null : getMeta('scodoc_host');
};

async function login(creds, expected) {
  const s = createSession({ label: 'ScoDoc' });
  // doAuth.php renvoie vers le formulaire du CAS ; on le remplit, le CAS renvoie le ticket à doAuth.php.
  const form = await s.follow(`${BASE()}/services/doAuth.php`);
  const execution = form.text.match(/name="execution"\s+value="([^"]+)"/)?.[1];
  // Balise <form id="fm1">, cherchée balise par balise pour que la lecture reste linéaire.
  let action;
  for (const open = /<form/g; !action && open.exec(form.text);) {
    const end = form.text.indexOf('>', open.lastIndex);
    if (end < 0) break;
    const tag = form.text.slice(open.lastIndex, end);
    if (tag.includes('id="fm1"')) action = tag.match(/\saction="([^"]+)"/)?.[1];
    open.lastIndex = end + 1;
  }
  if (!execution || !action) throw new Error('ScoDoc : formulaire du CAS introuvable');
  // action="login" sans paramètre : on garde le « service » de la page du formulaire.
  const target = new URL(action.replace(/&amp;/g, '&'), form.url);
  if (!target.search) target.search = new URL(form.url).search;
  try { checkLoginHost(target, BASE(), expected); } catch (e) { throw new HostChanged(e.message); }
  const loginUrl = target.href;
  const body = new URLSearchParams({ username: creds.user, password: creds.password, execution, _eventId: 'submit', geolocation: '' }).toString();
  const res = await s.request(loginUrl, { method: 'POST', body });
  if (!res.location || !/ticket=/.test(res.location)) {
    // Refus seulement si le CAS renvoie son formulaire de connexion : une page de maintenance ou d'erreur n'en est pas un.
    if (formsOf(res.text).some((f) => 'execution' in f.fields && 'password' in f.fields)) throw new CredentialsRefused('identifiants UVSQ refusés');
    throw new AuthError(`ScoDoc : connexion CAS refusée (HTTP ${res.status})`);
  }
  await s.follow(res.location);
  s.loginHost = target.host;
  return s;
}

// Appel à data.php ; une session expirée (réponse « redirect ») déclenche une seule reconnexion.
// `creds` sans `stored: true` : identifiants qui viennent d'être saisis, l'hôte de connexion est appris au lieu d'être comparé.
export async function query(q, params = {}, creds = null) {
  const typed = !!creds && !creds.stored;
  if (creds) session = null; // identifiants fournis (vérification) : on repart d'une session neuve
  creds ??= await credentials();
  if (!creds) throw new AuthError('identifiants absents de la configuration');
  let host = typed ? null : knownHost();
  for (let attempt = 0; attempt < 2; attempt++) {
    // Gardée à part : les réglages peuvent oublier ou remplacer la session pendant l'attente d'une réponse.
    const s = session ?? await login(creds, host);
    session = s;
    host = s.loginHost ?? host; // une reconnexion dans le même appel reste sur l'hôte de la première
    const url = `${BASE()}/services/data.php?${new URLSearchParams({ q, ...params })}`;
    const res = await s.request(url);
    let json;
    try { json = JSON.parse(res.text); } catch { throw new Error(`ScoDoc : réponse illisible (HTTP ${res.status})`); }
    if (json.redirect) { if (session === s) session = null; continue; }
    if (json.erreur) throw new Error(`ScoDoc : ${json.erreur}`);
    // Session acceptée par le site : l'hôte de connexion est retenu.
    if (s.loginHost) { setMeta('scodoc_host', s.loginHost); setMeta('scodoc_base', BASE()); s.loginHost = null; }
    return json;
  }
  throw new AuthError('ScoDoc : session refusée après reconnexion');
}

// Seules les notes sont gardées : l'état civil du relevé (INE, NIP, naissance, e-mails) n'est jamais stocké.
export function keepGrades(r) {
  if (!r || typeof r !== 'object') return null;
  const { publie, ues, ressources, saes, options } = r;
  const sem = r.semestre ?? {};
  return { publie, ues, ressources, saes, options, semestre: { numero: sem.numero, annee_universitaire: sem.annee_universitaire, date_debut: sem.date_debut, notes: sem.notes, rang: sem.rang, ECTS: sem.ECTS } };
}

// Identifiants bloqués après un échec : une empreinte, gardée chiffrée (seule, elle se casse vite), avec l'adresse du site pour
// reconnaître « les mêmes ». Jusqu'à la 1.4.1 elle était en clair et sans l'adresse : reconnue une dernière fois, puis remplacée.
const sha256 = async (text) => [...new Uint8Array(await globalThis.crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)))].map((b) => b.toString(16).padStart(2, '0')).join('');
const blockKey = ({ user, password }) => sha256(`${BASE()}\0${user}\0${password}`);
const isOldBlock = async (value, { user, password }) => value === await sha256(`${user}\0${password}`);

export async function syncScodoc(now = Math.floor(Date.now() / 1000)) {
  if (!notesEnabled()) return { skipped: true };
  // Un refus ou un changement d'hôte bloque les nouvelles tentatives tant que les identifiants ne sont pas ressaisis ou changés.
  let creds;
  try {
    try { creds = await credentials(); } catch {
      setMeta('scodoc_error', 'Identifiants illisibles (le mot de passe de l’appli a changé ?) : ressaisis-les dans Réglages, Notes.');
      throw new Error('identifiants illisibles');
    }
    const blocked = getMeta('scodoc_blocked');
    if (blocked && creds) {
      const known = await decryptSecret(blocked).catch(() => null);
      if (known === await blockKey(creds)) return { skipped: true, blocked: true };
      if (await isOldBlock(blocked, creds)) { setMeta('scodoc_blocked', await encryptSecret(await blockKey(creds))); return { skipped: true, blocked: true }; }
      if (known === null) setMeta('scodoc_blocked', ''); // valeur illisible : effacée, un nouvel essai a lieu
    }
    const sems = await query('semestresEtudiant');
    const list = Array.isArray(sems) ? sems : [];
    setMeta('scodoc_blocked', '');
    const put = rt.sql.prepare('INSERT INTO scodoc(semestre,json,synced_at) VALUES(?,?,?) ON CONFLICT(semestre) DO UPDATE SET json=excluded.json, synced_at=excluded.synced_at');
    let n = 0;
    for (const s of list) {
      const id = String(s.formsemestre_id ?? '');
      if (!/^\d+$/.test(id)) continue;
      const r = await query('relevéEtudiant', { semestre: id });
      put.run(id, JSON.stringify({ semestre: s, releve: keepGrades(r['relevé']) }), now);
      n++;
    }
    setMeta('scodoc_synced', now);
    setMeta('scodoc_error', '');
    return { semestres: n };
  } catch (e) {
    if (e instanceof CredentialsRefused || e instanceof HostChanged) {
      if (creds) setMeta('scodoc_blocked', await encryptSecret(await blockKey(creds)));
      setMeta('scodoc_error', e instanceof HostChanged ? e.message : 'Identifiant ou mot de passe refusé : ressaisis-les dans Réglages, Notes.');
    } else if (e.message !== 'identifiants illisibles') setMeta('scodoc_error', e.message);
    throw e;
  }
}

export const scodocStatus = () => ({ configured: notesEnabled(), synced: Number(getMeta('scodoc_synced')) || null, error: getMeta('scodoc_error') || null });

// Bulletin ScoDoc (format BUT) ramené à une forme stable pour l'interface.
// Les notes absentes valent « ~ » ou « - » chez ScoDoc : elles deviennent null.
const num = (v) => {
  const x = typeof v === 'object' && v !== null ? v.value : v;
  const n = Number(String(x ?? '').replace(',', '.'));
  return x === '' || x == null || Number.isNaN(n) ? null : n;
};
const stats = (o) => (o && typeof o === 'object' ? { min: num(o.min), max: num(o.max), moy: num(o.moy) } : null);

// « RT1R04 » devient « R1.04 » et « RT1SA01 » « SAÉ 1.01 », comme dans l'emploi du temps.
export const displayCode = (c) => String(c).replace(/^RT(\d)R(\d+)$/, 'R$1.$2').replace(/^RT(\d)SA(\d+)$/, 'SAÉ $1.$2');

export function normalizeReleve(r) {
  if (!r || typeof r !== 'object') return null;
  const modules = (kind, src) => Object.entries(src ?? {}).map(([code, m]) => {
    const evaluations = (m.evaluations ?? []).map((e) => {
      const raw = typeof e.note === 'object' ? e.note?.value : e.note;
      return {
        id: e.id, description: e.description || 'Évaluation', date: e.date ?? e.date_debut ?? null,
        coef: num(e.coef), note: num(e.note), moy: num(e.note?.moy),
        // « ABS », « EXC »… affichés tels quels ; « ~ » veut dire pas encore de note.
        mark: num(e.note) == null && raw && raw !== '~' && raw !== '-' ? String(raw) : null,
      };
    });
    // Le bulletin BUT ne donne pas de moyenne par ressource : moyenne des notes pondérée par les coefficients.
    const noted = evaluations.filter((e) => e.note != null && e.coef);
    const w = noted.reduce((t, e) => t + e.coef, 0);
    const own = num(m.moyenne);
    return {
      code: displayCode(code), raw: code, kind, titre: m.titre ?? code, evaluations,
      moyenne: own ?? (w ? Math.round((noted.reduce((t, e) => t + e.note * e.coef, 0) / w) * 100) / 100 : null),
      computed: own == null && !!w, stats: stats(m.moyenne),
    };
  });
  const ues = Object.entries(r.ues ?? {}).map(([code, u]) => ({
    code, titre: u.titre ?? code, moyenne: num(u.moyenne), stats: stats(u.moyenne), ects: num(u.ECTS?.acquis ?? u.ects), color: u.color ?? null,
    rang: u.moyenne?.rang ? { value: u.moyenne.rang, total: u.moyenne.total ?? null } : null,
  }));
  return {
    publie: r.publie !== false,
    semestre: { numero: r.semestre?.numero ?? null, annee: r.semestre?.annee_universitaire ?? null, groupes: (r.semestre?.groupes ?? []).map((g) => g.group_name).filter(Boolean) },
    moyenne: num(r.semestre?.notes), rang: r.semestre?.rang ? { value: r.semestre.rang.value ?? null, total: r.semestre.rang.total ?? null } : null,
    ues, modules: [...modules('ressource', r.ressources), ...modules('sae', r.saes)],
  };
}

// Dernier semestre connu, le plus récent d'abord.
export function latestBulletin() {
  const rows = rt.sql.prepare('SELECT semestre, json, synced_at FROM scodoc').all();
  if (!rows.length) return null;
  const parsed = rows.map((r) => ({ ...JSON.parse(r.json), synced: r.synced_at, id: r.semestre }));
  parsed.sort((a, b) => String(b.semestre?.date_debut ?? b.id).localeCompare(String(a.semestre?.date_debut ?? a.id)) || Number(b.id) - Number(a.id));
  const last = parsed[0];
  const b = normalizeReleve(last.releve);
  // Titres ScoDoc abrégés (« Ini. Rés. ») : on prend le nom du cours eCampus de même code, renommage compris.
  const courses = rt.sql.prepare('SELECT id, fullname FROM courses').all();
  for (const m of b?.modules ?? []) {
    const c = courses.find((x) => x.fullname.endsWith(`(${m.raw})`));
    if (c) m.titre = courseLabel(c.id, c.fullname);
  }
  return { id: last.id, titre: last.semestre?.titre_num ?? last.semestre?.titre ?? null, synced: last.synced, ...b };
}
