// Retirer tous les fichiers d'un devoir, sur le web et Android. keepsText : un texte en ligne est aussi rendu, et le reste.
export const withdrawLabel = (keepsText) => (keepsText ? 'Retirer mes fichiers' : 'Retirer mon dépôt');
export const withdrawDone = (keepsText) => (keepsText ? "Tes fichiers sont retirés d'eCampus." : "Ton dépôt est retiré d'eCampus.");

// Confirmation : ce que devient le devoir. draft : brouillon pas encore soumis ; graded : déjà noté ; duedate et now en secondes.
export function withdrawNotes({ keepsText = false, draft = false, graded = false, duedate = null, now = Date.now() / 1000 }) {
  const late = duedate && duedate < now, out = [];
  if (draft) out.push(`Tous les fichiers de ton brouillon seront supprimés d'eCampus.${keepsText ? ' Ton texte en ligne y reste.' : ''}`);
  else if (keepsText) out.push(`Tous tes fichiers seront supprimés d'eCampus. Ton texte en ligne y reste : le devoir reste rendu${late ? ", mais daté d'aujourd'hui, donc en retard" : ''}.`);
  else if (graded) out.push("Tous tes fichiers seront supprimés d'eCampus.");
  else out.push("Tous tes fichiers seront supprimés d'eCampus et le devoir ne comptera plus comme rendu.");
  if (graded) out.push("Ce devoir est déjà noté : demande d'abord à ton prof.");
  out.push("Vérifie d'abord que tu as une copie de tes fichiers.");
  if (late && !keepsText) out.push("L'échéance est passée : un nouveau dépôt sera en retard.");
  return out.join(' ');
}
