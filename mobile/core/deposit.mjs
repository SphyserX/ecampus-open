// Dépôt d'un devoir. Moodle remplace toute la zone de fichiers à chaque enregistrement : on renvoie donc l'état final
// complet (fichiers gardés + nouveaux), après avoir relu eCampus, puis on vérifie ce qu'eCampus contient vraiment.
// Le dépôt est d'abord préparé sur le téléphone (possible hors ligne) ; il ne part que sur demande explicite, jamais
// tout seul, et jamais si eCampus a changé depuis la préparation sans que l'utilisateur ait revu et confirmé.
import { rt } from './runtime.mjs';
import { call, reason } from './moodle.mjs';
import { syncSubmission, submissionOf, pluginOf } from './sync.mjs';
import { isEcampusFile } from './files.mjs';
import { uploadName, uniqueName, typeAllowed } from './moodlefile.mjs';

const nowSec = () => Math.floor(Date.now() / 1000);
export class DepositError extends Error {
  constructor(message, status = 400, extra = {}) { super(message); this.status = status; Object.assign(this, extra); }
}
const sameNames = (a, b) => JSON.stringify([...a].sort()) === JSON.stringify([...b].sort());
// Fichiers d'eCampus à garder : tous, sauf ceux que l'utilisateur a retirés lui-même (présents à la préparation et
// absents de sa liste). Un fichier apparu sur eCampus après la préparation est donc gardé par défaut.
const effectiveKeep = (keep, base, serverNames) => serverNames.filter((n) => !(base.includes(n) && !keep.includes(n)));
// Envois en cours dans ce processus : un état « envoi » sans envoi actif vient d'une appli tuée pendant l'envoi.
const sending = new Set();

async function assignment(id) {
  const a = await rt.db.get('SELECT * FROM assignments WHERE id = ?', id);
  if (!a) throw new DepositError('devoir inconnu', 404);
  if (!a.file_enabled) throw new DepositError("Ce devoir n'accepte pas de fichiers.");
  return a;
}
const serverFiles = async (id) => JSON.parse((await rt.db.get('SELECT files_json FROM submissions WHERE assign_id = ?', id))?.files_json || '[]');

// État du dépôt préparé (null s'il n'y en a pas), avec les fichiers d'eCampus connus à la dernière synchro.
export async function getDeposit(id) {
  const p = await rt.db.get('SELECT * FROM pending_deposits WHERE assign_id = ?', id);
  const server = await serverFiles(id);
  if (!p) return { pending: null, server };
  const files = await rt.db.all('SELECT id, name, size FROM pending_files WHERE assign_id = ? ORDER BY id', id);
  const state = p.state === 'envoi' && !sending.has(id) ? 'interrompu' : p.state;
  const base = JSON.parse(p.base_json);
  // Changement sur eCampus depuis la préparation (vu par la dernière synchro) : signalé, rien n'est envoyé.
  const changed = !sameNames(base, server.map((f) => f.name));
  const keep = effectiveKeep(JSON.parse(p.keep_json), base, server.map((f) => f.name));
  return { pending: { keep, base, files, state, error: p.error, changed, created_at: p.created_at, updated_at: p.updated_at }, server };
}

// Crée le dépôt préparé s'il n'existe pas : au départ, on garde tout ce qui est sur eCampus.
async function ensurePending(id) {
  await assignment(id);
  const p = await rt.db.get('SELECT 1 FROM pending_deposits WHERE assign_id = ?', id);
  if (p) return;
  const names = (await serverFiles(id)).map((f) => f.name);
  await rt.db.run('INSERT INTO pending_deposits(assign_id, keep_json, base_json, created_at, updated_at) VALUES(?,?,?,?,?)', id, JSON.stringify(names), JSON.stringify(names), nowSec(), nowSec());
}

// Fichiers déjà copiés dans l'appli par la plateforme (sélecteur natif) : { path, name, size }. Chaque nom devient tout de
// suite celui qu'eCampus enregistrera (règles de Moodle), pour l'afficher et le vérifier après l'envoi. Un nom déjà pris
// par un fichier ajouté reçoit un numéro ; un nom pris par un fichier d'eCampus le remplace (la version sur eCampus sera
// retirée, ce que l'écran de confirmation montre). Rend aussi les fichiers renommés et ceux d'eCampus remplacés.
export async function addFiles(id, files) {
  await ensurePending(id);
  for (const f of files) if (!String(f.path).startsWith(`depots/${id}/`)) throw new DepositError('Chemin refusé.');
  const { pending, server } = await getDeposit(id);
  const taken = new Set(pending.files.map((f) => f.name.toLowerCase()));
  let keep = pending.keep;
  const renamed = [], replaced = [];
  for (const f of files) {
    const original = String(f.name ?? '');
    const name = uniqueName(uploadName(original), taken);
    taken.add(name.toLowerCase());
    const old = keep.find((n) => n.toLowerCase() === name.toLowerCase());
    if (old !== undefined) { keep = keep.filter((n) => n !== old); replaced.push(old); }
    if (name !== original) renamed.push({ from: original, to: name });
    await rt.db.run('INSERT INTO pending_files(assign_id, name, path, size, added_at) VALUES(?,?,?,?,?)', id, name, f.path, Number(f.size) || 0, nowSec());
  }
  // Fichiers d'eCampus remplacés : la liste à garder est revue sur les fichiers affichés, comme un choix de l'utilisateur.
  if (replaced.length) await rt.db.run('UPDATE pending_deposits SET keep_json = ?, base_json = ? WHERE assign_id = ?', JSON.stringify(keep), JSON.stringify(server.map((f) => f.name)), id);
  await rt.db.run("UPDATE pending_deposits SET updated_at = ?, state = CASE WHEN state = 'envoye' THEN 'pret' ELSE state END WHERE assign_id = ?", nowSec(), id);
  return { ...(await getDeposit(id)), renamed, replaced };
}

export async function removeFile(id, fileId) {
  const f = await rt.db.get('SELECT path FROM pending_files WHERE id = ? AND assign_id = ?', fileId, id);
  if (f) { await rt.net.deleteFile(f.path).catch(() => {}); await rt.db.run('DELETE FROM pending_files WHERE id = ?', fileId); }
  return getDeposit(id);
}

export async function setKeep(id, keep) {
  await ensurePending(id);
  if (!Array.isArray(keep)) throw new DepositError('liste invalide');
  // Le choix porte sur les fichiers affichés (dernière synchro) : ils deviennent la base de comparaison.
  const names = (await serverFiles(id)).map((f) => f.name);
  await rt.db.run('UPDATE pending_deposits SET keep_json = ?, base_json = ?, updated_at = ? WHERE assign_id = ?', JSON.stringify(keep.map(String)), JSON.stringify(names), nowSec(), id);
  return getDeposit(id);
}

export async function cancelDeposit(id) {
  for (const f of await rt.db.all('SELECT path FROM pending_files WHERE assign_id = ?', id)) await rt.net.deleteFile(f.path).catch(() => {});
  await rt.db.run('DELETE FROM pending_files WHERE assign_id = ?', id);
  await rt.db.run('DELETE FROM pending_deposits WHERE assign_id = ?', id);
  return getDeposit(id);
}

// Problèmes qui empêchent l'envoi (mêmes règles qu'eCampus), calculés sur l'état final.
function problems(a, final, added) {
  const out = [];
  if (!final.length) out.push('Le dépôt ne peut pas être vide.');
  if (new Set(final.map((n) => n.toLowerCase())).size !== final.length) out.push('Deux fichiers portent le même nom.');
  if (a.max_files && final.length > a.max_files) out.push(`${a.max_files} fichier(s) maximum.`);
  for (const f of added) {
    if (a.max_bytes && f.size > a.max_bytes) out.push(`« ${f.name} » dépasse la taille maximale.`);
    if (!typeAllowed(f.name, a.filetypes)) out.push(`« ${f.name} » : type refusé (attendu : ${a.filetypes}).`);
  }
  return out;
}

// Relit eCampus et dit si l'envoi peut partir tel quel. Rien n'est envoyé ici.
export async function checkDeposit(id) {
  const a = await assignment(id);
  try { await syncSubmission(id); } catch (e) {
    throw new DepositError(`Relecture d'eCampus impossible avant l'envoi : ${reason(e.errorcode)}. Ton dépôt préparé est conservé.`, 502, { code: e.errorcode });
  }
  const { pending, server } = await getDeposit(id);
  if (!pending) throw new DepositError('Aucun dépôt préparé.');
  const sub = await rt.db.get('SELECT can_edit FROM submissions WHERE assign_id = ?', id);
  const names = server.map((f) => f.name);
  const kept = pending.keep.filter((n) => names.includes(n));
  const final = [...kept, ...pending.files.map((f) => f.name)];
  const removed = pending.base.filter((n) => names.includes(n) && !kept.includes(n));
  return {
    locked: !sub?.can_edit,
    conflict: !sameNames(pending.base, names),
    server: server.map((f) => ({ name: f.name, size: f.size })),
    base: pending.base, removed, added: server.filter((f) => !pending.base.includes(f.name)).map((f) => f.name),
    missingKeep: [],
    final, problems: problems(a, final, pending.files),
  };
}

// Envoi, sur demande explicite. `seen` : les fichiers d'eCampus que l'utilisateur a vus en confirmant ; si eCampus a changé
// entre-temps, refus (409) avec le nouvel état, pour qu'il revoie avant de remplacer quoi que ce soit.
export async function sendDeposit(id, { seen }) {
  const a = await assignment(id);
  if (sending.has(id)) throw new DepositError('Envoi déjà en cours.', 409);
  const check = await checkDeposit(id);
  if (check.locked) throw new DepositError('Le dépôt est verrouillé sur eCampus.', 403);
  if (!Array.isArray(seen) || !sameNames(seen, check.server.map((f) => f.name))) {
    throw new DepositError('Le dépôt a changé sur eCampus. Revois la liste avant d\'envoyer.', 409, { conflict: true, check });
  }
  if (check.missingKeep.length) throw new DepositError(`Un fichier à garder n'est plus sur eCampus : ${check.missingKeep.join(', ')}.`, 409, { conflict: true, check });
  if (check.problems.length) throw new DepositError(check.problems.join(' '));
  const { pending, server } = await getDeposit(id);
  const kept = server.filter((f) => pending.keep.includes(f.name));
  const files = await rt.db.all('SELECT id, name, path, size FROM pending_files WHERE assign_id = ? ORDER BY id', id);
  sending.add(id);
  await rt.db.run("UPDATE pending_deposits SET state = 'envoi', error = NULL, base_json = ?, updated_at = ? WHERE assign_id = ?", JSON.stringify(check.server.map((f) => f.name)), nowSec(), id);
  const tmp = [];
  try {
    const plugindata = { files_filemanager: 0 };
    // Texte en ligne activé : Moodle enregistre le texte avec les fichiers et échoue sans lui. Le texte rendu, relu juste
    // avant, est renvoyé tel quel (itemid 0 : images du texte laissées en place). Un texte avec images revient avec des
    // adresses réécrites qui l'abîmeraient : ce dépôt se fait alors sur eCampus.
    if (a.text_enabled) {
      const text = pluginOf(submissionOf(await call('mod_assign_get_submission_status', { assignid: id })), 'onlinetext')?.editorfields?.[0];
      if (/pluginfile\.php/.test(text?.text ?? '')) throw new DepositError('Ce devoir contient aussi un texte avec des images : dépose sur eCampus pour ne pas abîmer ce texte.', 422);
      plugindata.onlinetext_editor = { text: text?.text ?? '', format: text?.format ?? 1, itemid: 0 };
    }
    let itemid = 0;
    // Fichiers gardés : récupérés depuis eCampus puis renvoyés (la zone est remplacée en entier).
    for (const f of kept) {
      if (!isEcampusFile(f.url)) throw new DepositError(`Adresse inattendue pour « ${f.name} ».`, 500);
      // Copie temporaire nommée sans le nom du fichier : un nom accepté par Moodle (255 caractères) dépasserait la limite
      // des noms du système de fichiers (255 octets).
      const path = `depots/${id}/garde-${Date.now()}-${tmp.length}.tmp`;
      await rt.net.download(f.url, path);
      tmp.push(path);
      itemid = (await rt.net.upload(path, f.name, itemid)).itemid;
    }
    for (const f of files) itemid = (await rt.net.upload(f.path, f.name, itemid)).itemid;
    plugindata.files_filemanager = itemid;
    const warnings = await call('mod_assign_save_submission', { assignmentid: id, plugindata });
    if (Array.isArray(warnings) && warnings.length) throw new DepositError(warnings.map((w) => w.message).join(' '), 422);
  } catch (e) {
    const msg = e instanceof DepositError ? e.message : `Échec de l'envoi : ${reason(e.code || e.errorcode)}. Ton dépôt préparé est conservé.`;
    await rt.db.run("UPDATE pending_deposits SET state = 'erreur', error = ?, updated_at = ? WHERE assign_id = ?", msg, nowSec(), id);
    throw new DepositError(msg, e.status ?? 502);
  } finally {
    sending.delete(id);
    for (const p of tmp) await rt.net.deleteFile(p).catch(() => {});
  }
  return verifyDeposit(id, [...kept.map((f) => f.name), ...files.map((f) => f.name)]);
}

// Vérification : ce qu'eCampus contient vraiment. Si c'est exactement le dépôt prévu, le dépôt préparé est effacé du
// téléphone ; sinon il est gardé, avec l'écart signalé.
export async function verifyDeposit(id, expected) {
  try { await syncSubmission(id); } catch { /* vérification refaite plus tard */ }
  const after = await rt.db.get('SELECT status, files_json FROM submissions WHERE assign_id = ?', id);
  const actual = JSON.parse(after?.files_json || '[]').map((f) => ({ name: f.name, size: f.size }));
  const ok = sameNames(actual.map((f) => f.name), expected);
  if (ok) await cancelDeposit(id);
  else await rt.db.run("UPDATE pending_deposits SET state = 'ecart', error = ?, updated_at = ? WHERE assign_id = ?", `eCampus contient : ${actual.map((f) => f.name).join(', ') || 'aucun fichier'}.`, nowSec(), id);
  return { ok, status: after?.status ?? null, expected, actual };
}

// Après une appli tuée pendant l'envoi : on relit eCampus. Si le dépôt prévu y est, c'est fini ; sinon il reste préparé.
export async function resumeInterrupted(id) {
  const { pending } = await getDeposit(id);
  if (!pending || pending.state !== 'interrompu') return { ok: false };
  const expected = [...pending.keep, ...pending.files.map((f) => f.name)];
  const r = await verifyDeposit(id, expected);
  if (!r.ok) await rt.db.run("UPDATE pending_deposits SET state = 'pret', error = ?, updated_at = ? WHERE assign_id = ?", "Envoi interrompu : rien n'a été enregistré sur eCampus. Tu peux renvoyer.", nowSec(), id);
  return r;
}

// Soumission pour évaluation : seulement pour les devoirs en deux temps, jamais déclenchée par un dépôt.
export async function finalize(id, acceptStatement) {
  const a = await assignment(id);
  if (a.direct) throw new DepositError("Ce devoir n'a pas d'étape de soumission.");
  if (a.requires_statement && acceptStatement !== true) throw new DepositError('La déclaration doit être acceptée.');
  const w = await call('mod_assign_submit_for_grading', { assignmentid: id, acceptsubmissionstatement: a.requires_statement ? 1 : 0 });
  if (Array.isArray(w) && w.length) throw new DepositError(w.map((x) => x.message).join(' '), 422);
  await syncSubmission(id).catch(() => {});
  return { ok: true, status: (await rt.db.get('SELECT status FROM submissions WHERE assign_id = ?', id))?.status };
}

export const pendingIds = async () => (await rt.db.all('SELECT assign_id FROM pending_deposits')).map((r) => r.assign_id);
