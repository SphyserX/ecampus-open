<script>
  import Icon from '../../../ui/Icon.svelte';
  import Todo from '../../../ui/Todo.svelte';
  import Detail from '../../../ui/Detail.svelte';
  import Courses from '../../../ui/Courses.svelte';
  import Calendar from '../../../ui/Calendar.svelte';
  import News from '../../../ui/News.svelte';
  import Grades from '../../../ui/Grades.svelte';
  import TabBar from '../../../ui/TabBar.svelte';
  import Pager from '../../../ui/Pager.svelte';
  import Settings from './lib/Settings.svelte';
  import TokenSetup from './lib/TokenSetup.svelte';
  import WhatsNew from './lib/WhatsNew.svelte';
  import Notice from './lib/Notice.svelte';
  import IcalSheet from '../../../ui/IcalSheet.svelte';
  import ShareSheet from './lib/ShareSheet.svelte';
  import { calendarDay } from './lib/deeplink.js';
  import { untrack } from 'svelte';
  import { app, loadOverview, startSync, syncShown, ui } from './lib/store.svelte.js';
  import { NAV, route, go, flags } from '../../../ui/nav.svelte.js';
  import TaskSheet from '../../../ui/TaskSheet.svelte';
  import { toDo, workOf, firstShown } from '../../../ui/format.js';
  import { titreAccueil } from './plateforme.js';

  // Le premier onglet porte le nom de son écran.
  const tabs = NAV.map((n) => (n.key === 'todo' ? { ...n, label: titreAccueil } : n));

  loadOverview();

  // Widget : jour de l'agenda touché.
  $effect(() => {
    const day = calendarDay(route.hash);
    if (day) untrack(() => { go('#/calendar', { replace: true }); ui.calDay = day; });
  });

  const wideMq = matchMedia('(min-width: 861px)');
  let wide = $state(wideMq.matches);
  wideMq.addEventListener('change', (e) => (wide = e.matches));
  $effect(() => { flags.pager = !wide; });
  let progress = $state(0);

  const view = $derived(tabs.find((n) => n.key !== 'todo' && route.hash.startsWith(n.href))?.key ?? 'todo');
  const tabIndex = $derived(Math.max(0, tabs.findIndex((n) => n.key === view)));
  const routeId = $derived(Number(route.hash.match(/^#\/a\/(\d+)/)?.[1]) || null);
  const courseRoute = $derived(Number(route.hash.match(/^#\/courses\/(\d+)/)?.[1]) || null);
  const late = $derived(workOf(app.data).filter((a) => a.state === 'retard' && toDo(a)).length);
  const detailId = $derived(routeId ?? (wide ? firstShown(app.data?.assignments ?? [], app.now) : null));
  const covered = $derived(!wide && (routeId !== null || (view === 'courses' && courseRoute !== null)));

  const syncLabel = $derived.by(() => {
    const s = app.data?.sync;
    if (!s) return 'Chargement…';
    if (syncShown()) return 'Synchronisation…';
    if (s.error) return 'Synchro en échec';
    if (!s.finished) return 'Jamais synchronisé';
    const m = Math.round((app.now - s.finished) / 60);
    return m < 1 ? "Synchronisé à l'instant" : m < 60 ? `Synchronisé il y a ${m} min` : `Synchronisé il y a ${Math.round(m / 60)} h`;
  });
</script>

<div class="app" class:open={view === 'todo' && routeId !== null} class:page={wide && view !== 'todo'}>
  <nav class="rail" aria-label="Navigation principale">
    <div class="brand">Campuni</div>
    {#each tabs as n}
      <button class="nav" aria-current={view === n.key ? 'page' : undefined} onclick={() => go(n.href, { replace: true })}>
        <Icon name={view === n.key ? `${n.icon}-f` : n.icon} /><span>{n.label}</span>{#if n.key === 'todo' && late}<b>{late}</b>{/if}{#if n.key === 'grades' && app.data?.setup?.notesNew}<b class="new">{app.data.setup.notesNew}</b>{/if}
      </button>
    {/each}
    <div class="spacer"></div>
    <button class="syncline" onclick={startSync}><i class:run={syncShown()} class:err={app.data?.sync.error}></i><span>{syncLabel}</span><span class="vh">. Actualiser</span></button>
    <button class="nav" onclick={() => (ui.settings = true)}><Icon name="gear" /><span>Réglages</span></button>
  </nav>

  <!-- display: contents : le repère ne change rien à la mise en page. -->
  <main class="content">
    {#if !wide}
      <Pager index={tabIndex} onchange={(i) => go(tabs[i].href, { replace: true })} bind:progress>
        {#each tabs as n, i (n.key)}
          <section class="pg" data-on={tabIndex === i} inert={tabIndex !== i}>
            {#if n.key === 'todo'}<Todo />{:else if n.key === 'courses'}<Courses id={courseRoute} />{:else if n.key === 'calendar'}<Calendar />{:else if n.key === 'grades'}<Grades />{:else}<News />{/if}
          </section>
        {/each}
      </Pager>
      {#if routeId}{#key routeId}<Detail id={routeId} />{/key}{/if}
    {:else if view === 'todo'}
      <Todo />
      {#if detailId}{#key detailId}<Detail id={detailId} />{/key}{:else}<article class="detail"></article>{/if}
    {:else}
      <div class="page-body">
        {#if view === 'courses'}<Courses id={courseRoute} />
        {:else if view === 'calendar'}<Calendar />
        {:else if view === 'grades'}<Grades />
        {:else}<News />{/if}
      </div>
    {/if}
  </main>
</div>

{#if !covered && !wide}<TabBar {tabs} {view} {late} {progress} />{/if}
<Settings open={ui.settings} onclose={() => (ui.settings = false)} />
<TokenSetup />
<Notice />
<WhatsNew />
<TaskSheet />
<IcalSheet />
<ShareSheet />
