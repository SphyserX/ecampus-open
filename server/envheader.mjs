// Le Worker (qui reçoit toujours les variables et secrets à jour) les transmet à chaque requête au Durable Object, qui lui ne
// les lit qu'une fois à sa création : sans cela, un secret changé après le premier accès (nouveau APP_PASSWORD) ne serait pas
// pris en compte tant que l'objet reste en mémoire. Elles voyagent en argument d'un appel RPC, pas dans un en-tête : les en-têtes d'une
// requête sont journalisés.
// Après une mise à jour, l'objet peut garder l'ancien code quelques minutes (Cloudflare diffère son remplacement), et l'ancien Worker
// peut joindre un objet neuf : l'objet garde donc toujours une méthode fetch, et l'absence de sync n'arrête pas la requête (l'objet
// répond avec les variables qu'il a). `getStub` rend un stub neuf : une erreur peut rendre le précédent inutilisable.
// Jusqu'à la 1.4.1, l'objet lisait ses variables dans l'en-tête x-ecampus-env : celui qu'un client enverrait est toujours retiré.
export async function forward(getStub, request, vars) {
  try { await getStub().sync(vars); } catch { /* objet resté sur une version sans sync */ }
  const headers = new Headers(request.headers);
  headers.delete('x-ecampus-env');
  return getStub().fetch(new Request(request, { headers }));
}

// Met `target` à l'image de `fresh` (clés supprimées comprises), en place : d'autres modules en gardent la référence.
export function syncEnv(target, fresh) {
  for (const k of Object.keys(target)) if (typeof target[k] === 'string' && !(k in fresh)) delete target[k];
  for (const [k, v] of Object.entries(fresh)) if (typeof v === 'string') target[k] = v;
}
