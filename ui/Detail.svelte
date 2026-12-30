<script>
  import Icon from './Icon.svelte';
  import FileIcon from './FileIcon.svelte';
  import StateChip from './StateChip.svelte';
  import { app, loadOverview, ui, Deposit, vignette } from '$plateforme';
  import { back, go } from './nav.svelte.js';
  import { setDone } from './done.js';
  import { markdown } from './markdown.js';
  import { ecampusLink } from './ecampus.js';
  import { longDateTime, shortDate, shortCountdown, urgency, bytes, offLabel } from './format.js';

  let { id } = $props();
  let d = $state(null);
  let error = $state('');
  let saved = $state('');
  let more = $state(false);
  let noteView = $state(false);
  let timer;

  $effect(() => {
    const current = id; ui.rev;
    d = null; error = ''; saved = ''; more = false; noteView = false;
    fetch(`/api/assignments/${current}`)
      .then((r) => (r.ok ? r.json() : Promise.reject(r.status)))
      .then((j) => { if (current === id) d = j; })
      .catch(() => { error = 'Impossible de charger ce devoir.'; });
  });

  async function reload() {
    const r = await fetch(`/api/assignments/${id}`);
    if (r.ok) d = await r.json();
    loadOverview();
  }

  function onNote(e) {
    d.note = e.target.value;
    saved = 'Enregistrement…';
    clearTimeout(timer);
    const body = d.note, target = id;
    timer = setTimeout(async () => {
      const r = await fetch(`/api/assignments/${target}/note`, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ body }) });
      saved = r.ok ? 'Enregistré' : "Échec de l'enregistrement";
    }, 600);
  }

  // « Fait » : sur grand écran, la fiche ouverte d'office suivrait le devoir suivant ; son adresse la garde ouverte pour annuler.
  let marking = $state(false);
  let markError = $state('');
  let said = $state('');
  async function mark(done) {
    marking = true;
    go(`#/a/${id}`, { replace: true });
    said = markError = '';
    if (await setDone('assign', id, done)) { await reload(); said = done ? 'Marqué comme fait.' : 'De nouveau à rendre.'; } else markError = "Échec : rien n'a changé. Réessaie.";
    marking = false;
  }

  // Barre d'action du dépôt affichée : le contenu garde de la place sous elle.
  let bar = $state(false);

  // Ouverture par « Déposer » depuis l'accueil : la fiche s'ouvre sur le dépôt.
  let depotEl = $state();
  $effect(() => { if (d && depotEl && ui.focusDeposit) { ui.focusDeposit = false; requestAnimationFrame(() => depotEl.scrollIntoView({ block: 'start', behavior: 'instant' })); } });

  const open = $derived(!!d && d.state !== 'rendu' && d.state !== 'fait');
  const urg = $derived(open ? urgency(d.duedate, app.now) : '');
  const longIntro = $derived((d?.intro ?? '').replace(/<[^>]*>/g, '').length > 280);
</script>

<article class="detail" aria-label="Détail du devoir">
  <p class="vh" role="status">{said}</p>
  <header class="appbar sub-page">
    <button class="iconbtn back" aria-label="Retour" onclick={() => back('#/')}><Icon name="back" /></button>
    <div class="grow"></div>
    {#if d}{@const l = ecampusLink(d.ecampusUrl)}<a class="iconbtn" href={l.href} target={l.newTab ? '_blank' : undefined} rel="noopener noreferrer" aria-label="Ouvrir sur eCampus"><Icon name="ext" /></a>{/if}
  </header>

  <div class="body" class:withbar={bar}>
    {#if error}
      <p class="empty">{error}</p>
    {:else if !d}
      <div class="sk title"></div><div class="sk tall"></div>
    {:else}
      <div class="crumb">{d.course}</div>
      <h1 class="dtitle">{#each d.name.split('_') as part, i}{#if i}_<wbr>{/if}{part}{/each}</h1>

      {#if d.gone}<p class="banner info">Ce devoir n'est plus sur eCampus. Ta note reste ici.</p>{/if}
      <section class="panel due" aria-label="Échéance et statut">
        <div class="r">
          <div><span class="v">{longDateTime(d.duedate).replace(/ \d{4},/, ',')}</span><span class="l">Échéance</span></div>
          {#if open}<b class="left {urg}">{shortCountdown(d.duedate, app.now)}</b>{/if}
        </div>
        {#if d.dueBefore}<span class="muted">Échéance prolongée. Avant : {longDateTime(d.dueBefore).replace(/ \d{4},/, ',')}</span>{/if}
        <div class="r"><StateChip state={d.state} />{#if d.state !== 'rendu'}<button class="tbtn" disabled={marking} onclick={() => mark(open)}>{open ? 'Marquer comme fait' : 'Annuler'}</button>{/if}</div>
        {#if d.state === 'fait'}<span class="muted">Noté dans l'appli seulement : sur eCampus, ce devoir n'est pas rendu.</span>{/if}
        {#if markError}<span class="muted" role="alert">{markError}</span>{/if}
        {#if d.cutoff && d.cutoff !== d.duedate}<span class="muted">Date limite : {longDateTime(d.cutoff).replace(/ \d{4},/, ',')}</span>{/if}
        {#if d.allowfrom}<span class="muted">Ouvert le {shortDate(d.allowfrom).split(',')[0]}</span>{/if}
      </section>

      {#if d.feedback}
        <h2 class="sec">Retour du professeur</h2>
        {#if d.feedback.grade}
          <div class="panel result">
            <div><span class="v">{d.feedback.grade}</span><span class="l">{d.feedback.date ? `Noté le ${shortDate(d.feedback.date).split(',')[0]}` : 'Note'}</span></div>
          </div>
        {/if}
        {#if d.feedback.comment}<div class="prose comment">{@html d.feedback.comment}</div>{/if}
        {#each d.feedback.files as f}
          <a class="file" href={f.url} target="_blank" rel="noopener"><FileIcon name={f.name} url={vignette(f)} /><span class="nm">{f.name}<small>{bytes(f.size)}{#if f.offline} · <span class="offl" class:mod={f.offline === 'modified'}>{offLabel(f)}</span>{/if}</small></span></a>
        {/each}
      {/if}

      {#if d.intro}
        <h2 class="sec">Consignes</h2>
        <div class="prose" class:clamp={longIntro && !more}>{@html d.intro}</div>
        {#if longIntro}<button class="linkbtn" onclick={() => (more = !more)}>{more ? 'Réduire' : 'Tout lire'}</button>{/if}
      {/if}

      {#if d.attachments.length}
        <h2 class="sec">Fichiers du professeur</h2>
        {#each d.attachments as f}
          <a class="file" href={f.url} target="_blank" rel="noopener"><FileIcon name={f.name} url={vignette(f)} /><span class="nm">{f.name}<small>{bytes(f.size)}{#if f.offline} · <span class="offl" class:mod={f.offline === 'modified'}>{offLabel(f)}</span>{/if}</small></span></a>
        {/each}
      {/if}

      <h2 class="sec" id="depot" bind:this={depotEl}>Ton dépôt</h2>
      {#if d.rules.files}
        {#key d.id}<Deposit {d} onsaved={reload} bind:bar />{/key}
      {:else}
        {#each d.submission.files as f}<a class="file" href={f.url} target="_blank" rel="noopener"><FileIcon name={f.name} url={vignette(f)} /><span class="nm">{f.name}<small>{bytes(f.size)}{#if f.offline} · <span class="offl" class:mod={f.offline === 'modified'}>{offLabel(f)}</span>{/if}</small></span></a>{/each}
        {#if !d.submission.files.length && !d.submission.text}<p class="hint-p">Rien n'est déposé pour l'instant.</p>{/if}
      {/if}
      {#if d.submission.text}<div class="prose small">{@html d.submission.text}</div>{/if}

      <div class="sechead"><h2 class="sec">Mes notes</h2>
        <div class="seg small" role="group" aria-label="Mode des notes" style="--n:2; --i:{noteView ? 1 : 0}"><button aria-pressed={!noteView} onclick={() => (noteView = false)}>Écrire</button><button aria-pressed={noteView} onclick={() => (noteView = true)}>Aperçu</button></div>
      </div>
      {#if noteView}
        <div class="prose note-view">{#if d.note.trim()}{@html markdown(d.note)}{:else}<span class="hint-p">Rien d'écrit pour l'instant.</span>{/if}</div>
      {:else}
        <textarea class="note" aria-label="Notes personnelles (markdown)" placeholder="Idées, liens, ce qu'il reste à faire…" value={d.note} oninput={onNote}></textarea>
      {/if}
      <p class="saved" aria-live="polite">{saved}</p>
    {/if}
  </div>
</article>
