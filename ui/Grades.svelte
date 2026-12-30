<script>
  // Notes : bulletin ScoDoc (moyenne générale, compétences, ressources et SAÉ, détail des évaluations).
  import Icon from './Icon.svelte';
  import SettingsButton from './SettingsButton.svelte';
  import { app, ui, loadOverview, activerNotes, textes } from '$plateforme';
  import { route } from './nav.svelte.js';
  import { pull } from './pull.js';
  import { dayLabel, time } from './format.js';
  import GradeSpread from './GradeSpread.svelte';
  import { absenceDays, absenceHours, amount, toJustify } from '../core/absences.mjs';

  let data = $state(null);
  let error = $state('');
  let sem = $state(null);
  let busy = $state(false);
  let pulled = $state(0);
  let refreshError = $state('');
  // Matières dépliées ou repliées à la main : gardées quand le bulletin est relu.
  let unfolded = $state({});
  // Absences repliées par défaut.
  let absOpen = $state(false);

  $effect(() => {
    ui.rev; ui.sync;
    const q = sem ? `?sem=${encodeURIComponent(sem)}` : '';
    fetch(`/api/grades${q}`).then((r) => r.json()).then((j) => { data = j; error = ''; }).catch(() => (error = 'Impossible de charger les notes.'));
  });

  // Tirer pour actualiser : relit seulement le bulletin, sans attendre la synchro d'eCampus.
  async function refresh() {
    if (busy || !data?.status.configured) return;
    busy = true; refreshError = '';
    try {
      const r = await fetch('/api/grades/sync', { method: 'POST' });
      if (!r.ok) refreshError = (await r.json().catch(() => ({}))).error ?? 'Actualisation impossible.';
      ui.rev++;
    } finally { busy = false; }
  }

  const b = $derived(data?.bulletin ?? null);
  const fmt = (n) => (n == null ? '–' : n.toFixed(2).replace('.', ','));
  // Coefficients et poids : 1, 0,5, 0,33.
  const short = (n) => String(Math.round(n * 100) / 100).replace('.', ',');
  const fDate = new Intl.DateTimeFormat('fr-FR', { timeZone: 'Europe/Paris', day: 'numeric', month: 'short' });
  const date = (d) => { const t = d ? Date.parse(d) : NaN; return Number.isNaN(t) ? '' : fDate.format(new Date(t)); };
  // Sous 10 seulement : rouge, toujours avec la mention écrite (jamais la couleur seule).
  const tone = (n) => (n != null && n < 10 ? 'late' : '');
  // Évaluations rendues : note chiffrée ou mention (Absent, Excusé…).
  const graded = (m) => m.evaluations.filter((e) => e.note != null || e.mark).length;
  const rank = (r) => String(r.value).replace(/ ex$/, ' ex æquo');
  const groups = $derived(b ? [['ressource', 'Ressources'], ['sae', 'SAÉ']].map(([k, label]) => ({ k, label, rows: b.modules.filter((m) => m.kind === k) })).filter((g) => g.rows.length) : []);
  const sub = $derived(b ? [b.titre, b.semestre?.annee].filter(Boolean).join(' · ') : '');
  const synced = $derived(data?.status.synced ? `Mis à jour ${dayLabel(data.status.synced, app.now).toLowerCase()}, ${time(data.status.synced)}` : '');
  // Absences du semestre choisi (null : non publiées par l'IUT). Résumé : « 2 à justifier · 3 justifiées · 1 retard ».
  const abs = $derived(b?.absences ?? null);
  const plural = (n, word) => `${n} ${word}${n > 1 ? 's' : ''}`;
  const absCounts = $derived.by(() => {
    const list = abs?.list ?? [];
    const justified = list.filter((a) => a.statut === 'absent' && a.justifie).length;
    const late = list.filter((a) => a.statut === 'retard').length;
    return { todo: list.filter(toJustify).length, rest: [justified ? plural(justified, 'justifiée') : '', late ? plural(late, 'retard') : ''].filter(Boolean).join(' · ') };
  });
  // Tirer pour relire : au doigt seulement.
  const touch = navigator.maxTouchPoints > 0;

  // Écran Notes affiché avec des notes nouvelles : elles restent marquées pendant cette visite, puis comptent comme vues
  // (pastille de l'onglet retirée).
  $effect(() => {
    if (route.hash !== '#/grades' || !app.data?.setup?.notesNew || !data?.bulletin) return;
    const t = setTimeout(() => fetch('/api/grades/seen', { method: 'POST' }).then(() => loadOverview()).catch(() => {}), 1500);
    return () => clearTimeout(t);
  });
</script>

{#snippet line(e)}
  <div class="main"><span>{e.description}{#if e.fresh}<span class="chipx new sm">Nouveau</span>{/if}</span><small>{[date(e.date), e.coef != null ? `coef. ${short(e.coef)}` : ''].filter(Boolean).join(' · ')}</small></div>
  {#if e.mark}
    <span class="chipx">{e.mark}</span>
  {:else}
    <div class="when {tone(e.note)}"><b class:none={e.note == null}>{e.note == null ? 'Pas de note' : fmt(e.note)}</b>{#if e.moy != null}<small>promo {fmt(e.moy)}</small>{/if}</div>
  {/if}
{/snippet}

<main class="screen page-inner" aria-label="Notes" use:pull={{ onrefresh: refresh, indicator: (v) => (pulled = v) }} style="--pull:{pulled}">
  <header class="appbar"><div class="grow"><h1>Notes</h1>{#if sub}<div class="sub">{sub}</div>{/if}</div><SettingsButton /></header>
  {#if error}<div class="empty"><b>{error}</b></div>{/if}

  {#if data && !data.status.configured}
    <div class="empty">
      <Icon name="grade" />
      <b>Notes non activées</b>
      <span>{textes.notesInactives}</span>
      <button class="btn pri gact" onclick={activerNotes}>Activer les notes</button>
    </div>
  {:else if data}
    {#if data.status.blocked}
      <div class="banner err" role="status">Ton mot de passe universitaire a changé ? L'appli ne l'envoie plus, pour ne pas bloquer ton compte. Reconnecte-toi pour le mettre à jour. <button class="linkbtn" onclick={activerNotes}>Se reconnecter</button></div>
    {:else if refreshError || data.status.error}
      <p class="banner err" role="status">Bulletin non mis à jour : {refreshError || data.status.error}</p>
    {/if}
    {#if busy}<p class="banner" role="status">Lecture du bulletin…</p>{/if}

    {#if data.semesters?.length > 1}
      <div class="chipbar" role="group" aria-label="Semestre">
        {#each data.semesters as s (s.id)}
          <button class="chip" aria-pressed={(sem ?? data.semesters[0].id) === s.id} onclick={() => (sem = s.id)}>{s.titre}</button>
        {/each}
      </div>
    {/if}

    {#if b}
      {#if !b.publie}<p class="banner">Le bulletin de ce semestre n'est pas encore publié par le secrétariat.</p>{/if}
      <section class="gsum" aria-label="Moyenne générale">
        <div class="gmain">
          <span class="kind">Moyenne générale</span>
          <b class="count {tone(b.moyenne)}">{fmt(b.moyenne)}<small>/ 20</small></b>
          {#if tone(b.moyenne)}<span class="chipx late sm">Sous 10</span>{/if}
        </div>
        {#if b.rang?.value}
          <div class="gside"><span class="kind">Rang dans la promo</span><b class="count rk">{String(b.rang.value).replace(/ ex$/, '')}<small>/ {b.rang.total}</small></b></div>
        {/if}
        {#if synced}<p class="gsync">Bulletin ScoDoc · {synced.charAt(0).toLowerCase() + synced.slice(1)}</p>{/if}
      </section>

      {#if abs && !abs.list.length}
        <div class="group gabs"><div class="item"><div class="main"><span class="t">Absences et retards</span><span class="s">Aucune absence</span></div></div></div>
      {:else if abs}
        <details class="group gabs" bind:open={absOpen}>
          <summary class="item chev">
            <div class="main"><span class="t">Absences et retards</span><span class="s">{#if absCounts.todo}<span class="todo">{absCounts.todo} à justifier</span>{/if}{absCounts.todo && absCounts.rest ? ' · ' : ''}{absCounts.rest}</span></div>
            <span></span><Icon name="chev" />
          </summary>
          {#if abs.totaux}
            <!-- Mêmes totaux que le site des bulletins : retards non justifiés seulement. -->
            <dl class="gstat">
              <div><dt>Injustifiées</dt><dd>{amount(abs.totaux.injustifie, abs.totaux.unit)}</dd></div>
              <div><dt>Justifiées</dt><dd>{amount(abs.totaux.justifie, abs.totaux.unit)}</dd></div>
              <div><dt>Retards</dt><dd>{abs.list.filter((a) => a.statut === 'retard' && !a.justifie).length}</dd></div>
            </dl>
          {/if}
          <ul>
            {#each abs.list as a, i (i)}
              <li class="item">
                <div class="main"><span class="t">{absenceDays(a)}</span><span class="s">{[absenceHours(a), a.matiere].filter(Boolean).join(' · ')}</span></div>
                <div class="when">
                  <b>{a.statut === 'retard' ? 'Retard' : 'Absence'}</b>
                  {#if toJustify(a)}<span class="chipx late sm">À justifier</span>{:else if a.justifie}<small>{a.statut === 'retard' ? 'Justifié' : 'Justifiée'}</small>{/if}
                </div>
              </li>
            {/each}
          </ul>
        </details>
      {/if}

      {#if b.ues.length}
        <h2 class="grp">Compétences <span class="n">{b.ues.length}</span></h2>
        <div class="group">
          {#each b.ues as u (u.code)}
            <div class="item">
              <div class="main"><span class="t">{u.titre}</span>{#if u.rang?.value || u.ects != null || tone(u.moyenne)}<span class="s">{[tone(u.moyenne) ? 'Sous 10' : '', u.rang?.value ? `Rang ${rank(u.rang)}${u.rang.total ? ` sur ${u.rang.total}` : ''}` : '', u.ects != null ? `${short(u.ects)} ECTS` : ''].filter(Boolean).join(' · ')}</span>{/if}</div>
              <div class="when {tone(u.moyenne)}"><b>{fmt(u.moyenne)}</b>{#if u.stats?.moy != null}<small>promo {fmt(u.stats.moy)}</small>{/if}</div>
            </div>
          {/each}
        </div>
      {/if}

      {#each groups as g (g.k)}
        <h2 class="grp">{g.label} <span class="n">{g.rows.length}</span></h2>
        <div class="group">
          {#each g.rows as m (m.raw)}
            <details class="gmod" open={unfolded[m.raw] ?? m.fresh} ontoggle={(ev) => (unfolded[m.raw] = ev.currentTarget.open)}>
              <summary class="item chev">
                <div class="main"><span class="t">{m.code} · {m.titre}{#if m.fresh}<span class="chipx new sm">Nouveau</span>{/if}</span><span class="s">{[graded(m) ? `${graded(m)} résultat${graded(m) > 1 ? 's' : ''} sur ${m.evaluations.length}` : m.evaluations.length ? 'Pas encore de note' : 'Aucune évaluation', m.computed ? 'moyenne indicative' : ''].filter(Boolean).join(' · ')}</span></div>
                <div class="when {tone(m.moyenne)}"><b class:none={m.moyenne == null}>{fmt(m.moyenne)}</b>{#if m.stats?.moy != null}<small>promo {fmt(m.stats.moy)}</small>{/if}</div>
                <Icon name="chev" />
              </summary>
              {#each m.evaluations as e (e.id)}
                <div class="gev">
                  {#if e.max != null || e.poids?.length}
                    <details>
                      <summary class="geval">{@render line(e)}<Icon name="chev" /></summary>
                      <div class="gdet">
                        {#if e.max != null}
                          <dl class="gstat">
                            <div><dt>Plus basse</dt><dd>{fmt(e.min)}</dd></div>
                            <div><dt>Moyenne</dt><dd>{fmt(e.moy)}</dd></div>
                            <div><dt>Plus haute</dt><dd>{fmt(e.max)}</dd></div>
                          </dl>
                          <GradeSpread id={e.id} note={e.note} rev={[e.note, e.min, e.moy, e.max].join()} />
                        {/if}
                        {#if e.poids?.length}
                          <h3>Poids par compétence</h3>
                          <dl class="gpoids">
                            {#each e.poids as p (p.code)}<div><dt>{p.titre}</dt><dd>{short(p.value)}</dd></div>{/each}
                          </dl>
                        {/if}
                      </div>
                    </details>
                  {:else}
                    <div class="geval">{@render line(e)}</div>
                  {/if}
                </div>
              {:else}
                <p class="geval none">Aucune évaluation pour l'instant.</p>
              {/each}
            </details>
          {/each}
        </div>
      {/each}
      <p class="glegend">« promo » : moyenne de ta promotion. « moyenne indicative » : calculée par l'appli avec les coefficients, ScoDoc n'en donne pas pour les ressources.{touch ? ' Tire vers le bas pour relire le bulletin.' : ''}</p>
    {:else if !data.status.error}
      <div class="empty"><Icon name="grade" /><b>Pas encore de bulletin</b><span>Il apparaît ici après la prochaine synchronisation.{touch ? ' Tire vers le bas pour le lire tout de suite.' : ''}</span></div>
    {/if}
  {/if}
</main>
