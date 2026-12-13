<script>
  import Icon from './Icon.svelte';
  import SettingsButton from './SettingsButton.svelte';
  import { app, ui } from './store.svelte.js';
  import { dayLabel, time, courseColor } from './format.js';
  import { link } from './nav.svelte.js';
  import { ecampusLink } from './ecampus.js';

  let data = $state(null);
  let error = $state('');
  let tab = $state('ann');
  let open = $state({});
  $effect(() => {
    ui.rev;
    fetch('/api/news').then((r) => r.json()).then((j) => (data = j)).catch(() => (error = 'Impossible de charger les annonces.'));
  });

  // Un seul format de date : « Aujourd'hui, 14h05 », « Hier, 9h00 », « lun. 7 déc., 9h00 ».
  const when = (ts) => (ts ? `${dayLabel(ts, app.now)}, ${time(ts)}` : '');
  const long = (html) => html.replace(/<[^>]*>/g, '').length > 260;
</script>

<main class="screen page-inner" aria-label="Annonces">
  <header class="appbar"><div class="grow"><h1>Annonces</h1></div><SettingsButton /></header>
  <div class="chipbar top" role="group" aria-label="Type">
    <button class="chip" aria-pressed={tab === 'ann'} onclick={() => (tab = 'ann')}>Annonces{data ? ` · ${data.announcements.length}` : ''}</button>
    <button class="chip" aria-pressed={tab === 'not'} onclick={() => (tab = 'not')}>Notifications{data ? ` · ${data.notifications.length}` : ''}</button>
  </div>
  {#if error}<div class="empty"><b>{error}</b></div>{/if}

  {#if tab === 'ann'}
    {#each data?.announcements ?? [] as a (a.id)}
      <article class="news">
        <h3>{a.subject}</h3>
        <p class="meta-line" style="--c:{courseColor(a.courseId)}"><i class="dot"></i>{[a.course, a.author, when(a.created)].filter(Boolean).join(' · ')}</p>
        <div class="prose small" class:clamp={long(a.message) && !open[a.id]}>{@html a.message}</div>
        {#if long(a.message)}<button class="linkbtn" onclick={() => (open[a.id] = !open[a.id])}>{open[a.id] ? 'Réduire' : 'Lire la suite'}</button>{/if}
      </article>
    {/each}
    {#if data && !data.announcements.length}<div class="empty"><Icon name="bell" /><b>Aucune annonce</b></div>{/if}
  {:else}
    {#each data?.notifications ?? [] as n (n.id)}
      {@const l = n.assignmentId ? { href: `#/a/${n.assignmentId}`, newTab: false } : ecampusLink(n.url)}
      <a class="evrow" href={l.href} use:link target={l.newTab ? '_blank' : undefined} rel="noopener">
        <i class="dot" style="--c:{n.read ? 'var(--mu2)' : 'var(--ac)'}"></i>
        <div><b>{n.subject}</b><p>{when(n.created)}</p></div>
      </a>
    {/each}
    {#if data && !data.notifications.length}<div class="empty"><Icon name="bell" /><b>Aucune notification</b></div>{/if}
  {/if}
</main>
