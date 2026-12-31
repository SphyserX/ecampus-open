// Recherche à l'écran, sans accents ni casse : sans dépendance, l'index vient de core/search.mjs.

export const fold = (s) => String(s ?? '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/œ/g, 'oe').replace(/æ/g, 'ae').replace(/’/g, "'");
export const wordsOf = (query) => fold(query).split(/\s+/).filter(Boolean);
// Tous les mots, dans n'importe quel ordre.
export const hasAll = (words, haystack) => words.every((w) => haystack.includes(w));

const TYPES = [['file', 'Fichiers'], ['link', 'Liens'], ['section', 'Sections'], ['ann', 'Annonces']];
// Textes pliés une fois par index, pas à chaque frappe.
const folded = new WeakMap();
function prepare(items) {
  let out = folded.get(items);
  if (!out) folded.set(items, (out = items.map((item) => ({ item, own: fold(`${item.name} ${item.also ?? ''}`), all: fold(`${item.name} ${item.also ?? ''} ${item.context ?? ''}`) }))));
  return out;
}

// Résultats groupés par type, `limit` au plus par type (`total` : combien correspondent). Les éléments dont le nom porte tous les
// mots passent devant ceux trouvés par leur cours, leur section ou leur texte. Deux caractères au moins.
export function searchItems(items, query, { course = 0, limit = 6 } = {}) {
  const words = wordsOf(query);
  if (words.join('').length < 2) return [];
  const hits = prepare(items).filter((x) => (!course || x.item.courseId === course) && hasAll(words, x.all));
  return TYPES.map(([type, label]) => {
    const of = hits.filter((x) => x.item.type === type);
    const sorted = [...of.filter((x) => hasAll(words, x.own)), ...of.filter((x) => !hasAll(words, x.own))];
    return { type, label, total: of.length, rows: sorted.slice(0, limit).map((x) => x.item) };
  }).filter((g) => g.total);
}
