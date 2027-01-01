// Retirer tous les fichiers d'un devoir : libellé du bouton. Avec un texte en ligne, le dépôt reste rendu.
export const withdrawLabel = (keepsText) => (keepsText ? 'Retirer mes fichiers' : 'Retirer mon dépôt');

// Confirmation du retrait de tous les fichiers d'un devoir, sur le web et Android : ce que devient le devoir.
// keepsText : un texte en ligne est aussi rendu ; draft : brouillon pas encore soumis ; duedate et now en secondes.
export function withdrawNotes({ keepsText = false, draft = false, duedate = null, now = Date.now() / 1000 }) {
  const out = [draft ? "Tous les fichiers de ton brouillon seront supprimés d'eCampus." : "Tous tes fichiers seront supprimés d'eCampus."];
  if (keepsText) out.push('Ton texte en ligne y reste.');
  else if (!draft) out.push('Le devoir repassera en «\u00a0non rendu\u00a0».');
  out.push("Vérifie d'abord que tu as une copie de tes fichiers.");
  if (duedate && duedate < now) out.push("L'échéance est passée : un nouveau dépôt sera en retard.");
  return out.join(' ');
}
