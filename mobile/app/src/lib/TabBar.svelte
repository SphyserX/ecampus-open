<script>
  import Icon from './Icon.svelte';
  import { go } from './nav.svelte.js';
  import { app } from './store.svelte.js';
  let { tabs, view, late = 0, progress = 0 } = $props();
  const current = $derived(Math.round(progress));
</script>

<nav class="tabbar" aria-label="Navigation principale" style="--n:{tabs.length}">
  {#each tabs as n, i}
    <button class="tab" aria-current={view === n.key ? 'page' : undefined} class:near={current === i} onclick={() => (view === n.key ? document.querySelector('.pg[data-on=true] .screen, .pg[data-on=true] .pane-list')?.scrollTo({ top: 0, behavior: 'smooth' }) : go(n.href, { replace: true }))}>
      <span class="pill"><Icon name={current === i ? `${n.icon}-f` : n.icon} /></span>
      {n.label}
      {#if n.key === 'todo' && late}<span class="badge" aria-label={`${late} en retard`}>{late}</span>{/if}
      {#if n.key === 'grades' && app.data?.setup?.notesNew}<span class="badge new" aria-label={`${app.data.setup.notesNew} nouvelle${app.data.setup.notesNew > 1 ? 's' : ''} note${app.data.setup.notesNew > 1 ? 's' : ''}`}>{app.data.setup.notesNew}</span>{/if}
    </button>
  {/each}
</nav>
