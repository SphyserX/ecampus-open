<script>
  // Ligne « Canal de mise à jour » des Réglages.
  import { CHANNELS, channelHint } from './channel.js';

  let { value, version, disabled = false, onchange } = $props();
</script>

<div class="setrow">
  <span class="lb">Canal de mise à jour<span class="hint" id="canal-aide">{channelHint(value, version)}</span></span>
  <div class="seg" role="group" aria-label="Canal de mise à jour" aria-describedby="canal-aide" style="--n:{CHANNELS.length}; --i:{Math.max(0, CHANNELS.findIndex(([k]) => k === value))}">
    {#each CHANNELS as [k, label]}<button aria-pressed={value === k} {disabled} onclick={() => { if (value !== k) onchange(k); }}>{label}</button>{/each}
  </div>
</div>
