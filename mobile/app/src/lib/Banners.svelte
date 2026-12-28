<script>
  // Bandeaux de l'accueil : messages de l'auteur, mise à jour de l'appli, session expirée ou synchro en échec.
  import MessagesBanner from '../../../../ui/MessagesBanner.svelte';
  import { app, ui, syncShown } from './store.svelte.js';
  import { update } from './update.svelte.js';

  const tokenExpired = $derived(/invalidtoken/.test(app.data?.sync.error ?? ''));
  const syncing = $derived(syncShown());
</script>

<MessagesBanner />
{#if update.info?.available}
  <div class="banner info">Version {update.info.versionName} de l'appli disponible. <button class="btn sm" onclick={() => (ui.settings = true)}>Voir</button></div>
{/if}
{#if tokenExpired}
  <div class="banner err">Ta session eCampus a expiré. Tes données restent lisibles ici, mais ne se mettent plus à jour. <button class="btn sm" onclick={() => (ui.token = true)}>Me reconnecter</button></div>
{:else if app.data?.sync.error && !syncing}
  <p class="banner">Pas de mise à jour possible pour le moment (réseau ?) : affichage des données enregistrées.</p>
{/if}
