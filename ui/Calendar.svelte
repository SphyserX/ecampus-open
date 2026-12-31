<script>
  import Icon from './Icon.svelte';
  import SettingsButton from './SettingsButton.svelte';
  import StateChip from './StateChip.svelte';
  import { app, ui, agendaDeplie } from '$plateforme';
  import { link } from './nav.svelte.js';
  import { ecampusLink } from './ecampus.js';
  import { dayLabel, dayKeyOf, time, monthLabel } from './format.js';

  let events = $state(null);
  let error = $state('');
  $effect(() => {
    ui.rev; ui.sync;
    fetch('/api/calendar').then((r) => r.json()).then((j) => (events = j)).catch(() => (error = 'Impossible de charger le calendrier.'));
  });

  const today = $derived(dayKeyOf(app.now));
  let ref = $state(dayKeyOf(app.now)); // jour de référence de la bande de semaine
  let expanded = $state(agendaDeplie());
  let picked = $state(null);
  let horizon = $state(14);

  const byDay = $derived.by(() => {
    const m = new Map();
    for (const e of events ?? []) { const k = dayKeyOf(e.start); (m.get(k) ?? m.set(k, []).get(k)).push(e); }
    return m;
  });

  const toDate = (k) => new Date(`${k}T12:00:00Z`);
  const fDay = new Intl.DateTimeFormat('fr-FR', { timeZone: 'UTC', weekday: 'long', day: 'numeric', month: 'long' });
  const dayName = (k) => fDay.format(toDate(k));
  const key = (d) => d.toISOString().slice(0, 10);
  const addDays = (k, n) => key(new Date(toDate(k).getTime() + n * 86400000));
  const monday = (k) => addDays(k, -((toDate(k).getUTCDay() + 6) % 7));

  const cells = $derived.by(() => {
    const [y, m] = [Number(ref.slice(0, 4)), Number(ref.slice(5, 7)) - 1];
    if (!expanded) { const s = monday(ref); return Array.from({ length: 7 }, (_, i) => addDays(s, i)); }
    const first = key(new Date(Date.UTC(y, m, 1, 12)));
    const start = monday(first);
    const days = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
    const total = Math.ceil((((toDate(first).getUTCDay() + 6) % 7) + days) / 7) * 7;
    return Array.from({ length: total }, (_, i) => addDays(start, i));
  });
  const title = $derived(monthLabel(Number(ref.slice(0, 4)), Number(ref.slice(5, 7)) - 1));
  const shift = (n) => {
    if (expanded) { const d = toDate(ref); ref = key(new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + n, 1, 12))); } else ref = addDays(ref, 7 * n);
    picked = null;
  };
  const goToday = () => { ref = today; picked = null; };
  // Retour dans l'appli après l'avoir quittée : le calendrier se remet sur aujourd'hui.
  $effect(() => {
    const back = () => { if (document.visibilityState === 'visible') { app.now = Math.floor(Date.now() / 1000); goToday(); } };
    document.addEventListener('visibilitychange', back);
    return () => document.removeEventListener('visibilitychange', back);
  });
  // Ouverture depuis « À rendre » : la bande se place sur le jour de l'épreuve.
  $effect(() => { if (ui.calDay) { ref = ui.calDay; picked = ui.calDay; ui.calDay = null; } });
  const offWeek = $derived(expanded ? ref.slice(0, 7) !== today.slice(0, 7) : monday(ref) !== monday(today));
  const isExam = (e) => e.kind === 'edt' && e.exam;
  // Une seule couleur par sens : retard, épreuve, devoir ; les cours restent neutres.
  const colorOf = (e) => (e.overdue ? 'var(--late)' : isExam(e) ? 'var(--tx)' : e.kind === 'edt' ? 'var(--mu2)' : 'var(--ac)');

  const limit = $derived(dayKeyOf(app.now + horizon * 86400));
  // Journée de cours terminée : la liste commence demain.
  const dayOver = $derived.by(() => {
    const ev = byDay.get(today) ?? [];
    return ev.some((e) => e.kind === 'edt') && ev.every((e) => (e.end ?? e.start) <= app.now);
  });
  const allUpcoming = $derived([...byDay.entries()].filter(([k]) => (picked ? k === picked : dayOver ? k > today : k >= today)).sort(([a], [b]) => (a < b ? -1 : 1)));
  const upcoming = $derived(picked ? allUpcoming : allUpcoming.filter(([k]) => k < limit));
  const hidden = $derived(picked ? 0 : allUpcoming.length - upcoming.length);
  const overdue = $derived(picked ? [] : (events ?? []).filter((e) => e.overdue && e.kind !== 'edt' && dayKeyOf(e.start) < today));
  const target = (e) => (e.assignmentId ? { href: `#/a/${e.assignmentId}`, newTab: false } : ecampusLink(e.url));
  const KIND = { due: 'À rendre', open: 'Ouverture', close: 'Fermeture', course: 'Cours', user: 'Perso', site: 'Site', perso: 'Tâche perso' };
  // Une tâche personnelle ouvre sa feuille, pas une page.
  const openTask = (ref) => (ui.task = app.data?.personal?.find((t) => t.ref === ref) ?? null);
  const inMonth = (k) => k.slice(0, 7) === ref.slice(0, 7);
</script>

<section class="screen page-inner" aria-label="Agenda">
  <header class="appbar">
    <div class="grow"><h1>Agenda</h1></div>
    {#if offWeek || picked}<button class="btn sm" onclick={goToday}>Aujourd'hui</button>{/if}
    <SettingsButton />
  </header>
  {#if error}<div class="empty"><b>{error}</b></div>{/if}

  <div class="monthbar">
    <button class="ttl" aria-expanded={expanded} onclick={() => (expanded = !expanded)}>{title}<Icon name="chev" /></button>
    <button class="iconbtn" aria-label="Précédent" onclick={() => shift(-1)}><Icon name="back" /></button>
    <button class="iconbtn flip" aria-label="Suivant" onclick={() => shift(1)}><Icon name="back" /></button>
  </div>
  <div class="strip" role="group" aria-label={expanded ? `Jours de ${title}` : `Semaine du ${dayName(cells[0])}`}>
    {#each ['L', 'M', 'M', 'J', 'V', 'S', 'D'] as d}<span class="dow" aria-hidden="true">{d}</span>{/each}
    {#each cells as k (k)}
      {@const ev = byDay.get(k) ?? []}
      <button class="day" class:today={k === today} class:picked={k === picked} class:has={ev.length} class:out={expanded && !inMonth(k)} onclick={() => (picked = picked === k ? null : k)} aria-pressed={k === picked} aria-current={k === today ? 'date' : undefined} aria-label={`${dayName(k)}${ev.length ? `, ${ev.length} événement${ev.length > 1 ? 's' : ''}` : ''}`}>
        {Number(k.slice(8))}
        <span class="dots">{#each ev.slice(0, 3) as e}<i class="dot" class:due={colorOf(e) === 'var(--ac)'} style="--c:{colorOf(e)}"></i>{/each}</span>
      </button>
    {/each}
  </div>

  {#if overdue.length}
    <h2 class="grp late plain">En retard <span class="n">{overdue.length}</span></h2>
    <div class="group">{#each overdue as e (e.id)}
      {#if e.taskId}
        <button class="evrow" onclick={() => openTask(e.taskId)}><div class="grow"><b>{e.name}</b><p>{[e.course, `${dayLabel(e.start, app.now)} ${time(e.start)}`, KIND.perso].filter(Boolean).join(' · ')}</p></div><StateChip state={e.state} /></button>
      {:else}
        <a class="evrow" href={target(e).href} use:link target={target(e).newTab ? '_blank' : undefined} rel="noopener"><div class="grow"><b>{e.name}</b><p>{[e.course, `${dayLabel(e.start, app.now)} ${time(e.start)}`].filter(Boolean).join(' · ')}</p></div><StateChip state={e.state} /></a>
      {/if}
    {/each}</div>
  {/if}

  {#each upcoming as [k, list] (k)}
    <h2 class="grp plain">{dayLabel(list[0].start, app.now)} <span class="n">{list.length}</span></h2>
    <div class="group">{#each list as e (e.id)}
      {#if e.kind === 'edt'}
        <div class="evrow edt" class:exam={isExam(e)}>
          <span class="slot">{time(e.start)}<small>{time(e.end)}</small></span>
          <div class="grow"><b>{e.name}</b><p>{[isExam(e) ? '' : e.type, e.location].filter(Boolean).join(' · ')}</p>{#if e.teacher}<p>{e.teacher}</p>{/if}</div>
          {#if isExam(e)}<span class="chipx sm exam">{e.type}</span>{/if}
        </div>
      {:else if e.taskId}
        <button class="evrow" onclick={() => openTask(e.taskId)}>
          <span class="slot">{time(e.start)}</span>
          <div class="grow"><b>{e.name}</b><p>{[e.course, KIND.perso].filter(Boolean).join(' · ')}</p></div>
          <StateChip state={e.state} />
        </button>
      {:else}
        <a class="evrow" href={target(e).href} use:link target={target(e).newTab ? '_blank' : undefined} rel="noopener">
          <span class="slot">{time(e.start)}</span>
          <div class="grow"><b>{e.name}</b><p>{e.course} · {KIND[e.kind] ?? e.kind}</p></div>
          <StateChip state={e.state} />
        </a>
      {/if}
    {/each}</div>
  {/each}
  {#if hidden > 0}<p class="more"><button class="btn block" onclick={() => (horizon += 14)}>Afficher 14 jours de plus</button></p>{/if}
  {#if events && !upcoming.length && !overdue.length}<div class="empty"><Icon name="cal" /><b>{picked ? 'Rien ce jour-là' : 'Rien à venir'}</b></div>{/if}
</section>
