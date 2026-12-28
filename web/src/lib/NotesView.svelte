<script>
  import { parseNotes } from '../../../server/changelog.mjs';
  // Notes de version en texte structuré : rien n'est interprété comme HTML, seuls les liens https sont cliquables.
  let { text = '' } = $props();
  const blocks = $derived(parseNotes(text));
</script>

{#snippet line(parts)}{#each parts as p}{#if p.href}<a href={p.href} target="_blank" rel="noopener noreferrer">{p.t}</a>{:else if p.b}<b>{p.t}</b>{:else}{p.t}{/if}{/each}{/snippet}

<div class="notes-view">
  {#each blocks as b}
    {#if b.type === 'h'}<h3>{@render line(b.text)}</h3>
    {:else if b.type === 'ul'}<ul>{#each b.items as it}<li>{@render line(it)}</li>{/each}</ul>
    {:else}<p>{@render line(b.text)}</p>{/if}
  {/each}
</div>
