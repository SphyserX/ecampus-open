<script>
  // Pastille d'un document : couleur et lettre selon le type, miniature pour les images.
  import Icon from './Icon.svelte';
  import { fileType } from './format.js';
  let { name, url = null } = $props();
  const t = $derived(fileType(name));
</script>

{#if t.key === 'img' && url}
  <span class="ico thumb"><img src={url} alt="" loading="lazy" decoding="async" /></span>
{:else if t.key}
  <span class="ico ft" class:one={t.label.length === 1} style="--ft: var(--ft-{t.key})" aria-hidden="true">{t.label}</span>
{:else}
  <span class="ico"><Icon name="file" /></span>
{/if}
