<script>
  import Icon from './Icon.svelte';
  import { app } from './store.svelte.js';

  // Une version écartée ne revient pas ; une version encore plus récente réaffiche le bandeau.
  const KEY = 'update-dismissed';
  const read = () => { try { return localStorage.getItem(KEY); } catch { return null; } };
  let dismissed = $state(read());
  // Masquer dans un onglet ou une fenêtre de l'appli masque aussi dans les autres.
  $effect(() => {
    const on = (e) => { if (e.key === KEY) dismissed = e.newValue; };
    addEventListener('storage', on);
    return () => removeEventListener('storage', on);
  });
  const u = $derived(app.data?.update ?? null);
  const repo = $derived(u?.url.match(/^https:\/\/github\.com\/[^/]+\/[^/]+/)?.[0] ?? null);
  const show = $derived(!!u && !!repo && dismissed !== u.latest);
  function close() {
    dismissed = u.latest;
    try { localStorage.setItem(KEY, u.latest); } catch { /* stockage refusé : le bandeau reviendra */ }
  }
</script>

{#if show}
  <div class="banner info update" role="status">
    <span>La version <b>{u.latest}</b> est disponible (tu as la {u.current}).</span>
    <a href={u.url} target="_blank" rel="noopener noreferrer">Nouveautés</a>
    <a href="{repo}#mettre-à-jour-sauvegarder-désinstaller" target="_blank" rel="noopener noreferrer">Comment mettre à jour</a>
    <button class="iconbtn" aria-label="Masquer cette mise à jour" onclick={close}><Icon name="x" /></button>
  </div>
{/if}
