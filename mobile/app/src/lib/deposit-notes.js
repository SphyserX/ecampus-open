// Noms changés pour eCampus (caractères refusés, doublon) et versions d'eCampus remplacées, après un ajout au dépôt
// préparé : dits tout de suite.
export const depositNotes = (r) => [
  ...(r.renamed ?? []).map((x) => `« ${x.from} » sera envoyé sous le nom « ${x.to} ».`),
  ...(r.replaced ?? []).map((n) => `« ${n} » remplacera la version déjà sur eCampus.`),
];
