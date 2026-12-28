<script>
  // Nouveautés, montrées une fois après une mise à jour (nouveautes.json, embarqué : lisible hors ligne). Réglages les rouvre.
  import Sheet from '../../../../ui/Sheet.svelte';
  import NEWS from '../../../nouveautes.json';
  import { app, ui } from './store.svelte.js';

  const KEY = 'version-vue';
  const read = () => { try { return localStorage.getItem(KEY); } catch { return null; } };
  const write = (v) => { try { localStorage.setItem(KEY, v); } catch { /* stockage indisponible */ } };
  const num = (v) => v.split('.').reduce((t, x) => t * 1000 + Number(x), 0);
  const all = Object.entries(NEWS).sort((a, b) => num(b[0]) - num(a[0]));

  let shown = $state([]);
  let checked = false;
  $effect(() => {
    const version = app.data?.version;
    if (checked || !version || !ui.noticeDone) return;
    checked = true;
    const seen = read();
    // Jamais noté : première installation (rien à annoncer), ou mise à jour depuis une version d'avant cet écran.
    const list = seen ? all.filter(([v]) => num(v) > num(seen)) : app.data.setup.tokenSet ? all.slice(0, 1) : [];
    write(version);
    if (list.length) { shown = list.slice(0, 3); ui.whatsnew = true; }
  });
  // Rouvert depuis les Réglages : les trois dernières versions.
  const list = $derived(shown.length ? shown : all.slice(0, 3));
  const close = () => { ui.whatsnew = false; };
</script>

<Sheet open={ui.whatsnew} onclose={close} title="Nouveautés">
  {#each list as [version, items] (version)}
    <h3 class="newsver">Version {version}</h3>
    <ul class="newslist">{#each items as i}<li>{i}</li>{/each}</ul>
  {/each}
  <button class="btn pri block" onclick={close}>Continuer</button>
</Sheet>
