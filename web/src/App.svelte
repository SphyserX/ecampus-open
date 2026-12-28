<script>
  import Icon from './lib/Icon.svelte';
  import Todo from './lib/Todo.svelte';
  import Detail from './lib/Detail.svelte';
  import Courses from './lib/Courses.svelte';
  import Calendar from './lib/Calendar.svelte';
  import Grades from './lib/Grades.svelte';
  import News from './lib/News.svelte';
  import TabBar from './lib/TabBar.svelte';
  import Pager from './lib/Pager.svelte';
  import Settings from './lib/Settings.svelte';
  import Login from './lib/Login.svelte';
  import TokenSetup from './lib/TokenSetup.svelte';
  import IcalSheet from './lib/IcalSheet.svelte';
  import NotesSheet from './lib/NotesSheet.svelte';
  import RenewSheet from './lib/RenewSheet.svelte';
  import SelfUpdateSheet from './lib/SelfUpdateSheet.svelte';
  import WhatsNew from './lib/WhatsNew.svelte';
  import { auth, checkAuth } from './lib/auth.svelte.js';
  import { app, loadOverview, startSync, ui } from './lib/store.svelte.js';
  import { initPush } from './lib/push.svelte.js';
  import { NAV, route, go, flags } from './lib/nav.svelte.js';

  checkAuth();
  // Les données ne se chargent qu'une fois connecté.
  $effect(() => { if (auth.phase === 'ready') { loadOverview(); initPush(); } });

  const wideMq = matchMedia('(min-width: 861px)');
  let wide = $state(wideMq.matches);
  wideMq.addEventListener('change', (e) => (wide = e.matches));
  $effect(() => { flags.pager = !wide; });
  let progress = $state(0);

  const view = $derived(NAV.find((n) => n.key !== 'todo' && route.hash.startsWith(n.href))?.key ?? 'todo');
  const tabIndex = $derived(Math.max(0, NAV.findIndex((n) => n.key === view)));
  const routeId = $derived(Number(route.hash.match(/^#\/a\/(\d+)/)?.[1]) || null);
  const courseRoute = $derived(Number(route.hash.match(/^#\/courses\/(\d+)/)?.[1]) || null);
  const todo = $derived((app.data?.assignments ?? []).filter((a) => a.state !== 'rendu'));
  const late = $derived(todo.filter((a) => a.state === 'retard').length);
  const detailId = $derived(routeId ?? (wide ? (todo[0]?.id ?? app.data?.assignments[0]?.id ?? null) : null));
  const covered = $derived(!wide && (routeId !== null || (view === 'courses' && courseRoute !== null)));

  const syncLabel = $derived.by(() => {
    const s = app.data?.sync;
    if (!s) return 'Chargement…';
    if (s.running) return 'Synchronisation…';
    if (s.error) return 'Synchro en échec';
    if (!s.finished) return 'Jamais synchronisé';
    const m = Math.round((app.now - s.finished) / 60);
    return m < 1 ? "Synchronisé à l'instant" : m < 60 ? `Synchronisé il y a ${m} min` : `Synchronisé il y a ${Math.round(m / 60)} h`;
  });
</script>

{#if auth.phase === 'ready'}
<div class="app" class:open={view === 'todo' && routeId !== null} class:page={wide && view !== 'todo'}>
  <nav class="rail" aria-label="Navigation principale">
    <div class="brand">eCampus</div>
    {#each NAV as n}
      <button class="nav" aria-current={view === n.key ? 'page' : undefined} onclick={() => go(n.href, { replace: true })}>
        <Icon name={view === n.key ? `${n.icon}-f` : n.icon} /><span>{n.label}</span>{#if n.key === 'todo' && late}<b>{late}</b>{/if}
      </button>
    {/each}
    <div class="spacer"></div>
    <button class="syncline" onclick={startSync} aria-label="Actualiser"><i class:run={app.data?.sync.running} class:err={app.data?.sync.error}></i><span>{syncLabel}</span></button>
    <button class="nav" onclick={() => (ui.settings = true)}><Icon name="gear" /><span>Réglages</span></button>
  </nav>

  {#if !wide}
    <Pager index={tabIndex} onchange={(i) => go(NAV[i].href, { replace: true })} bind:progress>
      <section class="pg" data-on={tabIndex === 0} inert={tabIndex !== 0}><Todo /></section>
      <section class="pg" data-on={tabIndex === 1} inert={tabIndex !== 1}><Courses id={courseRoute} /></section>
      <section class="pg" data-on={tabIndex === 2} inert={tabIndex !== 2}><Calendar /></section>
      <section class="pg" data-on={tabIndex === 3} inert={tabIndex !== 3}><Grades /></section>
      <section class="pg" data-on={tabIndex === 4} inert={tabIndex !== 4}><News /></section>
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
</div>

{#if !covered && !wide}<TabBar {view} {late} {progress} />{/if}
<Settings open={ui.settings} onclose={() => (ui.settings = false)} />
<TokenSetup />
<IcalSheet />
<NotesSheet />
<RenewSheet />
<SelfUpdateSheet />
<WhatsNew />
{:else if auth.phase !== 'loading'}
  <Login />
{/if}
