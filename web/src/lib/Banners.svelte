<script>
  // Bandeaux de l'accueil : messages de l'auteur, mise à jour de l'installation, serveur injoignable, token expiré ou synchro en échec.
  import MessagesBanner from '../../../ui/MessagesBanner.svelte';
  import UpdateBanner from './UpdateBanner.svelte';
  import { app, ui } from './store.svelte.js';

  const tokenExpired = $derived(/invalidtoken/.test(app.data?.sync.error ?? ''));
</script>

<MessagesBanner />
<UpdateBanner />
{#if app.offline}<p class="banner">Serveur injoignable : données du dernier chargement.</p>{/if}
{#if tokenExpired}
  <div class="banner err">Le token eCampus a expiré : les données ne se mettent plus à jour. <button class="btn sm" onclick={() => (ui.token = true)}>Me reconnecter</button></div>
{:else if app.data?.sync.error}
  <p class="banner err">Synchronisation en échec : {app.data.sync.error}</p>
{/if}
