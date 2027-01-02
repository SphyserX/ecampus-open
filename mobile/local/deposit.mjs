// Dépôt préparé sur le téléphone (possible hors ligne), puis envoyé par core/deposit.mjs : il ne part que sur demande explicite,
// jamais tout seul, et jamais si eCampus a changé depuis la préparation sans que l'utilisateur ait revu et confirmé.
import { rt } from '../../core/runtime.mjs';
import { DepositError, sameNames, assignment, serverFiles, readServer, problems, transfer, withdraw, WITHDRAW_CHANGED, afterWithdraw, checkCopy, transferError, verify } from '../../core/deposit.mjs';
import { uploadName, uniqueName } from '../../core/moodlefile.mjs';
import { myAssignments } from '../../core/assignments.mjs';
import { courseLabels } from '../../core/names.mjs';

const nowSec = () => Math.floor(Date.now() / 1000);
const KEPT = ' Ton dépôt préparé est conservé.';
// Fichiers d'eCampus à garder : tous, sauf ceux que l'utilisateur a retirés lui-même (présents à la préparation et
// absents de sa liste). Un fichier apparu sur eCampus après la préparation est donc gardé par défaut.
const effectiveKeep = (keep, base, serverNames) => serverNames.filter((n) => !(base.includes(n) && !keep.includes(n)));
// Envois en cours dans ce processus : un état « envoi » sans envoi actif vient d'une appli tuée pendant l'envoi.
const sending = new Set();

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

// Déconnexion : tout ce qui est préparé est effacé, retraits et fichiers copiés compris.
export async function clearDeposits() {
  for (const r of await rt.db.all('SELECT assign_id FROM pending_deposits UNION SELECT assign_id FROM pending_files')) await cancelDeposit(r.assign_id).catch(() => {});
}

// Relit eCampus et dit si l'envoi peut partir tel quel. Rien n'est envoyé ici.
export async function checkDeposit(id) {
  const a = await assignment(id);
  const read = await readServer(id, { kept: KEPT });
  const { pending, server } = await getDeposit(id);
  if (!pending) throw new DepositError('Aucun dépôt préparé.');
  const names = server.map((f) => f.name);
  const kept = pending.keep.filter((n) => names.includes(n));
  const final = [...kept, ...pending.files.map((f) => f.name)];
  const removed = pending.base.filter((n) => names.includes(n) && !kept.includes(n));
  return {
    locked: read.locked,
    conflict: !sameNames(pending.base, names),
    server: server.map((f) => ({ name: f.name, size: f.size })),
    base: pending.base, removed, added: server.filter((f) => !pending.base.includes(f.name)).map((f) => f.name),
    missingKeep: [],
    final, problems: problems(a, final, pending.files, read),
    // Plus aucun fichier : retrait, à confirmer comme tel.
    withdraw: !final.length && server.length > 0, keepsText: read.keepsText, graded: read.graded,
  };
}

// Envoi, sur demande explicite. `seen` : les fichiers d'eCampus que l'utilisateur a vus en confirmant ; si eCampus a changé
// entre-temps, refus (409) avec le nouvel état, pour qu'il revoie avant de remplacer quoi que ce soit. `asked` et `keepsText` : la
// confirmation montrait un retrait de tous les fichiers, et le texte en ligne y restait ou non.
export async function sendDeposit(id, { seen, withdraw: asked = false, keepsText = false }) {
  const a = await assignment(id);
  if (sending.has(id)) throw new DepositError('Envoi déjà en cours.', 409);
  const check = await checkDeposit(id);
  if (check.locked) throw new DepositError('Le dépôt est verrouillé sur eCampus.', 403);
  if (!Array.isArray(seen) || !sameNames(seen, check.server.map((f) => f.name))) {
    throw new DepositError('Le dépôt a changé sur eCampus. Revois la liste avant d\'envoyer.', 409, { conflict: true, check });
  }
  if (check.missingKeep.length) throw new DepositError(`Un fichier à garder n'est plus sur eCampus : ${check.missingKeep.join(', ')}.`, 409, { conflict: true, check });
  if (check.problems.length) throw new DepositError(check.problems.join(' '));
  if (check.withdraw !== asked || (asked && check.keepsText !== keepsText)) throw new DepositError(WITHDRAW_CHANGED, 409, { conflict: true, check });
  const { pending, server } = await getDeposit(id);
  // Une synchro a pu passer depuis le contrôle : on n'efface que la liste confirmée.
  if (asked && JSON.stringify(server.map(({ name, size }) => ({ name, size }))) !== JSON.stringify(check.server)) throw new DepositError(WITHDRAW_CHANGED, 409, { conflict: true });
  const kept = server.filter((f) => pending.keep.includes(f.name));
  const files = await rt.db.all('SELECT id, name, path, size FROM pending_files WHERE assign_id = ? ORDER BY id', id);
  sending.add(id);
  await rt.db.run("UPDATE pending_deposits SET state = 'envoi', error = NULL, base_json = ?, updated_at = ? WHERE assign_id = ?", JSON.stringify(check.server.map((f) => f.name)), nowSec(), id);
  const tmp = [];
  let withdrawn = null;
  try {
    if (asked) withdrawn = await withdraw(a, { files: server, keepsText });
    else await transfer(a, {
      kept, added: files,
      async copyKept(f, itemid) {
        // Copie temporaire nommée sans le nom du fichier : un nom accepté par Moodle (255 caractères) dépasserait la limite
        // des noms du système de fichiers (255 octets).
        const path = `depots/${id}/garde-${Date.now()}-${tmp.length}.tmp`;
        tmp.push(path);
        checkCopy(f, (await rt.net.download(f.url, path))?.size);
        return (await rt.net.upload(path, f.name, itemid)).itemid;
      },
      sendNew: async (f, itemid) => (await rt.net.upload(f.path, f.name, itemid)).itemid,
    });
  } catch (e) {
    if (e.unsure) throw e; // l'état « envoi » reste : sans envoi actif, il se lit « interrompu » et se vérifie
    const shown = transferError(e);
    const msg = e instanceof DepositError ? shown.message : `${shown.message}${KEPT}`;
    await rt.db.run("UPDATE pending_deposits SET state = 'erreur', error = ?, updated_at = ? WHERE assign_id = ?", msg, nowSec(), id);
    throw new DepositError(msg, shown.status, { conflict: shown.conflict });
  } finally {
    sending.delete(id);
    for (const p of tmp) await rt.net.deleteFile(p).catch(() => {});
  }
  if (withdrawn) return settle(id, withdrawn);
  return settle(id, await verify(id, [...kept.map((f) => f.name), ...files.map((f) => f.name)]));
}

// Vérification : ce qu'eCampus contient vraiment. Si c'est exactement le dépôt prévu, le dépôt préparé est effacé du
// téléphone ; sinon il est gardé, avec l'écart signalé. eCampus pas relu : rien n'est conclu, l'envoi reste à vérifier.
async function settle(id, r) {
  if (!r.verified) return r;
  if (r.ok) await cancelDeposit(id);
  else await rt.db.run("UPDATE pending_deposits SET state = 'ecart', error = ?, updated_at = ? WHERE assign_id = ?", `eCampus contient : ${r.actual.map((f) => f.name).join(', ') || 'aucun fichier'}.`, nowSec(), id);
  return r;
}

// Après une appli tuée pendant l'envoi : on relit eCampus. Si le dépôt prévu y est, c'est fini ; sinon il reste préparé.
export async function resumeInterrupted(id) {
  const { pending } = await getDeposit(id);
  if (!pending || pending.state !== 'interrompu') return { ok: false };
  const expected = [...pending.keep, ...pending.files.map((f) => f.name)];
  const r = await settle(id, await verify(id, expected));
  if (!r.verified) throw new DepositError("Vérification impossible : eCampus n'a pas pu être relu. Réessaie quand le réseau sera revenu.", 502);
  if (r.ok && !expected.length) await afterWithdraw(id);
  if (!r.ok) await rt.db.run("UPDATE pending_deposits SET state = 'pret', error = ?, updated_at = ? WHERE assign_id = ?", expected.length ? "Envoi interrompu : rien n'a été enregistré sur eCampus. Tu peux renvoyer." : 'Retrait interrompu : tes fichiers sont toujours sur eCampus.', nowSec(), id);
  return r;
}

// Devoirs qui peuvent recevoir un fichier partagé par une autre appli : fichiers acceptés et dépôt pas fermé d'après la
// dernière lecture d'eCampus (sans lecture : la date limite). La prochaine échéance d'abord, puis sans date, puis les retards.
export async function depositTargets(now = nowSec()) {
  const open = new Map((await rt.db.all(`SELECT a.id, a.cutoff, a.extension, s.can_edit FROM assignments a
    LEFT JOIN submissions s ON s.assign_id = a.id WHERE a.file_enabled = 1`)).map((r) => [r.id, r.can_edit == null ? !(r.cutoff && r.cutoff <= now && !(r.extension > now)) : !!r.can_edit]));
  const label = await courseLabels();
  const rank = (a) => (!a.duedate ? 1 : a.duedate < now ? 2 : 0);
  const assignments = (await myAssignments(now)).filter((a) => a.listed && !a.gone_at && open.get(a.id))
    .sort((a, b) => rank(a) - rank(b) || (rank(a) === 2 ? b.duedate - a.duedate : a.duedate - b.duedate))
    .map((a) => ({ id: a.id, name: a.name, course: label(a.course_id, a.course_full), duedate: a.duedate || null }));
  return { assignments };
}

// Dépôts préparés qui ont quelque chose à envoyer. Un retrait préparé n'en est pas un : le devoir est toujours rendu, le rappeler comme
// « pas encore rendu » pousserait à confirmer la suppression. Même règle dans Deadlines.kt.
export const pendingIds = async () => (await rt.db.all("SELECT assign_id FROM pending_deposits p WHERE p.keep_json <> '[]' OR EXISTS (SELECT 1 FROM pending_files f WHERE f.assign_id = p.assign_id)")).map((r) => r.assign_id);
