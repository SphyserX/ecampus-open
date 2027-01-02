// Dépôt d'un devoir : règles et envoi, communs au web et au mobile. Moodle remplace toute la zone de fichiers à chaque
// enregistrement : on renvoie donc l'état final complet (fichiers gardés + nouveaux), après avoir relu eCampus, puis on vérifie ce
// qu'eCampus contient vraiment. Un dépôt ne part que sur demande explicite. Le web l'envoie depuis le navigateur
// (server/deposit.mjs) ; l'appli Android le prépare d'abord sur le téléphone (mobile/local/deposit.mjs).
import { rt } from './runtime.mjs';
import { call, reason } from './moodle.mjs';
import { syncSubmission, submissionOf, submittedFiles, pluginOf, text as plainText } from './sync.mjs';
import { gradeOf } from './assignments.mjs';
import { setDone } from './done.mjs';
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

// Texte en ligne que Moodle compte comme rendu : des mots, ou un média.
export const hasText = (html) => plainText(html) !== '' || /<(img|video|audio)\b/i.test(html ?? '');

// Ce que la réponse d'eCampus dit du dépôt. keepsText : un texte en ligne est aussi rendu. noWithdraw : pourquoi l'appli ne peut pas
// retirer tous les fichiers (Moodle efface alors la remise entière), null si elle le peut.
const IMAGES = /pluginfile\.php/;
function describe(st) {
  const sub = submissionOf(st), text = pluginOf(sub, 'onlinetext')?.editorfields?.[0]?.text;
  const noWithdraw = st.lastattempt?.teamsubmission ? "Ce dépôt est celui de ton équipe : pour retirer tous ses fichiers, passe par le site d'eCampus."
    : sub?.plugins?.some((p) => !['file', 'onlinetext', 'comments'].includes(p.type)) ? "Ce dépôt peut contenir autre chose que des fichiers et du texte : retire-le depuis le site d'eCampus."
      : IMAGES.test(text ?? '') ? "Le texte de ce devoir contient des images : pour ne pas l'abîmer, retire tes fichiers depuis le site d'eCampus." : null;
  return { locked: !st.lastattempt?.canedit, files: submittedFiles(sub), keepsText: hasText(text), noWithdraw };
}

// Relit eCampus avant tout envoi : { locked, files, keepsText, noWithdraw, graded }.
export async function readServer(id, { kept = '' } = {}) {
  let st;
  try { st = await syncSubmission(id); } catch (e) {
    throw new DepositError(`Relecture d'eCampus impossible avant l'envoi : ${reason(e.errorcode)}.${kept}`, 502, { code: e.errorcode });
  }
  return { ...describe(st), graded: gradeOf(await rt.db.get('SELECT feedback_json FROM submissions WHERE assign_id = ?', id)) != null };
}

// Fichier déjà déposé, relu pour être renvoyé avec les nouveaux : si eCampus a répondu autre chose (page ou message d'erreur),
// la taille diffère, et l'envoi s'arrête avant de remplacer le vrai fichier.
export function checkCopy(file, size) {
  if (file.size == null || size == null || Number(size) === Number(file.size)) return;
  throw new DepositError(`« ${file.name} », déjà déposé, n'a pas pu être relu en entier sur eCampus. Rien n'a été modifié : réessaie plus tard.`, 502);
}

// Problèmes qui empêchent l'envoi (mêmes règles qu'eCampus), calculés sur l'état final. `final` : noms ; `added` : { name, size } ;
// `files` et `noWithdraw` : la relecture d'eCampus. Plus aucun fichier : c'est un retrait.
export function problems(a, final, added, { files, noWithdraw }) {
  const out = [];
  if (!final.length && !files.length) out.push('Ajoute au moins un fichier.');
  else if (!final.length && noWithdraw) out.push(noWithdraw);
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
// rendent le numéro de la zone de brouillon (0 au départ : Moodle en crée une).
export async function transfer(a, { kept, added, copyKept, sendNew }) {
  const plugindata = { files_filemanager: 0 };
  // Texte en ligne activé : Moodle enregistre le texte avec les fichiers et échoue sans lui. Le texte rendu, relu juste
  // avant, est renvoyé tel quel (itemid 0 : images du texte laissées en place). Un texte avec images revient avec des
  // adresses réécrites qui l'abîmeraient : ce dépôt se fait alors sur eCampus.
  if (a.text_enabled) {
    const text = pluginOf(submissionOf(await call('mod_assign_get_submission_status', { assignid: a.id })), 'onlinetext')?.editorfields?.[0];
    if (IMAGES.test(text?.text ?? '')) throw new DepositError('Ce devoir contient aussi un texte avec des images : dépose sur eCampus pour ne pas abîmer ce texte.', 422);
    plugindata.onlinetext_editor = { text: text?.text ?? '', format: text?.format ?? 1, itemid: 0 };
  }
  let itemid = 0;
  for (const f of kept) {
    if (!isEcampusFile(f.url)) throw new DepositError(`Adresse inattendue pour « ${f.name} ».`, 500);
    itemid = await copyKept(f, itemid);
  }
  for (const f of added) itemid = await sendNew(f, itemid);
  plugindata.files_filemanager = itemid;
  const warnings = await call('mod_assign_save_submission', { assignmentid: a.id, plugindata });
  if (Array.isArray(warnings) && warnings.length) throw new DepositError(warnings.map((w) => w.message).join(' '), 422);
}

// Échec de transfer, en français. Un message de la plateforme prévu pour l'écran (e.display) passe tel quel.
export const transferError = (e, what = "de l'envoi") => (e instanceof DepositError ? e : new DepositError(`Échec ${what} : ${e.display ? e.message : `${reason(e.code || e.errorcode)}.`}`, 502));

// Vérification après l'envoi : ce qu'eCampus contient vraiment. verified faux : eCampus n'a pas pu être relu, rien n'est affirmé.
export async function verify(id, expected) {
  const verified = await syncSubmission(id).then(() => true, () => false);
  const after = await rt.db.get('SELECT status, files_json FROM submissions WHERE assign_id = ?', id);
  const actual = JSON.parse(after?.files_json || '[]').map((f) => ({ name: f.name, size: f.size }));
  return { ok: verified && sameNames(actual.map((f) => f.name), expected), verified, status: after?.status ?? null, expected, actual };
}

// Retrait de tous les fichiers. Moodle refuse d'enregistrer un dépôt vide : sans texte en ligne, la remise entière est effacée
// (fonction de Moodle 4.5) ; avec un texte, il est renvoyé tel quel et seuls les fichiers partent. `seen` : { files, keepsText }, ce que
// l'utilisateur a confirmé. eCampus est relu une dernière fois, tout étant prêt, juste avant l'appel qui efface : le moindre écart arrête tout.
export const WITHDRAW_CHANGED = "Le dépôt a changé sur eCampus entre-temps. Rien n'a été retiré : revois la liste avant de recommencer.";
const ELSEWHERE = "Rien n'a été modifié : retire ton dépôt depuis le site d'eCampus.";
const exact = (files) => JSON.stringify(files.map((f) => JSON.stringify([f.name, f.size, f.time])).sort());
// Réponse perdue : l'appel a pu aboutir.
const LOST = new Set(['network', 'timeout', 'http', 'badjson']);

export async function withdraw(a, seen) {
  let last;
  try {
    // Zone neuve et vide : avec la zone 0, Moodle laisse les fichiers en place.
    const empty = seen.keepsText ? (await call('core_files_get_unused_draft_itemid')).itemid : 0;
    const userid = seen.keepsText ? 0 : (await call('core_webservice_get_site_info')).userid;
    const st = await call('mod_assign_get_submission_status', { assignid: a.id }), now = describe(st);
    if (now.locked || now.keepsText !== seen.keepsText || exact(now.files) !== exact(seen.files)) throw new DepositError(WITHDRAW_CHANGED, 409, { conflict: true });
    if (now.noWithdraw) throw new DepositError(now.noWithdraw, 422);
    const text = pluginOf(submissionOf(st), 'onlinetext')?.editorfields?.[0];
    last = seen.keepsText
      ? ['mod_assign_save_submission', { assignmentid: a.id, plugindata: { files_filemanager: empty, onlinetext_editor: { text: text.text, format: text.format ?? 1, itemid: 0 } } }]
      : ['mod_assign_remove_submission', { userid, assignid: a.id }];
  } catch (e) { throw transferError(e, 'du retrait'); }
  let r = null;
  try {
    const out = await call(...last);
    if (seen.keepsText ? Array.isArray(out) && out.length : !out?.status) throw new DepositError(`eCampus a refusé le retrait. ${ELSEWHERE}`, 422);
  } catch (e) {
    if (['accessexception', 'invalidrecord'].includes(e.errorcode)) throw new DepositError(`eCampus ne permet pas le retrait depuis l'appli. ${ELSEWHERE}`, 422);
    if (!LOST.has(e.errorcode)) throw transferError(e, 'du retrait');
    r = await verify(a.id, []);
    if (!r.verified) throw new DepositError("La connexion a coupé pendant le retrait : on ne sait pas si eCampus a supprimé tes fichiers. Vérifie quand le réseau sera revenu.", 502, { unsure: true });
    if (!r.ok && e.errorcode === 'timeout') throw new DepositError('eCampus met trop de temps à répondre : le retrait peut encore aboutir. Vérifie dans quelques minutes.', 502, { unsure: true });
    if (!r.ok) throw new DepositError(`Échec du retrait : ${reason(e.errorcode)}. Tes fichiers sont toujours sur eCampus.`, 502);
  }
  r ??= await verify(a.id, []);
  if (r.ok) await afterWithdraw(a.id);
  return { ...r, keepsText: seen.keepsText };
}
// Le devoir est de nouveau à rendre : une marque « fait » d'avant le dépôt ne doit pas le cacher, et ses rappels reviennent.
export async function afterWithdraw(id) {
  const sub = await rt.db.get('SELECT status FROM submissions WHERE assign_id = ?', id);
  if (sub?.status !== 'submitted') await setDone('assign', id, false);
  await rt.hooks.prefsChanged?.().catch(() => {});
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
