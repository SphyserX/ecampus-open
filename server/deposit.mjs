// Dépôt envoyé depuis le navigateur, en une requête : les nouveaux fichiers, les noms à garder (`keep`) et ceux que l'écran
// affichait (`base`), pour ne rien remplacer si eCampus a changé entre-temps. Retirer tous les fichiers se demande par `withdraw`, qui
// dit ce que l'écran annonçait (« tout », ou « fichiers » quand un texte en ligne reste) : un envoi vide par accident n'efface rien. Règles, envoi et vérification : core/deposit.mjs.
import { rt } from '../core/runtime.mjs';
import { DepositError, assignment, readServer, problems, transfer, withdraw, WITHDRAW_CHANGED, checkCopy, transferError, verify, sameNames } from '../core/deposit.mjs';
import { uploadName } from '../core/moodlefile.mjs';
import { fetchFile, uploadDraft } from './net.mjs';

export const maxUploadBytes = () => Number(rt.env.MAX_UPLOAD_MB || 50) * 1048576;
export const tooBig = (maxBytes) => `Dépôt trop gros (${Math.round(maxBytes / 1048576)} Mo au plus sur cette installation).`;

async function readForm(c) {
  let keep = [], base = null, asked = null;
  const added = [];
  try {
    for (const [k, v] of (await c.req.formData()).entries()) {
      // Nom tel qu'eCampus l'enregistrera (Moodle retire apostrophes, deux-points…) : c'est lui qu'on compare après l'envoi.
      if (typeof v !== 'string') { const data = new Uint8Array(await v.arrayBuffer()); added.push({ name: uploadName(v.name), data, size: data.length }); }
      else if (k === 'keep') keep = JSON.parse(v);
      else if (k === 'base') base = JSON.parse(v);
      else if (k === 'withdraw') asked = v;
    }
  } catch { throw new DepositError('formulaire illisible'); }
  if (!Array.isArray(keep) || (base && !Array.isArray(base))) throw new DepositError('formulaire illisible');
  return { keep, base, added, asked };
}

export async function deposit(id, c) {
  const a = await assignment(id);
  const max = maxUploadBytes();
  if (Number(c.req.header('content-length') || 0) > max) throw new DepositError(tooBig(max), 413);
  const { keep, base, added, asked } = await readForm(c);
  if (added.reduce((n, f) => n + f.size, 0) > max) throw new DepositError(tooBig(max), 413);

  const server = await readServer(id), { locked, files } = server;
  if (locked) throw new DepositError('Le dépôt est verrouillé sur eCampus.', 403);
  if (base && !sameNames(base, files.map((f) => f.name))) {
    throw new DepositError('Le dépôt a changé sur eCampus depuis ton dernier affichage. Recharge le devoir avant de continuer.', 409, { conflict: true });
  }
  const kept = files.filter((f) => keep.includes(f.name));
  if (kept.length !== keep.length) throw new DepositError('Un fichier à conserver est introuvable sur eCampus.');
  const final = [...kept, ...added].map((f) => f.name);
  const wrong = problems(a, final, added, server);
  if (wrong.length) throw new DepositError(wrong.join(' '));
  if (!asked !== final.length > 0) throw new DepositError(asked ? 'Retrait demandé avec des fichiers à garder ou à déposer.' : 'Le dépôt ne peut pas être vide.');
  if (asked) {
    if (!base) throw new DepositError('formulaire illisible');
    if (asked !== (server.keepsText ? 'fichiers' : 'tout')) throw new DepositError(WITHDRAW_CHANGED, 409, { conflict: true });
    return withdraw(a, server);
  }
  try {
    await transfer(a, {
      kept, added,
      copyKept: async (f, itemid) => {
        const data = await (await fetchFile(f.url)).arrayBuffer();
        checkCopy(f, data.byteLength);
        return uploadDraft(itemid, f.name, data);
      },
      sendNew: (f, itemid) => uploadDraft(itemid, f.name, f.data),
    });
  } catch (e) { throw transferError(e); }
  return verify(id, final);
}

// Avant de confirmer un retrait : eCampus relu, pour annoncer ce qui va vraiment se passer. Rien n'est envoyé.
export async function checkWithdraw(id) {
  const a = await assignment(id);
  const server = await readServer(id);
  return { server: server.files.map((f) => f.name), keepsText: server.keepsText, graded: server.graded, problems: server.locked ? ['Le dépôt est verrouillé sur eCampus.'] : problems(a, [], [], server) };
}
