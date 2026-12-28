// Tirer vers le bas en haut de liste pour actualiser (action Svelte). Le conteneur renvoie la distance via --pull.
export function pull(node, { onrefresh, indicator }) {
  let y0 = null, dy = 0;
  const start = (e) => { if (node.scrollTop <= 0) { y0 = e.touches[0].clientY; dy = 0; } };
  const move = (e) => {
    if (y0 === null) return;
    dy = Math.max(0, (e.touches[0].clientY - y0) * 0.5);
    if (dy > 0 && node.scrollTop <= 0) { indicator?.(Math.min(dy, 90)); if (e.cancelable && dy > 8) e.preventDefault(); } else indicator?.(0);
  };
  const end = () => { if (y0 === null) return; const fire = dy > 64; y0 = null; indicator?.(0); if (fire) { navigator.vibrate?.(8); onrefresh(); } };
  node.addEventListener('touchstart', start, { passive: true });
  node.addEventListener('touchmove', move, { passive: false });
  node.addEventListener('touchend', end);
  node.addEventListener('touchcancel', end);
  return { destroy() { node.removeEventListener('touchstart', start); node.removeEventListener('touchmove', move); node.removeEventListener('touchend', end); node.removeEventListener('touchcancel', end); } };
}
