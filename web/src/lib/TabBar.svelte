<script>
  import Icon from './Icon.svelte';
  import { NAV, go } from './nav.svelte.js';
  let { view, late = 0, progress = 0 } = $props();
  const current = $derived(Math.round(progress));
</script>

<nav class="tabbar" aria-label="Navigation principale" style="--p:{progress}">
  <span class="slider" aria-hidden="true"><span class="blob"></span></span>
  {#each NAV as n, i}
    <button class="tab" aria-current={view === n.key ? 'page' : undefined} class:near={current === i} onclick={() => (view === n.key ? document.querySelector('.pg[data-on=true] .screen, .pg[data-on=true] .pane-list')?.scrollTo({ top: 0, behavior: 'smooth' }) : go(n.href, { replace: true }))}>
      <span class="pill"><Icon name={n.icon} /></span>
      {n.label}
      {#if n.key === 'todo' && late}<span class="badge" aria-label={`${late} en retard`}>{late}</span>{/if}
    </button>
  {/each}
</nav>
