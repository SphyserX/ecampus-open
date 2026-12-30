<script>
  // Résultats de la recherche hors devoirs : fichiers, liens, sections des cours et annonces.
  import Icon from './Icon.svelte';
  import { ui } from '$plateforme';
  import { link } from './nav.svelte.js';
  import { offLabel } from './format.js';
  import { searchItems, wordsOf } from '../core/match.mjs';

  // count : nombre de résultats, null tant que l'index n'est pas lu.
  let { query = '', course = 0, count = $bindable(0) } = $props();
  let items = $state.raw(null);
  let failed = $state(false);
  $effect(() => {
    ui.rev; ui.sync;
    fetch('/api/search').then((r) => (r.ok ? r.json() : Promise.reject())).then((j) => { items = j.items; failed = false; }).catch(() => (failed = true));
  });

  const asked = $derived(wordsOf(query).join('').length >= 2);
  const groups = $derived(items ? searchItems(items, query, { course }) : []);
  const total = $derived(groups.reduce((n, g) => n + g.total, 0));
  $effect(() => { count = asked && !items && !failed ? null : total; });

  const ICON = { file: 'file', link: 'ext', section: 'right', ann: 'right' };
  const target = (r) => (r.type === 'section' ? { href: `#/courses/${r.courseId}/s/${r.sectionId}` }
    : r.type === 'ann' ? { href: `#/news/${r.id}` }
    : { href: r.type === 'file' ? r.url : r.href, newTab: true });
</script>

<!-- Annonce aux lecteurs d'écran : les résultats arrivent pendant la frappe. -->
<p class="vh" role="status">{asked && items ? `${total} résultat${total > 1 ? 's' : ''} dans les cours et les annonces` : ''}</p>
{#if failed && !items && asked}<p class="morehits" role="alert">Recherche dans les cours et les annonces impossible pour le moment.</p>{/if}
{#each groups as g (g.type)}
  <h2 class="grp">{g.label} <span class="n">{g.total}</span></h2>
  <div class="group">
    {#each g.rows as r (r.key)}
      {@const l = target(r)}
      <a class="item" href={l.href} use:link target={l.newTab ? '_blank' : undefined} rel="noopener noreferrer">
        <span class="main"><span class="t">{r.name}</span><span class="s">{r.where}{#if r.offline} · <span class="offl" class:mod={r.offline === 'modified'}>{offLabel(r)}</span>{/if}</span></span>
        <Icon name={ICON[r.type]} />
      </a>
    {/each}
  </div>
  {#if g.total > g.rows.length}<p class="morehits">{g.total - g.rows.length} autre{g.total - g.rows.length > 1 ? 's' : ''} : précise ta recherche.</p>{/if}
{/each}

<style>
  .vh { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
  .morehits { padding: 8px 28px 0; font-size: 14px; color: var(--mu); }
</style>
