<script>
  import Icon from './Icon.svelte';
  import SettingsButton from './SettingsButton.svelte';
  import { app, ui, startSync, syncShown } from './store.svelte.js';
  import { route, go, onBack } from './nav.svelte.js';
  import { pull } from './pull.js';
  import MessagesBanner from './MessagesBanner.svelte';
  import { update } from './update.svelte.js';
  import { shortCountdown, urgency, groupOf, GROUPS, dayKeyOf, dayLabel, time } from './format.js';

  let query = $state('');
  let course = $state(0);
  let searching = $state(false);
  let showDone = $state(null);
  let pulled = $state(0);
  let searchEl = $state();
  let headEl = $state();
  let mainEl = $state();
  // Grand titre sorti de l'écran : la barre compacte (titre, recherche, réglages) reste en haut.
  let compact = $state(false);
  const onscroll = () => { compact = !!headEl && mainEl.scrollTop > headEl.offsetHeight - 40; };
  const wideMq = matchMedia('(min-width: 861px)');
  let wide = $state(wideMq.matches);
  $effect(() => { const f = (e) => (wide = e.matches); wideMq.addEventListener('change', f); return () => wideMq.removeEventListener('change', f); });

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
  const chips = $derived((app.data?.courses ?? []).filter((c) => app.data.assignments.some((a) => a.courseId === c.id) || exams.some((e) => e.courseId === c.id)));
  const todo = $derived((app.data?.assignments ?? []).filter((a) => a.state !== 'rendu'));
  const late = $derived(todo.filter((a) => a.state === 'retard').length);
  const routeId = $derived(Number(route.hash.match(/^#\/a\/(\d+)/)?.[1]) || null);
  const selected = $derived(routeId ?? (wide ? (todo[0]?.id ?? null) : null));

  // Bloc du haut : le devoir non rendu le plus proche (un retard passe devant) et le prochain cours de l'emploi du temps.
  const next = $derived([...todo].filter((a) => a.duedate).sort((a, b) => a.duedate - b.duedate)[0] ?? null);
  let events = $state([]);
  $effect(() => {
    ui.rev; ui.sync;
    fetch('/api/calendar').then((r) => r.json()).then((j) => (events = j)).catch(() => (events = []));
  });
  const nextClass = $derived(events.filter((e) => e.kind === 'edt' && (e.end ?? e.start) > app.now).sort((a, b) => a.start - b.start)[0] ?? null);
  const showNow = $derived(!searching && !app.loading && (next || nextClass));
  // Le devoir du bloc n'est pas répété dans la liste.
  const listed = $derived(showNow && next ? items.filter((a) => a.exam || a.id !== next.id) : items);
  const groups = $derived(GROUPS.map(([key, label]) => ({ key, label, rows: listed.filter((a) => groupOf(a, app.now) === key) })).filter((g) => g.rows.length));
  // Les devoirs rendus restent repliés, sauf quand il y a peu à faire : la liste ne reste jamais vide.
  const doneOpen = $derived(showDone ?? todo.length < 3);

  // Délai en gros chiffres : « 2 j », « 5 h », « 40 min » ; un retard s'écrit en toutes lettres.
  function big(ts, now) {
    const s = ts - now;
    if (s < 0) return { n: 'En retard', u: '' };
    if (s < 3600) return { n: String(Math.max(1, Math.round(s / 60))), u: 'min' };
    if (s < 36 * 3600) return { n: String(Math.round(s / 3600)), u: 'h' };
    return { n: String(Math.round(s / 86400)), u: 'j' };
  }
  const dayShort = (ts) => new Intl.DateTimeFormat('fr-FR', { timeZone: 'Europe/Paris', weekday: 'short', day: 'numeric' }).format(new Date(ts * 1000));
  const classLabel = (e) => (e.start <= app.now ? 'En cours' : dayLabel(e.start, app.now));

  const STATE = { brouillon: 'Brouillon', rendu: 'Rendu' };
  const openExam = (e) => { ui.calDay = dayKeyOf(e.start); go('#/calendar'); };
  const openClass = () => { ui.calDay = dayKeyOf(nextClass.start); go('#/calendar'); };
  // « Voir la liste » : défile jusqu'au premier groupe sous les cartes.
  const toList = () => document.querySelector('.pg[data-on=true] .screen .grp, .screen.list .grp')?.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth', block: 'start' });


  $effect(() => { if (searching) searchEl?.focus(); });
  $effect(() => { if (searching) return onBack(closeSearch); });
  const openSearch = () => { mainEl?.scrollTo({ top: 0 }); searching = true; };
  const closeSearch = () => { searching = false; query = ''; course = 0; };
  const tokenExpired = $derived(/invalidtoken/.test(app.data?.sync.error ?? ''));
  const syncing = $derived(syncShown());
  const today = new Intl.DateTimeFormat('fr-FR', { timeZone: 'Europe/Paris', weekday: 'long', day: 'numeric', month: 'long' });
  const fresh = $derived.by(() => {
    const s = app.data?.sync;
    if (!s) return '';
    if (syncing) return 'synchro…';
    if (s.error) return 'hors ligne';
    if (!s.finished) return app.data.setup.tokenSet ? 'jamais synchronisé' : '';
    const m = Math.round((app.now - s.finished) / 60);
    return m < 2 ? 'à jour' : m < 60 ? `il y a ${m} min` : m < 1440 ? `il y a ${Math.round(m / 60)} h` : `il y a ${Math.round(m / 1440)} j`;
  });
</script>

<main class="screen list" aria-label="Devoirs à rendre" bind:this={mainEl} {onscroll} use:pull={{ onrefresh: startSync, indicator: (v) => (pulled = v) }} style="--pull:{pulled}">
  <div class="ptr" class:run={syncing}><span><Icon name="refresh" /></span></div>

  {#if compact && !searching}
    <header class="appbar mini">
      <div class="grow"><b class="mtitle">À rendre{#if late}<span class="latecount">{late} en retard</span>{/if}</b></div>
      <button class="iconbtn round" aria-label="Rechercher" onclick={openSearch}><Icon name="search" /></button>
      <SettingsButton />
    </header>
  {/if}

  <header class="appbar large" bind:this={headEl}>
    {#if searching}
      <div class="searchbar">
        <input bind:this={searchEl} type="search" enterkeyhint="search" placeholder="Devoir ou cours" aria-label="Rechercher" bind:value={query} />
        <button class="iconbtn" aria-label="Fermer la recherche" onclick={closeSearch}><Icon name="x" /></button>
      </div>
    {:else}
      <div class="grow">
        <p class="date"><span class="cap">{today.format(new Date(app.now * 1000))}</span>{#if fresh}<button class="fresh" class:err={!!app.data?.sync.error} class:run={syncing} onclick={startSync} aria-label="Actualiser">{fresh}</button>{/if}</p>
        <h1>À rendre{#if late}<span class="latecount">{late} en retard</span>{/if}</h1>
      </div>
      <button class="iconbtn round" aria-label="Rechercher" onclick={openSearch}><Icon name="search" /></button>
      <SettingsButton />
    {/if}
  </header>

  {#if searching}
    <div class="chipbar" role="group" aria-label="Filtrer par cours">
      <button class="chip" aria-pressed={course === 0} onclick={() => (course = 0)}>Tous les cours</button>
      {#each chips as c}<button class="chip" aria-pressed={course === c.id} onclick={() => (course = course === c.id ? 0 : c.id)}>{c.name}</button>{/each}
    </div>
  {/if}

  <MessagesBanner />
  {#if update.info?.available}
    <div class="banner info">Version {update.info.versionName} de l'appli disponible. <button class="btn sm" onclick={() => (ui.settings = true)}>Voir</button></div>
  {/if}
  {#if tokenExpired}
    <div class="banner err">Ta session eCampus a expiré. Tes données restent lisibles ici, mais ne se mettent plus à jour. <button class="btn sm" onclick={() => (ui.token = true)}>Me reconnecter</button></div>
  {:else if app.data?.sync.error && !syncing}
    <p class="banner">Pas de mise à jour possible pour le moment (réseau ?) : affichage des données enregistrées.</p>
  {/if}

  {#if showNow}
    <section class="now" aria-label="Maintenant">
      {#if next}
        {@const b = big(next.duedate, app.now)}
        <div class="card" class:bare={wide && next.id === selected} aria-current={next.id === selected ? 'true' : undefined}>
          <div class="head">
            <span class="nic"><Icon name="up" /></span>
            <span class="nmain"><span class="kind">À rendre</span><b>{next.name}</b></span>
            <span class="count {urgency(next.duedate, app.now)}">{b.n}{#if b.u}<small>{b.u}</small>{/if}</span>
          </div>
          <div class="meta"><span>{courseName[next.courseId] ?? ''}</span><span>{dayLabel(next.duedate, app.now)}, {time(next.duedate)}{next.pending ? ' · dépôt pas envoyé' : next.state === 'brouillon' ? ' · brouillon' : ''}</span></div>
          <!-- Grand écran : la liste est déjà visible sous les cartes, et la fiche de ce devoir peut être déjà ouverte à côté. -->
          {#if !wide || next.id !== selected}
            <div class="acts">
              {#if next.id !== selected}<button class="btn pri" class:one={wide} onclick={() => go(`#/a/${next.id}`)}>Voir ce devoir</button>{/if}
              {#if !wide}<button class="btn" onclick={toList}>Voir la liste</button>{/if}
            </div>
          {/if}
        </div>
      {/if}
      {#if nextClass}
        <button class="card" onclick={openClass} aria-label={`Prochain cours : ${nextClass.name}, ${classLabel(nextClass)} à ${time(nextClass.start)}. Ouvrir l'agenda`}>
          <div class="head">
            <span class="nic"><Icon name="cal" /></span>
            <span class="nmain"><span class="kind">{nextClass.start <= app.now ? 'Cours en cours' : 'Prochain cours'}</span><b>{nextClass.name}</b></span>
            <span class="count time">{time(nextClass.start)}</span>
          </div>
          <div class="meta"><span>{[classLabel(nextClass), `${time(nextClass.start)} – ${time(nextClass.end)}`].join(', ')}</span><span>{[nextClass.type, nextClass.location, nextClass.teacher].filter(Boolean).join(' · ') || 'Emploi du temps'}</span></div>
          <div class="acts"><span class="btn one" aria-hidden="true"><Icon name="cal" />Voir l'agenda</span></div>
        </button>
      {/if}
    </section>
  {/if}

  {#if app.loading}
    <div class="group">{#each [0, 1, 2, 3, 4] as i}<div class="skrow"><div class="sk"></div><div class="sk"></div></div>{/each}</div>
  {:else if !groups.length && !showNow && !app.data?.setup?.tokenSet}
    <div class="empty"><Icon name="list" /><b>Pas encore connecté</b><span>Connecte-toi à eCampus pour voir tes devoirs, tes cours et ton agenda.</span><button class="btn pri gact" onclick={() => (ui.token = true)}>Se connecter</button></div>
  {:else if !groups.length && !showNow}
    <div class="empty"><Icon name={query || course ? 'search' : 'check'} /><b>{query || course ? 'Aucun résultat' : 'Rien à rendre'}</b><span>{query || course ? 'Essaie un autre mot ou un autre cours.' : 'Tous tes devoirs sont rendus.'}</span></div>
  {/if}

  {#each groups as g (g.key)}
    {#if g.key === 'done'}
      <button class="grp" aria-expanded={doneOpen || !!query} onclick={() => (showDone = !doneOpen)}>Rendus <span class="n">{g.rows.length}</span><Icon name="chev" /></button>
    {:else}
      <h2 class="grp {g.key === 'late' ? 'late' : ''}">{g.label} <span class="n">{g.rows.length}</span></h2>
    {/if}
    {#if g.key !== 'done' || doneOpen || query}
      <div class="group">
        {#each g.rows as a (a.id)}
          {#if a.exam}
            <button class="item exam" onclick={() => openExam(a)}>
              <span class="main"><span class="t">{a.name}<span class="chipx sm exam">{a.kind}</span></span><span class="s">{a.location || 'Emploi du temps'}</span></span>
              <span class="when"><b>{dayShort(a.start)}</b><small>{time(a.start)}</small></span>
            </button>
          {:else}
            {@const urg = a.state === 'rendu' ? '' : urgency(a.duedate, app.now)}
            <button class="item" class:done={a.state === 'rendu'} aria-current={a.id === selected ? 'true' : undefined} onclick={() => go(`#/a/${a.id}`)}>
              <span class="main"><span class="t">{a.name}{#if a.pending}<span class="chipx sm late">Pas envoyé</span>{:else if STATE[a.state]}<span class="chipx sm {a.state === 'rendu' ? 'ok' : 'dr'}">{STATE[a.state]}</span>{/if}</span><span class="s">{courseName[a.courseId]}</span></span>
              <span class="when {urg}">{#if a.duedate}<b>{urg === 'late' ? shortCountdown(a.duedate, app.now) : dayShort(a.duedate)}</b><small>{time(a.duedate)}</small>{:else}<small>Sans date</small>{/if}</span>
            </button>
          {/if}
        {/each}
      </div>
    {/if}
  {/each}
</main>
