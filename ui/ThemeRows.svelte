<script>
  // Groupe « Affichage » des Réglages : thème de couleurs (aperçu et nom) et mode clair ou sombre.
  import Icon from './Icon.svelte';
  import { PALETTES, MODES } from './palettes.js';
  import { theme, setTheme, setPalette } from './theme.svelte.js';
</script>

<div class="setgroup">
  <span class="lb" id="theme-nom">Thème</span>
  <div class="themes" role="radiogroup" aria-labelledby="theme-nom">
    {#each PALETTES as p}
      <label class="theme">
        <input type="radio" name="palette" value={p.id} checked={theme.palette === p.id} onchange={() => setPalette(p.id)} />
        <!-- L'aperçu prend les couleurs de son thème par data-palette, dans le mode en cours. -->
        <span class="swatch" data-palette={p.id} aria-hidden="true"><span class="mini"><i></i><i></i></span><span class="tick"><Icon name="check" /></span></span>
        <span class="nm">{p.name}</span>
      </label>
    {/each}
  </div>
</div>
<div class="setgroup">
  <span class="lb">Mode</span>
  <div class="seg wide" role="group" aria-label="Mode" style="--n:{MODES.length}; --i:{Math.max(0, MODES.findIndex(([k]) => k === theme.pref))}">
    {#each MODES as [k, label]}<button aria-pressed={theme.pref === k} onclick={() => setTheme(k)}>{label}</button>{/each}
  </div>
</div>

<style>
  .themes { display: grid; grid-template-columns: repeat(5, minmax(0, 1fr)); gap: 8px; margin-top: 12px; }
  /* 320 px : cinq colonnes couperaient les noms. */
  @media (max-width: 359px) { .themes { grid-template-columns: repeat(3, minmax(0, 1fr)); } }
  .theme { position: relative; display: flex; flex-direction: column; align-items: center; min-width: 0; cursor: pointer; }
  /* Le bouton radio couvre la vignette : touche, clavier (flèches) et lecteur d'écran sont ceux du navigateur. */
  input { position: absolute; top: 0; right: 0; bottom: 0; left: 0; width: 100%; height: 100%; margin: 0; opacity: 0; cursor: pointer; z-index: 1; }
  .swatch { position: relative; display: block; width: 100%; height: 52px; border-radius: 12px; background: var(--bg); box-shadow: inset 0 0 0 1px var(--line2); transition: transform .2s var(--spring); }
  .mini { position: absolute; top: 9px; left: 8px; right: 8px; bottom: 9px; border-radius: 6px; background: var(--surf); }
  .mini i { position: absolute; left: 6px; right: 6px; height: 5px; border-radius: 999px; }
  .mini i:first-child { top: 7px; right: 14px; background: var(--tx); }
  .mini i:last-child { bottom: 7px; background: var(--pri); }
  .tick { position: absolute; top: -6px; right: -4px; width: 20px; height: 20px; border-radius: 50%; display: none; place-items: center; background: var(--pri); color: var(--onpri); }
  .tick :global(svg) { width: 14px; height: 14px; stroke-width: 2.6; }
  .nm { max-width: 100%; margin-top: 6px; font-size: 13px; font-weight: 550; line-height: 1.3; text-align: center; overflow-wrap: anywhere; }
  input:checked ~ .swatch { box-shadow: inset 0 0 0 2px var(--pri); }
  input:checked ~ .swatch .tick { display: grid; }
  input:checked ~ .nm { font-weight: 750; }
  input:focus-visible ~ .swatch { outline: 2px solid var(--ac); outline-offset: 3px; }
  input:active ~ .swatch { transform: scale(.96); }
</style>
