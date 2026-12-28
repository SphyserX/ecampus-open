// Jetons de groupe dans un intitulé : « Groupe B1 », « TP2 - A1 », « groupe FI1 - B1 », « RT1-FI-B1 » donnent B1, A1, B1, B1.
// Une lettre A à D suivie d'un chiffre, isolée (début, espace, tiret ou parenthèse avant ; fin, espace, tiret ou parenthèse après).
export function groupTokens(s) {
  const out = new Set();
  for (const m of (s ?? '').matchAll(/(?:^|[\s(-])([A-D])\s?(\d)(?=$|[\s)\-,;:])/gi)) out.add(`${m[1]}${m[2]}`.toUpperCase());
  return out;
}

// Un devoir est à moi s'il ne vise aucun groupe, ou si l'un des groupes cités est le mien.
export function isMine(name, myGroups) {
  const t = groupTokens(name);
  return t.size === 0 || [...t].some((g) => myGroups.has(g));
}

// Groupes de l'étudiant, toutes matières confondues.
export async function myGroups(db) {
  return new Set((await db.all('SELECT groups_json FROM courses')).flatMap((r) => JSON.parse(r.groups_json)));
}
