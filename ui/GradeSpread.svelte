<script>
  // Répartition des notes de la promo à une évaluation : histogramme lu à la demande, une barre par point, la tienne en bleu.
  import { tick } from 'svelte';

  // `rev` change quand les chiffres de l'évaluation changent dans le bulletin : la répartition affichée est alors relue.
  let { id, note = null, rev = '' } = $props();

  let data = $state(null);
  let error = $state('');
  let busy = $state(false);
  let open = $state(false);
  let picked = $state(null);
  let got = $state(null);
  let box = $state();
  let button = $state();

  // Tranche d'un point où tombe la note ; 20 va dans la dernière, comme dans core/scodoc.mjs.
  const mine = $derived(note == null ? null : Math.min(19, Math.floor(note)));
  const top = $derived(data?.counts ? Math.max(...data.counts) : 1);
  const most = $derived(data?.counts ? data.counts.indexOf(top) : 0);
  const shown = $derived(picked ?? mine ?? most);
  const range = (i) => `entre ${i} et ${i + 1}`;
  const OFFLINE = 'Répartition indisponible sans connexion.'; // 503 : réponse du service worker hors ligne
  const count = (n) => (n === 0 ? 'Aucune note' : n === 1 ? '1 note' : `${n} notes`);
  // Bulletin rangé avant la dernière note : la tranche peut être vide, elle n'est alors pas dite « la tienne ».
  const own = (i) => (i !== mine || !data.counts[i] ? '' : data.counts[i] === 1 ? ', la tienne' : ', dont la tienne');
  const text = (i) => `${count(data.counts[i])} ${range(i)}${own(i)}`;

  async function load() {
    if (busy) return;
    busy = true; error = '';
    const asked = rev;
    try {
      const r = await fetch(`/api/grades/spread/${id}`);
      const j = await r.json().catch(() => ({}));
      if (r.ok) data = j;
      else error = r.status === 503 ? OFFLINE : j.error ?? 'Répartition indisponible.';
    } catch { error = OFFLINE; } finally { got = asked; busy = false; }
  }
  $effect(() => { if (open && got !== rev && !busy) load(); });

  // Le bouton touché disparaît : le focus suit, vers le panneau à l'ouverture, vers le bouton à la fermeture.
  async function show() { open = true; await tick(); box?.focus({ preventScroll: true }); }
  async function retry() { load(); await tick(); box?.focus({ preventScroll: true }); }
  async function hide() { open = false; picked = null; await tick(); button?.focus({ preventScroll: true }); }

  const at = (e) => {
    const box = e.currentTarget.getBoundingClientRect();
    return Math.max(0, Math.min(19, Math.floor(((e.clientX - box.left) / box.width) * 20)));
  };
  const KEYS = { ArrowLeft: -1, ArrowDown: -1, ArrowRight: 1, ArrowUp: 1, PageDown: -5, PageUp: 5, Home: -20, End: 20 };
  function key(e) {
    if (!KEYS[e.key]) return;
    e.preventDefault();
    picked = Math.max(0, Math.min(19, shown + KEYS[e.key]));
  }
</script>

{#if !open}
  <button class="btn gsee" bind:this={button} onclick={show}>Voir la répartition</button>
{:else}
  <div class="gspread" bind:this={box} tabindex="-1" role="group" aria-label="Répartition des notes de la promo">
    {#if error}
      <p class="gread none" role="status">{error}</p>
      <button class="btn gsee" onclick={retry}>Réessayer</button>
    {:else if data?.counts}
      <div class="ghead"><h3>Répartition des {data.total} notes</h3><button class="linkbtn" onclick={hide}>Masquer</button></div>
      <p class="gread">{text(shown)}</p>
      <div class="gplot" role="slider" tabindex="0" aria-label="Répartition des notes, point par point" aria-valuemin="0" aria-valuemax="19" aria-valuenow={shown} aria-valuetext={text(shown)}
        onpointermove={(e) => { if (e.pointerType === 'mouse') picked = at(e); }} onpointerleave={(e) => { if (e.pointerType === 'mouse') picked = null; }}
        onclick={(e) => (picked = at(e))} onkeydown={key}>
        {#each data.counts as n, i (i)}
          <span class="gcol" class:mine={i === mine} class:on={i === shown}><i style:height="{(n / top) * 100}%">{#if i === mine}<b>Toi</b>{/if}</i></span>
        {/each}
      </div>
      <div class="gaxis" aria-hidden="true">{#each [0, 5, 10, 15, 20] as t (t)}<span style:left="{t * 5}%">{t}</span>{/each}</div>
    {:else if data?.few}
      <p class="gread none" role="status">Trop peu de notes pour montrer la répartition sans dévoiler celles des autres.</p>
    {:else}
      <p class="gread none" role="status">Lecture des notes de la promo…</p>
      <div class="gplot wait" aria-hidden="true"></div>
    {/if}
  </div>
{/if}
