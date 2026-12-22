<script>
  import Icon from './Icon.svelte';
  import { app, loadOverview } from './store.svelte.js';

  // Messages publiés par l'auteur du projet. Masquer est enregistré sur le serveur : le message ne revient plus.
  let hidden = $state([]);
  const list = $derived((app.data?.messages ?? []).filter((m) => !hidden.includes(m.id)));
  async function close(id) {
    hidden = [...hidden, id];
    try {
      const r = await fetch(`/api/messages/${encodeURIComponent(id)}/dismiss`, { method: 'POST' });
      if (!r.ok) throw new Error(String(r.status));
      await loadOverview();
    } catch { hidden = hidden.filter((x) => x !== id); }
  }
</script>

{#each list as m (m.id)}
  <div class="banner info message" role="status">
    <div class="txt">
      <b>{m.title}</b>
      {#if m.body}<span>{m.body}</span>{/if}
    </div>
    {#if m.link}<a href={m.link} target="_blank" rel="noopener noreferrer">{m.linkLabel || 'Ouvrir'}</a>{/if}
    <button class="iconbtn" aria-label="Masquer ce message" onclick={() => close(m.id)}><Icon name="x" /></button>
  </div>
{/each}
