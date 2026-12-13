// Le Worker (qui reçoit toujours les variables et secrets à jour) les transmet à chaque requête au Durable Object, qui lui ne
// les lit qu'une fois à sa création : sans cela, un secret changé après le premier accès (nouveau APP_PASSWORD) ne serait pas
// pris en compte tant que l'objet reste en mémoire. Transport interne Worker vers objet uniquement : le Worker écrase l'en-tête
// reçu du client, qui ne peut donc pas le forger.
export const ENV_HEADER = 'x-ecampus-env';

export function encodeEnv(vars) {
  const bytes = new TextEncoder().encode(JSON.stringify(vars));
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s);
}

export function decodeEnv(raw) {
  try {
    const bin = atob(raw);
    const vars = JSON.parse(new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0))));
    return vars && typeof vars === 'object' && !Array.isArray(vars) ? vars : null;
  } catch { return null; }
}

// Met `target` à l'image de `fresh` (clés supprimées comprises), en place : d'autres modules en gardent la référence.
export function syncEnv(target, fresh) {
  for (const k of Object.keys(target)) if (typeof target[k] === 'string' && !(k in fresh)) delete target[k];
  for (const [k, v] of Object.entries(fresh)) if (typeof v === 'string') target[k] = v;
}
