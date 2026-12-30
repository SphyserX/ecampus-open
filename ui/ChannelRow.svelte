<script>
  // Ligne « Canal de mise à jour » des Réglages.
  import { CHANNELS, channelHint } from './channel.js';

  let { value, version, disabled = false, onchange } = $props();
</script>

<div class="setrow">
  <span class="lb">Canal de mise à jour<span class="hint" id="canal-aide">{channelHint(value, version)}</span></span>
  <!-- aria-disabled plutôt que disabled : le bouton touché garde le focus pendant la recherche. -->
  <div class="seg" class:busy={disabled} role="group" aria-label="Canal de mise à jour" aria-describedby="canal-aide" style="--n:{CHANNELS.length}; --i:{Math.max(0, CHANNELS.findIndex(([k]) => k === value))}">
    {#each CHANNELS as [k, label]}<button aria-pressed={value === k} aria-disabled={disabled} onclick={() => { if (!disabled && value !== k) onchange(k); }}>{label}</button>{/each}
  </div>
</div>

<style>
  /* Une recherche dure peu : l'atténuation n'apparaît que si l'attente se prolonge (téléchargement). */
  .seg { transition: opacity .2s ease; }
  .seg.busy { opacity: .5; transition-delay: .4s; }
</style>
