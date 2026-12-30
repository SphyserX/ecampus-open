// Identifiant d'une tâche personnelle : tiré par l'écran à l'ouverture de la feuille, gardé dans les exports.
export const newUid = () => [...globalThis.crypto.getRandomValues(new Uint8Array(12))].map((b) => b.toString(16).padStart(2, '0')).join('');
