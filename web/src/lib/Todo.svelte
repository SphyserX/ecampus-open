<script>
  import Icon from './Icon.svelte';
  import SettingsButton from './SettingsButton.svelte';
  import UpdateBanner from './UpdateBanner.svelte';
  import MessagesBanner from './MessagesBanner.svelte';
  import { app, ui, startSync } from './store.svelte.js';
  import { route, go } from './nav.svelte.js';
  import { pull } from './pull.js';
  import { shortCountdown, shortDate, urgency, groupOf, GROUPS, courseColor, dayKeyOf } from './format.js';

  let query = $state('');
  let course = $state(0);
  let searching = $state(false);
  let showDone = $state(null);
  let pulled = $state(0);
  let searchEl = $state();

  const courseName = $derived(Object.fromEntries((app.data?.courses ?? []).map((c) => [c.id, c.name])));
  // DS et soutenances de l'emploi du temps, rangés avec les devoirs selon leur date.
  const exams = $derived((app.data?.exams ?? []).map((e) => ({ ...e, exam: true, duedate: e.start, state: 'epreuve' })));
  const items = $derived(
    [...(app.data?.assignments ?? []), ...exams].sort((a, b) => (a.duedate ?? Infinity) - (b.duedate ?? Infinity)).filter((a) => {
      if (course && a.courseId !== course) return false;
      const q = query.trim().toLowerCase();
      return !q || a.name.toLowerCase().includes(q) || (courseName[a.courseId] ?? '').toLowerCase().includes(q);
    }),
  );
  const groups = $derived(GROUPS.map(([key, label]) => ({ key, label, rows: items.filter((a) => groupOf(a, app.now) === key) })).filter((g) => g.rows.length));
  const chips = $derived((app.data?.courses ?? []).filter((c) => app.data.assignments.some((a) => a.courseId === c.id) || exams.some((e) => e.courseId === c.id)));
  const todo = $derived((app.data?.assignments ?? []).filter((a) => a.state !== 'rendu'));
  const late = $derived(todo.filter((a) => a.state === 'retard').length);
  const routeId = $derived(Number(route.hash.match(/^#\/a\/(\d+)/)?.[1]) || null);
  const selected = $derived(routeId ?? (matchMedia('(min-width: 861px)').matches ? (todo[0]?.id ?? null) : null));
  // Les devoirs rendus restent repliés, sauf quand il y a peu à faire : la liste ne reste jamais vide.
  const doneOpen = $derived(showDone ?? todo.length < 3);
  const subtitle = $derived(late ? `${late} en retard` : todo.length || exams.length ? '' : 'Tout est à jour');
  // Pastille d'une ligne : l'état d'abord, le délai pour un devoir qui reste à rendre.
  const chipOf = (a, urg) => (a.state === 'rendu' ? { k: 'ok', t: 'Rendu' } : a.state === 'brouillon' ? { k: 'dr', t: 'Brouillon' } : { k: urg, t: shortCountdown(a.duedate, app.now) });
  const openExam = (e) => { ui.calDay = dayKeyOf(e.start); go('#/calendar'); };

  $effect(() => { if (searching) searchEl?.focus(); });
  const closeSearch = () => { searching = false; query = ''; };
  const tokenExpired = $derived(/invalidtoken/.test(app.data?.sync.error ?? ''));
  const syncing = $derived(!!app.data?.sync.running);
</script>

<main class="screen list" aria-label="Devoirs à rendre" use:pull={{ onrefresh: startSync, indicator: (v) => (pulled = v) }} style="--pull:{pulled}">
  <div class="ptr" class:run={syncing}><span><Icon name="refresh" /></span></div>

  <header class="appbar">
    {#if searching}
      <div class="searchbar">
        <input bind:this={searchEl} type="search" enterkeyhint="search" placeholder="Devoir ou cours" aria-label="Rechercher" bind:value={query} />
        <button class="iconbtn" aria-label="Fermer la recherche" onclick={closeSearch}><Icon name="x" /></button>
      </div>
    {:else}
      <div class="grow"><h1>À rendre</h1>{#if subtitle}<div class="sub" class:late>{subtitle}</div>{/if}</div>
      <button class="iconbtn" aria-label="Rechercher" onclick={() => (searching = true)}><Icon name="search" /></button>
      <SettingsButton />
    {/if}
  </header>

  <div class="chipbar" role="group" aria-label="Filtrer par cours">
    <button class="chip" aria-pressed={course === 0} onclick={() => (course = 0)}>Tous</button>
    {#each chips as c}
      <button class="chip" aria-pressed={course === c.id} style="--c:{courseColor(c.id)}" onclick={() => (course = course === c.id ? 0 : c.id)}><i class="dot"></i>{c.name}</button>
    {/each}
  </div>

  {#if app.offline}<p class="banner">Serveur injoignable : données du dernier chargement.</p>{/if}
  {#if app.data?.sync.error}<p class="banner err">{tokenExpired ? 'Le token eCampus a expiré : les données ne se mettent plus à jour. Reconnecte-toi dans Réglages, « Token eCampus ».' : `Synchronisation en échec : ${app.data.sync.error}`}</p>{/if}
  <UpdateBanner />
  <MessagesBanner />

  {#if app.loading}
    {#each [0, 1, 2, 3, 4] as i}<div class="skrow"><div class="sk"></div><div class="sk"></div></div>{/each}
  {:else if !groups.length}
    <div class="empty"><Icon name={query || course ? 'search' : 'check'} /><b>{query || course ? 'Aucun résultat' : 'Rien à rendre'}</b><span>{query || course ? 'Essaie un autre mot ou un autre cours.' : 'Tous tes devoirs sont rendus.'}</span></div>
  {/if}

  {#each groups as g (g.key)}
    {#if g.key === 'done'}
      <button class="grp" aria-expanded={doneOpen || !!query} onclick={() => (showDone = !doneOpen)}>Rendus <span class="n">{g.rows.length}</span><Icon name="chev" /></button>
    {:else}
      <h2 class="grp {g.key === 'late' ? 'late' : g.key === 'today' || g.key === 'week' ? 'soon' : ''}">{g.label} <span class="n">{g.rows.length}</span></h2>
    {/if}
    {#if g.key !== 'done' || doneOpen || query}
      {#each g.rows as a (a.id)}
        {#if a.exam}
          <button class="item exam" onclick={() => openExam(a)} style="--c:var(--exam)">
            <i class="dot"></i>
            <span class="main"><span class="t">{a.name}</span><span class="s">{[shortCountdown(a.start, app.now), a.location].filter(Boolean).join(' · ')}</span></span>
            <span class="when"><span class="chipx sm exam">{a.kind}</span><small>{shortDate(a.start)}</small></span>
          </button>
        {:else}
          {@const c = chipOf(a, a.state === 'rendu' ? '' : urgency(a.duedate, app.now))}
          <button class="item" class:done={a.state === 'rendu'} aria-current={a.id === selected ? 'true' : undefined} onclick={() => go(`#/a/${a.id}`)} style="--c:{courseColor(a.courseId)}">
            <i class="dot"></i>
            <span class="main"><span class="t">{a.name}</span><span class="s">{courseName[a.courseId]}</span></span>
            <span class="when"><span class="chipx sm {c.k}">{#if c.k === 'ok'}<Icon name="check" />{/if}{c.t}</span>{#if a.duedate}<small>{shortDate(a.duedate)}</small>{/if}</span>
          </button>
        {/if}
      {/each}
    {/if}
  {/each}
</main>
