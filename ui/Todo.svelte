<script>
  import { tick } from 'svelte';
  import Icon from './Icon.svelte';
  import SettingsButton from './SettingsButton.svelte';
  import SearchResults from './SearchResults.svelte';
  import { wordsOf, hasAll, fold } from '../core/match.mjs';
  import { app, ui, loadOverview, startSync, syncShown, Banners, coursEnPremier, titreAccueil, textes } from '$plateforme';
  import { route, go, onBack } from './nav.svelte.js';
  import { pull } from './pull.js';
  import { ecampusLink } from './ecampus.js';
  import { setDone } from './done.js';
  import { shortCountdown, urgency, groupOf, GROUPS, dayKeyOf, dayLabel, dayMonth, time, toDo, workOf, nextDue, firstShown } from './format.js';

  let query = $state('');
  let course = $state(0);
  let searching = $state(false);
  let found = $state(0); // résultats hors devoirs (SearchResults)
  let showDone = $state(null);
  let showOld = $state(false);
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
  // Tests qui ferment bientôt : une ligne qui ouvre eCampus, et un bouton « Fait ».
  const quizzes = $derived((app.data?.quizzes ?? []).map((q) => ({ ...q, quiz: true })));
  // Tâches personnelles : une ligne qui ouvre leur feuille, et un bouton « Fait ».
  const personal = $derived((app.data?.personal ?? []).map((t) => ({ ...t, perso: true })));
  const work = $derived(workOf({ assignments: app.data?.assignments, quizzes, personal }));
  const items = $derived(
    [...work, ...exams].sort((a, b) => (a.duedate ?? Infinity) - (b.duedate ?? Infinity)).filter((a) => {
      if (course && a.courseId !== course) return false;
      return hasAll(wordsOf(query), fold(`${a.name} ${courseName[a.courseId] ?? ''}`));
    }),
  );
  const chips = $derived((app.data?.courses ?? []).filter((c) => [...work, ...exams].some((e) => e.courseId === c.id)));
  const todo = $derived(work.filter(toDo));
  const late = $derived(todo.filter((a) => a.state === 'retard').length);
  const routeId = $derived(Number(route.hash.match(/^#\/a\/(\d+)/)?.[1]) || null);
  const selected = $derived(routeId ?? (wide ? firstShown(app.data?.assignments ?? [], app.now) : null));

  // Bloc du haut : la prochaine échéance (devoir ou test ; un retard seulement s'il n'y a rien à venir) et le prochain cours.
  const next = $derived(nextDue(todo, app.now));
  let events = $state(null);
  $effect(() => {
    ui.rev; ui.sync;
    fetch('/api/calendar').then((r) => r.json()).then((j) => (events = Array.isArray(j) ? j : [])).catch(() => (events = []));
  });
  // Cours en premier (Android) : dès qu'un cours commence, la carte passe au suivant. Sinon, il y reste jusqu'à sa fin.
  const nextClass = $derived((events ?? []).filter((e) => e.kind === 'edt' && (coursEnPremier ? e.start : e.end ?? e.start) > app.now).sort((a, b) => a.start - b.start)[0] ?? null);
  // Cours en premier : les cartes attendent l'emploi du temps, sinon celle du cours pousserait le devoir déjà affiché.
  const loading = $derived(app.loading || (coursEnPremier && !events));
  const showNow = $derived(!searching && !loading && (next || nextClass));
  // Le devoir du bloc n'est pas répété dans la liste.
  const listed = $derived(loading ? [] : showNow && next ? items.filter((a) => a.exam || a.id !== next.id) : items);
  const groups = $derived(GROUPS.map(([key, label]) => ({ key, label, rows: listed.filter((a) => groupOf(a, app.now) === key) })).filter((g) => g.rows.length)
    .map((g) => (g.key === 'done' && g.rows.some((a) => a.state === 'fait') ? { ...g, label: 'Rendus et faits' } : g)));
  // Les devoirs rendus restent repliés, sauf quand il y a peu à faire : la liste ne reste jamais vide.
  const doneOpen = $derived(showDone ?? todo.length < 3);
  const FOLDED = $derived({ done: doneOpen, old: showOld });
  const toggle = (key) => { if (key === 'done') showDone = !doneOpen; else showOld = !showOld; };

  // « Fait » sur un test ou une tâche : la ligne rejoint les rendus, dépliés pour que l'annulation reste sous la main ; le focus suit.
  let said = $state('');
  let markError = $state('');
  async function mark(q, done) {
    if (!(await setDone(q.perso ? 'perso' : 'quiz', q.ref, done))) { said = ''; markError = `« ${q.name} » n'a pas été modifié. Vérifie ta connexion, puis réessaie.`; return; }
    markError = '';
    if (done) showDone = true;
    await loadOverview();
    said = done ? `« ${q.name} » est marqué comme fait.` : `« ${q.name} » est de nouveau à faire.`;
    await tick();
    document.getElementById(`fait-${q.id}`)?.focus({ preventScroll: true });
  }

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

  const STATE = { brouillon: ['Brouillon', 'dr'], rendu: ['Rendu', 'ok'], fait: ['Fait', ''] };
  const openExam = (e) => { ui.calDay = dayKeyOf(e.start); go('#/calendar'); };
  const addTask = () => (ui.task = {});
  const openClass = () => { ui.calDay = dayKeyOf(nextClass.start); go('#/calendar'); };
  // « Voir la liste » : défile jusqu'au premier groupe sous les cartes.
  const toList = () => document.querySelector('.pg[data-on=true] .screen .grp, .screen.list .grp')?.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth', block: 'start' });


  $effect(() => { if (searching) searchEl?.focus(); });
  // Retour : la recherche ne se ferme que depuis la liste, pas sous un résultat ouvert.
  $effect(() => { if (searching && route.hash === '#/') return onBack(closeSearch); });
  const openSearch = () => { mainEl?.scrollTo({ top: 0 }); searching = true; };
  const closeSearch = () => { searching = false; query = ''; course = 0; };
  const syncing = $derived(syncShown());
  const today = new Intl.DateTimeFormat('fr-FR', { timeZone: 'Europe/Paris', weekday: 'long', day: 'numeric', month: 'long' });
  const fresh = $derived.by(() => {
    const s = app.data?.sync;
    if (!s) return '';
    if (syncing) return 'synchro…';
    if (s.error) return textes.synchroEnEchec;
    if (!s.finished) return app.data.setup.tokenSet ? 'jamais synchronisé' : '';
    const m = Math.round((app.now - s.finished) / 60);
    return m < 2 ? 'à jour' : m < 60 ? `il y a ${m} min` : m < 1440 ? `il y a ${Math.round(m / 60)} h` : `il y a ${Math.round(m / 1440)} j`;
  });
</script>

<section class="screen list" aria-label="Devoirs à rendre" bind:this={mainEl} {onscroll} use:pull={{ onrefresh: startSync, indicator: (v) => (pulled = v) }} style="--pull:{pulled}">
  <div class="ptr" class:run={syncing}><span><Icon name="refresh" /></span></div>

  {#if compact && !searching}
    <header class="appbar mini">
      <div class="grow"><b class="mtitle">{titreAccueil}{#if late}<span class="latecount">{late} en retard</span>{/if}</b></div>
      <button class="iconbtn round" aria-label="Ajouter une tâche" onclick={addTask}><Icon name="plus" /></button>
      <button class="iconbtn round" aria-label="Rechercher" onclick={openSearch}><Icon name="search" /></button>
      <SettingsButton />
    </header>
  {/if}

  <header class="appbar large" bind:this={headEl}>
    {#if searching}
      <h1 class="vh">Rechercher</h1>
      <div class="searchbar">
        <input bind:this={searchEl} type="search" enterkeyhint="search" placeholder="Devoir, fichier, annonce…" aria-label="Rechercher" bind:value={query} />
        <button class="iconbtn" aria-label="Fermer la recherche" onclick={closeSearch}><Icon name="x" /></button>
      </div>
    {:else}
      <div class="grow">
        <p class="date"><span class="cap">{today.format(new Date(app.now * 1000))}</span>{#if fresh}<button class="fresh" class:err={!!app.data?.sync.error} class:run={syncing} onclick={startSync} aria-label={`Actualiser : ${fresh}`}>{fresh}</button>{/if}</p>
        <h1>{titreAccueil}{#if late}<span class="latecount">{late} en retard</span>{/if}</h1>
      </div>
      <button class="iconbtn round" aria-label="Ajouter une tâche" onclick={addTask}><Icon name="plus" /></button>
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

  <Banners />
  <p class="vh" role="status">{said}</p>
  {#if markError}<p class="banner err" role="alert">{markError}</p>{/if}

  {#if showNow}
    <section class="now" aria-label="Maintenant">
      {#snippet carteDevoir()}
        {#if next}
          {@const b = big(next.duedate, app.now)}
          <div class="card" class:bare={wide && next.id === selected} aria-current={next.id === selected ? 'true' : undefined}>
            <div class="head">
              <span class="nic"><Icon name={next.quiz ? 'edit' : next.perso ? 'check' : 'up'} /></span>
              <span class="nmain"><span class="kind">{next.quiz ? 'Test à faire' : next.perso ? 'Tâche perso' : 'À rendre'}</span><b>{next.name}</b></span>
              <span class="count {urgency(next.duedate, app.now)}">{b.n}{#if b.u}<small>{b.u}</small>{/if}</span>
            </div>
            <div class="meta"><span>{courseName[next.courseId] ?? ''}</span><span>{dayLabel(next.duedate, app.now)}, {time(next.duedate)}{next.quiz ? ' · fermeture' : next.pending ? ' · dépôt pas envoyé' : next.state === 'brouillon' ? ' · brouillon' : ''}</span></div>
            <!-- Grand écran : la liste est déjà visible sous les cartes, et la fiche de ce devoir peut être déjà ouverte à côté. -->
            {#if next.quiz}
              {@const l = ecampusLink(next.url)}
              <div class="acts">
                <a class="btn pri" href={l.href} target={l.newTab ? '_blank' : undefined} rel="noopener noreferrer">Ouvrir le test</a>
                <button class="btn" id="fait-{next.id}" onclick={() => mark(next, true)} aria-label={`Marquer « ${next.name} » comme fait`}>Fait</button>
              </div>
            {:else if next.perso}
              <div class="acts">
                <button class="btn pri" onclick={() => (ui.task = next)}>Voir la tâche</button>
                <button class="btn" id="fait-{next.id}" onclick={() => mark(next, true)} aria-label={`Marquer « ${next.name} » comme fait`}>Fait</button>
              </div>
            {:else if !wide || next.id !== selected}
              <div class="acts">
                {#if next.id !== selected}<button class="btn pri" class:one={wide} onclick={() => go(`#/a/${next.id}`)}>Voir ce devoir</button>{/if}
                {#if !wide}<button class="btn" onclick={toList}>Voir la liste</button>{/if}
              </div>
            {/if}
          </div>
        {/if}
      {/snippet}
      {#snippet carteCours()}
        {#if nextClass}
          <button class="card" onclick={openClass}>
            <div class="head">
              <span class="nic"><Icon name="cal" /></span>
              <span class="nmain"><span class="kind">{nextClass.start <= app.now ? 'Cours en cours' : 'Prochain cours'}</span><b>{nextClass.name}</b></span>
              <span class="count time">{time(nextClass.start)}</span>
            </div>
            <div class="meta"><span>{[classLabel(nextClass), `${time(nextClass.start)} – ${time(nextClass.end)}`].join(', ')}</span><span>{[nextClass.type, nextClass.location, nextClass.teacher].filter(Boolean).join(' · ') || 'Emploi du temps'}</span></div>
            <div class="acts"><span class="btn one"><Icon name="cal" />Voir l'agenda</span></div>
          </button>
        {/if}
      {/snippet}
      {#if coursEnPremier}{@render carteCours()}{@render carteDevoir()}{:else}{@render carteDevoir()}{@render carteCours()}{/if}
    </section>
  {/if}

  {#if loading}
    <div class="group">{#each [0, 1, 2, 3, 4] as i}<div class="skrow"><div class="sk"></div><div class="sk"></div></div>{/each}</div>
  {:else if !groups.length && !showNow && !app.data?.setup?.tokenSet && !searching}
    <div class="empty"><Icon name="list" /><b>Pas encore connecté</b><span>Connecte-toi à eCampus pour voir tes devoirs, tes cours et ton agenda.</span><button class="btn pri gact" onclick={() => (ui.token = true)}>Se connecter</button></div>
  {:else if !groups.length && !showNow && !(searching && found !== 0)}
    <div class="empty"><Icon name={query || course ? 'search' : 'check'} /><b>{query || course ? 'Aucun résultat' : 'Rien à rendre'}</b><span>{query || course ? 'Essaie un autre mot ou un autre cours.' : 'Tous tes devoirs sont rendus.'}</span></div>
  {/if}

  {#each groups as g (g.key)}
    {#if g.key in FOLDED}
      <button class="grp" aria-expanded={FOLDED[g.key] || !!query} onclick={() => toggle(g.key)}>{g.label} <span class="n">{g.rows.length}</span><Icon name="chev" /></button>
    {:else}
      <h2 class="grp {g.key === 'late' ? 'late' : ''}">{g.label} <span class="n">{g.rows.length}</span></h2>
    {/if}
    {#if !(g.key in FOLDED) || FOLDED[g.key] || query}
      <div class="group">
        {#each g.rows as a (a.id)}
          {#if a.exam}
            <button class="item exam" onclick={() => openExam(a)}>
              <span class="main"><span class="t">{a.name}<span class="chipx sm exam">{a.kind}</span></span><span class="s">{a.location || 'Emploi du temps'}</span></span>
              <span class="when"><b>{dayShort(a.start)}</b><small>{time(a.start)}</small></span>
            </button>
          {:else if a.quiz}
            {@const l = ecampusLink(a.url)}
            {@const fait = a.state === 'fait'}
            <div class="qrow">
              <a class="item" class:done={fait} href={l.href} target={l.newTab ? '_blank' : undefined} rel="noopener noreferrer">
                <span class="main"><span class="t">{a.name}<span class="chipx sm">{fait ? 'Fait' : 'Test'}</span></span><span class="s">{courseName[a.courseId] ?? 'eCampus'}</span></span>
                <span class="when {fait ? '' : urgency(a.duedate, app.now)}"><b>{dayShort(a.duedate)}</b><small>{time(a.duedate)}</small></span>
              </a>
              <button class="tbtn" id="fait-{a.id}" onclick={() => mark(a, !fait)} aria-label={fait ? `Annuler : « ${a.name} » n'est pas fait` : `Marquer « ${a.name} » comme fait`}>{fait ? 'Annuler' : 'Fait'}</button>
            </div>
          {:else if a.perso}
            {@const fait = a.state === 'fait'}
            {@const urg = toDo(a) ? urgency(a.duedate, app.now) : ''}
            <div class="qrow">
              <button class="item" class:done={fait} onclick={() => (ui.task = a)}>
                <span class="main"><span class="t">{a.name}</span><span class="s"><span class="chipx sm perso">Perso</span>{courseName[a.courseId]}</span></span>
                <span class="when {urg}">{#if a.duedate}<b>{urg === 'late' ? shortCountdown(a.duedate, app.now) : a.old ? dayMonth(a.duedate) : dayShort(a.duedate)}</b><small>{time(a.duedate)}</small>{:else}<small>Sans date</small>{/if}</span>
              </button>
              <button class="tbtn" id="fait-{a.id}" onclick={() => mark(a, !fait)} aria-label={fait ? `Annuler : « ${a.name} » n'est pas fait` : `Marquer « ${a.name} » comme fait`}>{fait ? 'Annuler' : 'Fait'}</button>
            </div>
          {:else}
            {@const urg = toDo(a) ? urgency(a.duedate, app.now) : ''}
            <button class="item" class:done={a.state === 'rendu' || a.state === 'fait'} aria-current={a.id === selected ? 'true' : undefined} onclick={() => go(`#/a/${a.id}`)}>
              <span class="main"><span class="t">{a.name}{#if a.pending}<span class="chipx sm late">Pas envoyé</span>{:else if a.state === 'rendu' && a.grade}<span class="chipx sm ok"><span class="vh">Rendu, note : </span>{a.grade}</span>{:else if STATE[a.state]}<span class="chipx sm {STATE[a.state][1]}">{STATE[a.state][0]}</span>{/if}</span><span class="s">{courseName[a.courseId]}</span></span>
              <span class="when {urg}">{#if a.duedate}<b>{urg === 'late' ? shortCountdown(a.duedate, app.now) : a.old ? dayMonth(a.duedate) : dayShort(a.duedate)}</b><small>{time(a.duedate)}</small>{:else}<small>Sans date</small>{/if}</span>
            </button>
          {/if}
        {/each}
      </div>
    {/if}
  {/each}

  {#if searching}<SearchResults {query} {course} bind:count={found} />{/if}
</section>
