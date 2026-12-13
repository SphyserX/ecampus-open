<script>
  // Feuille modale en bas d'écran (dialogue natif : focus piégé, Échap, fond inerte).
  let { open = false, title = '', onclose, children } = $props();
  let el = $state();
  $effect(() => {
    if (!el) return;
    if (open && !el.open) el.showModal();
    else if (!open && el.open) el.close();
  });
</script>

<dialog bind:this={el} class="sheet" aria-label={title || undefined} onclose={() => onclose?.()} onclick={(e) => e.target === el && onclose?.()}>
  <div class="sheet-body">
    <div class="grab" aria-hidden="true"></div>
    {#if title}<h2>{title}</h2>{/if}
    {@render children?.()}
  </div>
</dialog>
