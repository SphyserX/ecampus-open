<script>
  import Icon from './Icon.svelte';
  import SettingsButton from './SettingsButton.svelte';
  import { app, ui } from '$plateforme';
  import { dayLabel, time } from './format.js';
  import { link, route } from './nav.svelte.js';
  import { ecampusLink } from './ecampus.js';

  let data = $state(null);
  let error = $state('');
  let tab = $state('ann');
  let open = $state({});
  // Annonce demandée par un résultat de recherche (#/news/<annonce>) : dépliée et montrée.
  const wanted = $derived(Number(route.hash.match(/^#\/news\/(\d+)/)?.[1]) || 0);
  $effect(() => {
    ui.rev; ui.sync;
    fetch(wanted ? `/api/news?id=${wanted}` : '/api/news').then((r) => r.json()).then((j) => (data = j)).catch(() => (error = 'Impossible de charger les annonces.'));
  });
  let pageEl = $state();
  let shown = 0;
  $effect(() => {
    const id = wanted;
    if (!id) { shown = 0; return; }
    if (shown === id || !data?.announcements.some((a) => a.id === id) || !pageEl) return;
    tab = 'ann';
    open[id] = true;
    requestAnimationFrame(() => {
      const el = pageEl.querySelector(`[data-ann="${id}"]`);
      if (!el) return;
      shown = id;
      el.scrollIntoView({ block: 'start', behavior: 'instant' });
      el.focus({ preventScroll: true });
    });
  });

  // Un seul format de date : « Aujourd'hui, 14h05 », « Hier, 9h00 », « lun. 7 déc., 9h00 ».
  const when = (ts) => (ts ? `${dayLabel(ts, app.now)}, ${time(ts)}` : '');
  const long = (html) => html.replace(/<[^>]*>/g, '').length > 260;
</script>

<section class="screen page-inner" aria-label="Annonces" bind:this={pageEl}>
  <header class="appbar"><div class="grow"><h1>Annonces</h1></div><SettingsButton /></header>
  <div class="segbar"><div class="seg wide" role="group" aria-label="Type" style="--n:2; --i:{tab === 'ann' ? 0 : 1}">
    <button aria-pressed={tab === 'ann'} onclick={() => (tab = 'ann')}>Annonces{data?.announcements.length ? ` · ${data.announcements.length}` : ''}</button>
    <button aria-pressed={tab === 'not'} onclick={() => (tab = 'not')}>Notifications{data?.notifications.length ? ` · ${data.notifications.length}` : ''}</button>
  </div></div>
  {#if error}<div class="empty"><b>{error}</b></div>{/if}

  {#if tab === 'ann'}
    {#if data?.announcements.length}
      <div class="group">
        {#each data.announcements as a (a.id)}
          <article class="news" data-ann={a.id} tabindex="-1">
            <h2>{a.subject}</h2>
            <p class="meta-line">{[a.course, a.author, when(a.created)].filter(Boolean).join(' · ')}</p>
            <div class="prose small" class:clamp={long(a.message) && !open[a.id]}>{@html a.message}</div>
            {#if long(a.message)}<button class="linkbtn" onclick={() => (open[a.id] = !open[a.id])}>{open[a.id] ? 'Réduire' : 'Lire la suite'}</button>{/if}
          </article>
        {/each}
      </div>
    {:else if data}<div class="empty"><Icon name="bell" /><b>Aucune annonce</b><span>Les messages de tes professeurs arriveront ici.</span></div>{/if}
  {:else}
    {#if data?.notifications.length}
      <div class="group">
        {#each data.notifications as n (n.id)}
          {@const l = n.assignmentId ? { href: `#/a/${n.assignmentId}`, newTab: false } : ecampusLink(n.url)}
          <a class="evrow" class:unread={!n.read} href={l.href} use:link target={l.newTab ? '_blank' : undefined} rel="noopener">
            <div class="grow"><b>{n.subject}</b><p>{when(n.created)}</p></div>
            {#if !n.read}<i class="unreaddot" role="img" aria-label="Non lue"></i>{/if}
          </a>
        {/each}
      </div>
    {:else if data}<div class="empty"><Icon name="bell" /><b>Aucune notification</b></div>{/if}
  {/if}
</section>
