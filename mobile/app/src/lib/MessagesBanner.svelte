<script>
  // Messages de l'auteur de l'appli (annonces.json). Masqué, un message ne revient plus.
  import Icon from './Icon.svelte';
  import { app, loadOverview } from './store.svelte.js';

  let hidden = $state([]);
  const list = $derived((app.data?.messages ?? []).filter((m) => !hidden.includes(m.id)));
  async function close(id) {
    hidden = [...hidden, id];
    await fetch(`/api/messages/${id}/dismiss`, { method: 'POST' }).catch(() => {});
    await loadOverview();
  }
</script>

{#each list as m (m.id)}
  <div class="banner info message" role="status">
    <div class="txt"><b>{m.title}</b>{#if m.body}<span>{m.body}</span>{/if}</div>
    <button class="iconbtn" aria-label="Masquer ce message" onclick={() => close(m.id)}><Icon name="x" /></button>
    {#if m.link}<a href={m.link} target="_blank" rel="noopener noreferrer">{m.linkLabel || 'Ouvrir'}</a>{/if}
  </div>
{/each}
