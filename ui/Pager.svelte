<script>
  // Pages côte à côte qu'on fait glisser (défilement horizontal avec accroche) : comme les onglets d'une application native.
  let { index, onchange, progress = $bindable(0), children } = $props();
  let el = $state();

  $effect(() => {
    if (!el) return;
    const target = index * el.clientWidth;
    if (Math.abs(el.scrollLeft - target) < 2) return;
    // Changement venu d'un onglet ou de l'historique : saut direct. Le glissement n'existe qu'au doigt.
    el.scrollTo({ left: target, behavior: 'instant' });
  });

  // Fin du glissement : la page la plus proche devient la page courante.
  const onscrollend = () => {
    const i = Math.round(el.scrollLeft / el.clientWidth);
    if (i !== index) { navigator.vibrate?.(6); onchange(i); }
  };
  // scrollend n'existe qu'à partir de Chrome 114 (WebView pas à jour) : fin du glissement après 150 ms sans défilement.
  const hasScrollEnd = 'onscrollend' in window;
  let idle = null;
  const onscroll = () => {
    progress = el.scrollLeft / el.clientWidth;
    if (!hasScrollEnd) { clearTimeout(idle); idle = setTimeout(onscrollend, 150); }
  };
</script>

<div class="pager" bind:this={el} {onscroll} {onscrollend}>{@render children?.()}</div>
