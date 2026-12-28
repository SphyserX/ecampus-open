// Contexte partagé par le cœur : configuration, base et ports propres à la plateforme. L'entrée (Node, Worker, appli Android,
// tests) le remplit avant tout le reste, par server/runtime.mjs (web) ou mobile/local/runtime.mjs (mobile). Une différence
// entre les deux versions passe par un port ou une option d'ici, jamais par une copie d'un module du cœur.
export const rt = {
  env: {},
  // Base asynchrone (db.mjs), et sur le web la même base en accès direct et synchrone : { prepare, exec, tx }.
  db: null,
  sql: null,
};
