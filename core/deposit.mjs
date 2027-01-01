// Dépôt d'un devoir : règles et envoi, communs au web et au mobile. Moodle remplace toute la zone de fichiers à chaque
// enregistrement : on renvoie donc l'état final complet (fichiers gardés + nouveaux), après avoir relu eCampus, puis on vérifie ce
// qu'eCampus contient vraiment. Un dépôt ne part que sur demande explicite. Le web l'envoie depuis le navigateur
// (server/deposit.mjs) ; l'appli Android le prépare d'abord sur le téléphone (mobile/local/deposit.mjs).
import { rt } from './runtime.mjs';
import { call, reason } from './moodle.mjs';
import { syncSubmission, submissionOf, pluginOf, text as plainText } from './sync.mjs';
import { isEcampusFile } from './files.mjs';
import { typeAllowed } from './moodlefile.mjs';

export class DepositError extends Error {
  constructor(message, status = 400, extra = {}) { super(message); this.status = status; Object.assign(this, extra); }
}
export const sameNames = (a, b) => JSON.stringify([...a].sort()) === JSON.stringify([...b].sort());

export async function assignment(id) {
  const a = await rt.db.get('SELECT * FROM assignments WHERE id = ?', id);
  if (!a) throw new DepositError('devoir inconnu', 404);
  if (!a.file_enabled) throw new DepositError("Ce devoir n'accepte pas de fichiers.");
  return a;
}
// Fichiers d'eCampus connus à la dernière lecture.
export const serverFiles = async (id) => JSON.parse((await rt.db.get('SELECT files_json FROM submissions WHERE assign_id = ?', id))?.files_json || '[]');

// Relit eCampus avant tout envoi : { locked, files, team, keepsText }. keepsText : un texte en ligne est aussi rendu.
export async function readServer(id, { kept = '' } = {}) {
  let team;
  try { ({ team } = await syncSubmission(id)); } catch (e) {
    throw new DepositError(`Relecture d'eCampus impossible avant l'envoi : ${reason(e.errorcode)}.${kept}`, 502, { code: e.errorcode });
  }
  const sub = await rt.db.get('SELECT can_edit, onlinetext FROM submissions WHERE assign_id = ?', id);
  return { locked: !sub?.can_edit, files: await serverFiles(id), team, keepsText: hasText(sub?.onlinetext) };
}

// Fichier déjà déposé, relu pour être renvoyé avec les nouveaux : si eCampus a répondu autre chose (page ou message d'erreur),
// la taille diffère, et l'envoi s'arrête avant de remplacer le vrai fichier.
export function checkCopy(file, size) {
  if (file.size == null || size == null || Number(size) === Number(file.size)) return;
  throw new DepositError(`« ${file.name} », déjà déposé, n'a pas pu être relu en entier sur eCampus. Rien n'a été modifié : réessaie plus tard.`, 502);
}

// Texte en ligne que Moodle compte comme rendu : des mots, ou un média.
export const hasText = (html) => plainText(html) !== '' || /<(img|video|audio)\b/i.test(html ?? '');

// Problèmes qui empêchent l'envoi (mêmes règles qu'eCampus), calculés sur l'état final. `final` : noms ; `added` : { name, size } ;
// `server` : fichiers sur eCampus. Plus aucun fichier : c'est un retrait, impossible s'il n'y a rien à retirer ; celui d'une
// équipe effacerait le dépôt de tous ses membres, il se fait sur eCampus.
export function problems(a, final, added, { server, team }) {
  const out = [];
  if (!final.length && !server.length) out.push('Ajoute au moins un fichier.');
  else if (!final.length && team) out.push("Ce dépôt est celui de ton équipe : pour retirer tous ses fichiers, passe par le site d'eCampus.");
  if (new Set(final.map((n) => n.toLowerCase())).size !== final.length) out.push('Deux fichiers portent le même nom.');
  if (a.max_files && final.length > a.max_files) out.push(`${a.max_files} fichier(s) maximum.`);
  for (const f of added) {
    if (a.max_bytes && f.size > a.max_bytes) out.push(`« ${f.name} » dépasse la taille maximale.`);
    if (!typeAllowed(f.name, a.filetypes)) out.push(`« ${f.name} » : type refusé (attendu : ${a.filetypes}).`);
  }
  return out;
}

// Envoie l'état final. `kept` : fichiers d'eCampus à garder ; `added` : fichiers à ajouter. La plateforme transporte les contenus :
// copyKept(fichier, itemid) relit un fichier d'eCampus et le renvoie, sendNew(fichier, itemid) envoie un fichier ajouté ; les deux
// rendent le numéro de la zone de brouillon (0 au départ : Moodle en crée une). Aucun fichier : tous ceux d'eCampus sont retirés.
export async function transfer(a, { kept, added, copyKept, sendNew }) {
  const plugindata = { files_filemanager: 0 };
  const withdraw = !kept.length && !added.length;
  // Texte en ligne activé : Moodle enregistre le texte avec les fichiers et échoue sans lui. Le texte rendu, relu juste
  // avant, est renvoyé tel quel (itemid 0 : images du texte laissées en place). Un texte avec images revient avec des
  // adresses réécrites qui l'abîmeraient : ce dépôt se fait alors sur eCampus.
  if (a.text_enabled || withdraw) {
    const text = pluginOf(submissionOf(await call('mod_assign_get_submission_status', { assignid: a.id })), 'onlinetext')?.editorfields?.[0];
    if (/pluginfile\.php/.test(text?.text ?? '')) throw new DepositError('Ce devoir contient aussi un texte avec des images : dépose sur eCampus pour ne pas abîmer ce texte.', 422);
    if (withdraw && !hasText(text?.text)) return removeSubmission(a.id);
    plugindata.onlinetext_editor = { text: text?.text ?? '', format: text?.format ?? 1, itemid: 0 };
  }
  // Retrait avec un texte à garder : une zone neuve et vide, car avec la zone 0 Moodle laisse les fichiers en place.
  let itemid = withdraw ? (await call('core_files_get_unused_draft_itemid')).itemid : 0;
  for (const f of kept) {
    if (!isEcampusFile(f.url)) throw new DepositError(`Adresse inattendue pour « ${f.name} ».`, 500);
    itemid = await copyKept(f, itemid);
  }
  for (const f of added) itemid = await sendNew(f, itemid);
  plugindata.files_filemanager = itemid;
  const warnings = await call('mod_assign_save_submission', { assignmentid: a.id, plugindata });
  if (Array.isArray(warnings) && warnings.length) throw new DepositError(warnings.map((w) => w.message).join(' '), 422);
}

// Efface toute la remise (fichiers et texte) : Moodle refuse d'enregistrer un dépôt vide. La fonction date de Moodle 4.5.
async function removeSubmission(assignid) {
  let r;
  try {
    const { userid } = await call('core_webservice_get_site_info');
    r = await call('mod_assign_remove_submission', { userid, assignid });
  } catch (e) {
    if (!['accessexception', 'invalidrecord'].includes(e.errorcode)) throw e;
    throw new DepositError("eCampus ne permet pas de retirer ce dépôt depuis l'appli : fais-le depuis le site d'eCampus. Rien n'a été modifié.", 422);
  }
  if (!r?.status) throw new DepositError("eCampus a refusé de retirer ce dépôt : essaie depuis le site d'eCampus. Rien n'a été modifié.", 422);
}
// Échec de transfer, en français. Un message de la plateforme prévu pour l'écran (e.display) passe tel quel.
export const transferError = (e) => (e instanceof DepositError ? e : new DepositError(`Échec de l'envoi : ${e.display ? e.message : `${reason(e.code || e.errorcode)}.`}`, 502));

// Vérification après l'envoi : ce qu'eCampus contient vraiment.
export async function verify(id, expected) {
  try { await syncSubmission(id); } catch { /* vérification refaite plus tard */ }
  const after = await rt.db.get('SELECT status, files_json FROM submissions WHERE assign_id = ?', id);
  const actual = JSON.parse(after?.files_json || '[]').map((f) => ({ name: f.name, size: f.size }));
  return { ok: sameNames(actual.map((f) => f.name), expected), status: after?.status ?? null, expected, actual };
}

// Soumission pour évaluation : seulement pour les devoirs en deux temps, jamais déclenchée par un dépôt.
export async function finalize(id, acceptStatement) {
  const a = await rt.db.get('SELECT direct, requires_statement FROM assignments WHERE id = ?', id);
  if (!a) throw new DepositError('devoir inconnu', 404);
  if (a.direct) throw new DepositError("Ce devoir n'a pas d'étape de soumission.");
  if (a.requires_statement && acceptStatement !== true) throw new DepositError('La déclaration doit être acceptée.');
  let w;
  try { w = await call('mod_assign_submit_for_grading', { assignmentid: id, acceptsubmissionstatement: a.requires_statement ? 1 : 0 }); } catch (e) {
    throw new DepositError(`Échec de la soumission : ${reason(e.errorcode)}.`, 502);
  }
  if (Array.isArray(w) && w.length) throw new DepositError(w.map((x) => x.message).join(' '), 422);
  await syncSubmission(id).catch(() => {});
  return { ok: true, status: (await rt.db.get('SELECT status FROM submissions WHERE assign_id = ?', id))?.status };
}

// Route Hono d'une opération de dépôt : une DepositError devient sa réponse (message, conflit, contrôle).
export const depositRoute = (fn) => async (c) => {
  try { return c.json(await fn(Number(c.req.param('id')), c)); } catch (e) {
    if (e instanceof DepositError) return c.json({ error: e.message, conflict: e.conflict ?? false, check: e.check ?? null }, e.status);
    throw e;
  }
};
