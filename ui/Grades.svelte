<script>
  // Notes : bulletin ScoDoc (moyenne générale, compétences, ressources et SAÉ, détail des évaluations).
  import Icon from './Icon.svelte';
  import SettingsButton from './SettingsButton.svelte';
  import { app, ui, loadOverview, activerNotes, textes } from '$plateforme';
  import { route } from './nav.svelte.js';
  import { pull } from './pull.js';
  import { dayLabel, time } from './format.js';
  import GradeSpread from './GradeSpread.svelte';
  import GithubPill from './GithubPill.svelte';
  import { absenceDays, absenceHours, amount, toJustify } from '../core/absences.mjs';
  import { simulate, parseNote, parseCoef } from '../core/simulate.mjs';
  import { tick } from 'svelte';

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

  // ---- Simulation : des notes saisies à la main, jamais enregistrées ni envoyées ----
  let simulating = $state(false);
  let typed = $state({}); // « module/évaluation » → texte saisi
  let added = $state([]); // notes ajoutées : { key, module, coef, note } en texte
  let serial = 0;
  let quitButton = $state(null);
  let simButton = $state(null);
  const edits = $derived(Object.fromEntries(Object.entries(typed).map(([k, v]) => [k, parseNote(v)]).filter(([, v]) => v != null)));
  const extra = $derived(added.map((a) => ({ module: a.module, coef: parseCoef(a.coef), note: parseNote(a.note) })));
  const sim = $derived(simulating && b ? simulate(b, edits, extra) : null);
  const general = $derived(sim?.general);
  const generalShown = $derived(sim ? sim.general.value : b?.moyenne ?? null);
  const delta = (d) => (d > 0 ? `+${fmt(d)}` : `−${fmt(-d)}`);
  // Chiffre qui n'est pas de ScoDoc : changé par la saisie, ou moyenne que ScoDoc ne donnait pas encore.
  const changed = (r, ref) => !!r && !r.reason && r.value != null && (ref == null || r.delta !== 0);
  const bad = (text, parse) => !!text?.trim() && parse(text) == null;
  async function startSim() {
    simulating = true;
    await tick();
    quitButton?.focus();
  }
  async function quitSim() {
    simulating = false; typed = {}; added = [];
    await tick();
    simButton?.focus({ preventScroll: true });
  }
  async function addNote(ev, module) {
    const box = ev.currentTarget.parentElement;
    added.push({ key: ++serial, module, coef: '1', note: '' });
    await tick();
    box.querySelector(`[data-added="${serial}"]`)?.focus();
  }
  async function removeNote(ev, key) {
    const box = ev.currentTarget.closest('details');
    added = added.filter((a) => a.key !== key);
    await tick();
    box?.querySelector('.addnote')?.focus();
  }

  // Écran Notes affiché avec des notes nouvelles : elles restent marquées pendant cette visite, puis comptent comme vues
  // (pastille de l'onglet retirée).
  $effect(() => {
    if (route.hash !== '#/grades' || !app.data?.setup?.notesNew || !data?.bulletin) return;
    const t = setTimeout(() => fetch('/api/grades/seen', { method: 'POST' }).then(() => loadOverview()).catch(() => {}), 1500);
    return () => clearTimeout(t);
  });
</script>

{#snippet average(r, ref, stats)}
  <b class="{tone(sim ? r.value : ref)}" class:none={(sim ? r.value : ref) == null}>{fmt(sim ? r.value : ref)}</b>
  {#if sim && changed(r, ref)}{#if r.delta}<small class="delta">{delta(r.delta)}</small>{/if}<small class="simtag">simulation</small>
  {:else if stats?.moy != null}<small>promo {fmt(stats.moy)}</small>{/if}
{/snippet}

{#snippet simline(m, e)}
  {@const key = `${m.raw}/${e.id}`}
  {@const wrong = bad(typed[key], parseNote)}
  <div class="geval sim">
    <div class="main">
      <span>{e.description}</span>
      <small>{[date(e.date), e.coef != null ? `coef. ${short(e.coef)}` : '', e.mark ?? ''].filter(Boolean).join(' · ')}</small>
      {#if wrong}<small class="simerr" id="err-{key}">Une note va de 0 à 20.</small>
      {:else if edits[key] != null && edits[key] !== (e.note ?? (e.zero ? 0 : null))}<small class="simtag">simulation{e.note != null ? `, vraie note ${fmt(e.note)}` : ''}</small>{/if}
    </div>
    <input class="simin" inputmode="decimal" autocomplete="off" enterkeyhint="done" aria-label="Note simulée : {e.description}, {m.code}" aria-invalid={wrong} aria-describedby={wrong ? `err-${key}` : undefined}
      value={typed[key] ?? (e.note != null ? short(e.note) : '')} placeholder={e.note != null ? short(e.note) : 'Note'} oninput={(ev) => (typed[key] = ev.currentTarget.value)} />
  </div>
{/snippet}

{#snippet line(e)}
  <div class="main"><span>{e.description} {#if e.fresh}<span class="chipx new sm">Nouveau</span>{/if}</span><small>{[date(e.date), e.coef != null ? `coef. ${short(e.coef)}` : ''].filter(Boolean).join(' · ')}</small></div>
  {#if e.mark}
    <span class="chipx">{e.mark}</span>
  {:else}
    <div class="when {tone(e.note)}"><b class:none={e.note == null}>{e.note == null ? 'Pas de note' : fmt(e.note)}</b>{#if e.moy != null}<small>promo {fmt(e.moy)}</small>{/if}</div>
  {/if}
{/snippet}

<section class="screen page-inner" aria-label="Notes" use:pull={{ onrefresh: refresh, indicator: (v) => (pulled = v) }} style="--pull:{pulled}">
  <header class="appbar"><div class="grow"><h1>Notes</h1>{#if sub}<div class="sub">{sub}</div>{/if}</div><SettingsButton /></header>
  {#if sim}
    <div class="simbar" role="region" aria-label="Simulation en cours">
      <div class="simbox">
        <p role="status"><b>Simulation</b> {#if sim.general.value != null}: moyenne générale <b class="simval">{fmt(sim.general.value)}</b>{#if sim.general.delta}, {delta(sim.general.delta)}{/if}{:else}: pas de moyenne générale simulée{/if}<small>Rien n'est enregistré ni envoyé.</small></p>
        <button class="btn sm" bind:this={quitButton} onclick={quitSim}>Quitter</button>
      </div>
    </div>
  {/if}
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

    {#if data.semesters?.length > 1 && !sim}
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
          <span class="kind">Moyenne générale{changed(general, b.moyenne) ? ' · simulation' : ''}</span>
          <b class="count {tone(generalShown)}">{fmt(generalShown)}<small>/ 20</small></b>
          {#if changed(general, b.moyenne) && general.delta}<span class="simdelta">{delta(general.delta)}</span>{/if}
          {#if tone(generalShown)}<span class="chipx late sm">Sous 10</span>{/if}
        </div>
        {#if b.rang?.value && !sim}
          <div class="gside"><span class="kind">Rang dans la promo</span><b class="count rk">{String(b.rang.value).replace(/ ex$/, '')}<small>/ {b.rang.total}</small></b></div>
        {/if}
        {#if general?.reason}<p class="gsync">Pas de moyenne simulée. {general.reason}{b.moyenne != null ? ` ScoDoc : ${fmt(b.moyenne)}.` : ''}</p>{/if}
        {#if synced}<p class="gsync">Bulletin ScoDoc · {synced.charAt(0).toLowerCase() + synced.slice(1)}</p>{/if}
        {#if !sim && (b.ues.length || b.modules.length) && b.ues.every((u) => u.coefs)}<button class="btn sm simgo" bind:this={simButton} onclick={startSim}>Simuler</button>{/if}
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
            {@const r = sim?.ues[u.code]}
            {@const shown = r ? r.value : u.moyenne}
            <div class="item">
              <div class="main"><span class="t">{u.titre}</span>{#if r?.reason}<span class="s simwhy">Pas de moyenne simulée. {r.reason} ScoDoc : {fmt(u.moyenne)}.</span>{:else if (u.rang?.value && !sim) || u.ects != null || tone(shown)}<span class="s">{[tone(shown) ? 'Sous 10' : '', u.rang?.value && !sim ? `Rang ${rank(u.rang)}${u.rang.total ? ` sur ${u.rang.total}` : ''}` : '', u.ects != null ? `${short(u.ects)} ECTS` : ''].filter(Boolean).join(' · ')}</span>{/if}</div>
              <div class="when {tone(shown)}">{#if r}{@render average(r, u.moyenne, u.stats)}{:else}<b>{fmt(u.moyenne)}</b>{#if u.stats?.moy != null}<small>promo {fmt(u.stats.moy)}</small>{/if}{/if}</div>
            </div>
          {/each}
        </div>
      {/if}

      {#each groups as g (g.k)}
        <h2 class="grp">{g.label} <span class="n">{g.rows.length}</span></h2>
        <div class="group">
          {#each g.rows as m (m.raw)}
            {@const r = sim?.modules[m.raw]}
            <details class="gmod" open={unfolded[m.raw] ?? m.fresh} ontoggle={(ev) => (unfolded[m.raw] = ev.currentTarget.open)}>
              <summary class="item chev">
                <div class="main"><span class="t">{m.code} · {m.titre} {#if m.fresh}<span class="chipx new sm">Nouveau</span>{/if}</span><span class="s">{[graded(m) ? `${graded(m)} résultat${graded(m) > 1 ? 's' : ''} sur ${m.evaluations.length}` : m.evaluations.length ? 'Pas encore de note' : 'Aucune évaluation', m.computed ? 'moyenne indicative' : ''].filter(Boolean).join(' · ')}</span></div>
                <div class="when {tone(r ? r.value : m.moyenne)}">{@render average(r, m.moyenne, m.stats)}</div>
                <Icon name="chev" />
              </summary>
              {#if r && !r.exact}<p class="geval none">ScoDoc ne compte pas cette ressource comme l'appli : la modifier retire la moyenne simulée de ses compétences.</p>{/if}
              {#each m.evaluations as e (e.id)}
                <div class="gev">
                  {#if sim}
                    {@render simline(m, e)}
                  {:else}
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
                  {/if}
                </div>
              {:else}
                <p class="geval none">Aucune évaluation pour l'instant.</p>
              {/each}
              {#if sim}
                <div class="gev simadd">
                  {#each added.filter((a) => a.module === m.raw) as a, i (a.key)}
                    {@const wrongNote = bad(a.note, parseNote)}
                    {@const wrongCoef = parseCoef(a.coef) == null}
                    <div class="geval sim added">
                      <div class="main">
                        <span>Note ajoutée {i + 1}</span>
                        <label class="coef">coef. <input class="simin" inputmode="decimal" autocomplete="off" bind:value={a.coef} aria-label="Coefficient de la note ajoutée {i + 1}, {m.code}" aria-invalid={wrongCoef} aria-describedby={wrongCoef ? `errc-${a.key}` : undefined} /></label>
                        {#if wrongCoef}<small class="simerr" id="errc-{a.key}">Un coefficient est plus grand que 0.</small>{/if}
                        {#if wrongNote}<small class="simerr" id="errn-{a.key}">Une note va de 0 à 20.</small>{:else}<small class="simtag">simulation</small>{/if}
                      </div>
                      <input class="simin" inputmode="decimal" autocomplete="off" enterkeyhint="done" data-added={a.key} bind:value={a.note} placeholder="Note" aria-label="Note ajoutée {i + 1}, {m.code}" aria-invalid={wrongNote} aria-describedby={wrongNote ? `errn-${a.key}` : undefined} />
                      <button class="iconbtn" aria-label="Retirer la note ajoutée {i + 1}, {m.code}" onclick={(ev) => removeNote(ev, a.key)}><Icon name="x" /></button>
                    </div>
                  {/each}
                  <button class="linkbtn addnote" onclick={(ev) => addNote(ev, m.raw)}>Ajouter une note</button>
                </div>
              {/if}
            </details>
          {/each}
        </div>
      {/each}
      {#if sim}<p class="glegend">« simulation » : calculé par l'appli avec tes notes saisies, d'après la formule de ScoDoc. Le jury seul fait foi. Une note ajoutée compte dans toutes les compétences de sa ressource.</p>{/if}
      <p class="glegend">« promo » : moyenne de ta promotion. « moyenne indicative » : calculée par l'appli avec les coefficients, ScoDoc n'en donne pas pour les ressources.{touch ? ' Tire vers le bas pour relire le bulletin.' : ''}</p>
      <p class="glegend gcredit"><span>Notes lues via Scodoc_Notes, de SebL68</span><GithubPill href="https://github.com/SebL68/Scodoc_Notes" name="Scodoc_Notes sur GitHub" /></p>
    {:else if !data.status.error}
      <div class="empty"><Icon name="grade" /><b>Pas encore de bulletin</b><span>Il apparaît ici après la prochaine synchronisation.{touch ? ' Tire vers le bas pour le lire tout de suite.' : ''}</span></div>
    {/if}
  {/if}
</section>
