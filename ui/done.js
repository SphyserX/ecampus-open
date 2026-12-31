// « Marquer comme fait » ou annuler (core/done.mjs). kind : 'assign' (numéro du devoir) ou 'quiz' (ref du test). Rend false en cas d'échec.
export async function setDone(kind, ref, done) {
  const r = await fetch(`/api/done/${kind}/${ref}`, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ done }) }).catch(() => null);
  return !!r?.ok;
}
