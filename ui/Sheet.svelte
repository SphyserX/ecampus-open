<script>
  // Feuille modale en bas d'écran (dialogue natif : focus piégé, Échap, fond inerte).
  // La poignée suit le doigt 1:1 ; au lâcher, l'élan projeté décide : fermer, ou revenir en place depuis la position courante.
  // onclosed : feuille fermée pour de bon ; avant, le dialogue garde le focus.
  let { open = false, title = '', wide = false, onclose, onclosed, children } = $props();
  let el = $state();
  let body = $state();
  let anim = null;
  $effect(() => {
    if (!el) return;
    if (open && el.classList.contains('closing')) reopen();
    else if (open && !el.open) { el.classList.remove('closing'); el.showModal(); body?.style.removeProperty('transform'); body?.focus({ preventScroll: true }); }
    else if (!open && el.open) dismiss();
  });

  // Rouverte pendant sa sortie : l'animation s'arrête et la feuille reste affichée.
  function reopen() {
    anim?.cancel(); anim = null;
    el.classList.remove('closing');
    body.style.transition = ''; body.style.removeProperty('transform');
  }

  // Sortie par le chemin d'entrée, depuis la position affichée (doigt lâché en cours de route compris).
  function dismiss() {
    if (el.classList.contains('closing')) return;
    el.classList.add('closing');
    const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
    const wide = matchMedia('(min-width: 861px)').matches;
    const from = getComputedStyle(body).transform;
    const frames = reduce ? [{ opacity: 1 }, { opacity: 0 }]
      : wide ? [{ opacity: 1, transform: 'none' }, { opacity: 0, transform: 'translateY(12px) scale(.98)' }]
      : [{ transform: from === 'none' ? 'translateY(0)' : from }, { transform: 'translateY(100%)' }];
    // Les navigateurs anciens n'ont ni Animation.finished ni getAnimations : la fin passe par onfinish.
    const done = () => {
      a?.cancel(); anim = null;
      el.close();
      el.classList.remove('closing');
      body.style.transition = ''; body.style.removeProperty('transform');
      onclosed?.();
    };
    body.style.transition = 'none';
    const a = body.animate?.(frames, { duration: reduce ? 160 : wide ? 180 : 260, easing: 'cubic-bezier(.4, 0, 1, 1)', fill: 'forwards' });
    anim = a ?? null;
    if (a) a.onfinish = done; else done();
  }

  // Filet sous le titre dès que le contenu passe dessous.
  let scrolled = $state(false);

  // touchmove non passif : sans lui, Chrome lance un défilement au lâcher d'un tirage rapide, et l'appui suivant
  // (pendant ~2 s) sert seulement à arrêter ce lancer au lieu de cliquer.
  let head = $state();
  $effect(() => {
    const h = head;
    if (!h) return;
    const stop = (e) => e.cancelable && e.preventDefault();
    h.addEventListener('touchmove', stop, { passive: false });
    return () => h.removeEventListener('touchmove', stop);
  });

  let drag = null;
  function down(e) {
    if (e.button) return;
    drag = { y0: e.clientY, y: 0, hist: [[e.timeStamp, e.clientY]], id: e.pointerId };
    e.currentTarget.setPointerCapture(e.pointerId);
    body.style.transition = 'none';
  }
  function move(e) {
    if (!drag || e.pointerId !== drag.id) return;
    const dy = e.clientY - drag.y0;
    // Vers le haut, résistance progressive au lieu d'un arrêt sec.
    drag.y = dy > 0 ? dy : -(-dy * 40) / (40 + -dy);
    drag.hist.push([e.timeStamp, e.clientY]); if (drag.hist.length > 5) drag.hist.shift();
    body.style.transform = `translateY(${drag.y}px)`;
  }
  function up(e) {
    if (!drag || e.pointerId !== drag.id) return;
    const [t0, y0] = drag.hist[0], [t1, y1] = drag.hist[drag.hist.length - 1];
    const v = t1 > t0 ? ((y1 - y0) / (t1 - t0)) * 1000 : 0; // px/s
    const projected = drag.y + (v / 1000) * 0.998 / (1 - 0.998);
    const h = body.offsetHeight;
    body.style.transition = '';
    if (drag.y > 8 && projected > h * 0.35) onclose?.();
    else body.style.transform = '';
    drag = null;
  }
</script>

<dialog bind:this={el} class="sheet" class:wide aria-label={title || undefined} onclose={() => onclose?.()} oncancel={(e) => { e.preventDefault(); onclose?.(); }} onclick={(e) => e.target === el && onclose?.()}>
  <div class="sheet-body" tabindex="-1" bind:this={body} onscroll={() => (scrolled = body.scrollTop > 0)}>
    <div class="sheet-head" role="presentation" bind:this={head} class:scrolled onpointerdown={down} onpointermove={move} onpointerup={up} onpointercancel={up}>
      <div class="grab" aria-hidden="true"></div>
      {#if title}<div class="sheet-title"><h2>{title}</h2><button class="tbtn" onclick={() => onclose?.()} onpointerdown={(e) => e.stopPropagation()}>Fermer</button></div>{/if}
    </div>
    {@render children?.()}
  </div>
</dialog>
