// Ce que la version web fournit aux écrans partagés (ui/, alias « $plateforme » de vite.config.js).
import { ui } from './lib/store.svelte.js';

export { app, ui, loadOverview, startSync, syncShown } from './lib/store.svelte.js';
// Bandeaux de l'accueil, dépôt d'un devoir. Pas de copie des fichiers de cours : le navigateur garde ceux qu'on a ouverts.
export { default as Banners } from './lib/Banners.svelte';
export { default as Deposit } from './lib/Deposit.svelte';
export const FichiersCours = null;
// Miniature d'une image : par le relais du serveur.
export const vignette = (f) => f.url;
// Accueil : la carte du devoir passe avant celle du prochain cours.
export const coursEnPremier = false;
// Grand titre du premier onglet.
export const titreAccueil = 'À rendre';
// Agenda déplié sur grand écran.
export const agendaDeplie = () => matchMedia('(min-width: 861px)').matches;
export const activerNotes = () => { ui.notes = true; };
export const textes = {
  synchroEnEchec: 'synchro en échec',
  notesInactives: "Le site des notes (IUT de Vélizy) demande de se reconnecter à chaque fois : ton installation doit donc garder ton identifiant et ton mot de passe, chiffrés. Elle lit alors ton bulletin à chaque synchronisation.",
};
