// Ce que l'appli Android fournit aux écrans partagés (ui/, alias « $plateforme » de vite.config.js).
import { ui } from './lib/store.svelte.js';

export { app, ui, loadOverview, startSync, syncShown } from './lib/store.svelte.js';
// Bandeaux de l'accueil, dépôt d'un devoir, fichiers d'un cours gardés hors ligne.
export { default as Banners } from './lib/Banners.svelte';
export { default as Deposit } from './lib/Deposit.svelte';
export { default as FichiersCours } from './lib/CourseFiles.svelte';
// Miniature d'une image : la copie du téléphone, si elle existe.
export const vignette = (f) => f.local;
// Accueil : la carte du prochain cours passe avant celle du devoir.
export const coursEnPremier = true;
// Premier onglet : son grand titre et son nom dans la barre.
export const titreAccueil = 'Accueil';
// Agenda replié à l'ouverture.
export const agendaDeplie = () => false;
export const activerNotes = () => { ui.keep = true; ui.token = true; };
export const textes = {
  synchroEnEchec: 'hors ligne',
  notesInactives: "Le site des notes (IUT de Vélizy) demande de se reconnecter à chaque fois : l'appli doit donc garder tes identifiants. Elle lit alors ton bulletin, le garde hors ligne et te prévient à chaque nouvelle note.",
};
