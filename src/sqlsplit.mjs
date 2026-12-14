// Découpe d'un texte SQL en instructions, comme le Durable Object les exécute : une à la fois,
// lignes commençant par « -- » retirées, coupure sur « ; » suivi d'un retour à la ligne ou de la fin.
export const hasLineComment = (q) => q.split('\n').some((l) => /^\s*--/.test(l));
export const statementsOf = (q) => q.split('\n').filter((l) => !/^\s*--/.test(l)).join('\n').split(/;\s*(?:\n|$)/).filter((s) => s.trim());
