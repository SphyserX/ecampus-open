// Bulletin ScoDoc sur Android : connexion au CAS et lecture faites par le code natif (rt.net.scodoc) avec les identifiants gardés à la
// connexion. Le mot de passe ne passe jamais ici, et le natif retire l'état civil du relevé. SyncWorker remplit la même table appli
// fermée ; rangement et mise en forme : core/scodoc.mjs.
import { rt } from '../../core/runtime.mjs';
import { getMeta, setMeta } from '../../core/db.mjs';

// Messages des codes d'échec du natif (Scodoc.java). Aucun ne contient d'adresse.
const MESSAGES = {
  nocreds: 'Identifiants non gardés : reconnecte-toi en cochant « Garder mes identifiants ».',
  blocked: 'Mot de passe refusé : reconnecte-toi pour le mettre à jour.',
  refused: 'Mot de passe refusé : reconnecte-toi pour le mettre à jour.',
  host: 'Le site des bulletins renvoie vers une page de connexion inconnue de l’appli : mot de passe non envoyé. Une mise à jour de l’appli est nécessaire.',
  cas: 'Connexion au site des bulletins refusée, réessaie plus tard.',
  loop: 'Le site des bulletins ne garde pas la connexion (il redemande sans fin de se connecter).',
  format: 'Réponse inattendue du site des bulletins.',
  scodoc: 'Le site des bulletins signale une erreur.',
  network: 'Site des bulletins injoignable depuis ce téléphone.',
  dns: 'Adresse du site des bulletins introuvable depuis ce téléphone (DNS).',
  timeout: 'Site des bulletins trop lent, réessaie plus tard.',
  tls: 'Certificat du site des bulletins refusé.',
};
export const scodocMessage = (code) => MESSAGES[code] ?? MESSAGES.format;
const detailOf = (e) => (/^[A-Z][A-Za-z]{2,60}$/.test(e?.detail ?? '') ? e.detail : '');
// meta scodoc_error : « code » ou « code:NomDeLException ».
const messageOf = (stored) => { const [code, detail] = String(stored).split(':'); return `${scodocMessage(code)}${detail ? ` (${detail})` : ''}`; };

// État des identifiants gardés (natif) : { stored, blocked, user }.
export async function credentialsState() {
  try { return await rt.net.credentials(); } catch { return { stored: false, blocked: false, user: null }; }
}

// Port rt.bulletin.read : semestres rendus par le natif. Un échec est gardé sous forme de code (le natif écrit les mêmes).
export async function readBulletin() {
  try { return (await rt.net.scodoc()).semestres ?? []; } catch (e) {
    const code = e.code || 'network';
    const stored = detailOf(e) ? `${code}:${detailOf(e)}` : code;
    await setMeta('scodoc_error', stored);
    throw Object.assign(new Error(messageOf(stored)), { code });
  }
}

// Port rt.bulletin.notes : notes de la promo à une évaluation, sans nom. Une panne ici ne concerne pas le bulletin rangé.
export async function readNotes(id) {
  try { return (await rt.net.scodocNotes(id)).notes ?? []; } catch (e) {
    const code = e.code || 'network';
    throw Object.assign(new Error(code === 'scodoc' ? 'Le site des bulletins ne donne pas la répartition de cette évaluation.' : scodocMessage(code)), { code });
  }
}

export async function scodocStatus() {
  const creds = await credentialsState();
  const error = (await getMeta('scodoc_error')) || null;
  return {
    configured: !!creds.stored, blocked: !!creds.blocked, user: creds.user ?? null,
    synced: Number(await getMeta('scodoc_synced')) || null,
    error: creds.blocked ? MESSAGES.blocked : error ? messageOf(error) : null,
  };
}

export async function notesAvailable() {
  if (!(await credentialsState()).stored) return false;
  if ((await rt.db.get('SELECT COUNT(*) n FROM scodoc')).n > 0) return true;
  return !(await getMeta('scodoc_error'));
}
