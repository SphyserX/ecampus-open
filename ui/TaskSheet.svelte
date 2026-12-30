<script>
  // Feuille d'une tâche personnelle (core/personal.mjs) : ajout (ui.task = {}) ou modification (ui.task = la tâche).
  import { tick, untrack } from 'svelte';
  import Sheet from './Sheet.svelte';
  import { app, ui, loadOverview } from '$plateforme';
  import { route } from './nav.svelte.js';
  import { dayKeyOf, time } from './format.js';
  import { newUid } from '../core/uid.mjs';

  let title = $state('');
  let date = $state('');
  let hour = $state('');
  let courseId = $state(0);
  let id = $state(null); // null : ajout
  let uid = '';
  let errors = $state({});
  let failed = $state('');
  let busy = $state(false);
  let confirming = $state(false);
  let titleEl = $state();
  let dateEl = $state();
  let timeEl = $state();
  let confirmEl = $state();
  let deleteEl = $state();

  const courses = $derived(app.data?.courses ?? []);

  // Champs remplis à chaque ouverture ; ils restent affichés pendant la sortie de la feuille.
  $effect(() => { const t = ui.task; if (t) untrack(() => fill(t)); });
  function fill(t) {
    id = t.ref ?? null;
    title = t.name ?? '';
    date = t.duedate ? dayKeyOf(t.duedate) : '';
    const h = t.duedate ? time(t.duedate).replace('h', ':') : '';
    hour = h === '23:59' ? '' : h; // fin de journée : aucune heure choisie
    courseId = t.courseId ?? 0;
    uid = newUid();
    errors = {}; failed = ''; busy = false; confirming = false;
    if (id === null) tick().then(() => titleEl?.focus({ preventScroll: true }));
  }

  // Rappel d'une tâche touché (#/p/<numéro>) : sa feuille s'ouvre sur « À rendre ».
  $effect(() => {
    const ref = Number(route.hash.match(/^#\/p\/(\d+)/)?.[1]);
    if (ref) untrack(() => open(ref));
  });
  async function open(ref) {
    // Sans go() : l'arrivée sur le rappel est peut-être encore en transition, une seconde l'interromprait.
    history.replaceState(history.state, '', '#/');
    route.hash = '#/';
    await loadOverview();
    const t = app.data?.personal?.find((x) => x.ref === ref);
    if (t) ui.task = t;
  }

  const close = () => (ui.task = null);

  // Une date ou une heure à moitié saisie rend une valeur vide : seul le champ le sait.
  function check() {
    const e = {};
    if (!title.trim()) e.title = 'Écris un titre.';
    if (dateEl?.validity.badInput) e.date = 'Date incomplète.';
    else if (timeEl?.validity.badInput) e.date = 'Heure incomplète.';
    else if (hour && !date) e.date = 'Ajoute une date, ou efface l\'heure.';
    errors = e;
    if (e.title) titleEl?.focus();
    else if (e.date) (e.date.startsWith('Heure') ? timeEl : dateEl)?.focus();
    return !e.title && !e.date;
  }

  async function send(method, path, body, offline) {
    busy = true; failed = '';
    try {
      const r = await fetch(path, { method, headers: { 'content-type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) { failed = j.error ?? `Échec (${r.status})`; return; }
      await loadOverview();
      ui.rev++;
      close();
    } catch { failed = offline; } finally { busy = false; }
  }

  function submit(event) {
    event.preventDefault();
    if (busy || !check()) return;
    const body = { title, date, time: hour, courseId: Number(courseId) || null, uid };
    if (id === null) send('POST', '/api/tasks', body, 'Pas de connexion : la tâche n\'est pas ajoutée. Ta saisie est gardée, réessaie.');
    else send('PUT', `/api/tasks/${id}`, body, 'Pas de connexion : la tâche n\'est pas modifiée. Ta saisie est gardée, réessaie.');
  }

  // Suppression confirmée dans la feuille ; le focus suit la question, et revient si on annule.
  async function ask(on) {
    confirming = on; failed = '';
    await tick();
    (on ? confirmEl : deleteEl)?.focus();
  }
  const remove = () => send('DELETE', `/api/tasks/${id}`, null, 'Pas de connexion : la tâche n\'est pas supprimée. Réessaie.');
</script>

<Sheet open={!!ui.task} onclose={close} title={id === null ? 'Nouvelle tâche' : 'Tâche perso'}>
  <form class="task" novalidate onsubmit={submit}>
    <label for="task-title">Titre</label>
    <input id="task-title" class="field" type="text" maxlength="200" autocomplete="off" enterkeyhint="done" bind:this={titleEl} bind:value={title}
      aria-required="true" aria-invalid={errors.title ? 'true' : undefined} aria-describedby={errors.title ? 'task-title-error' : undefined} oninput={() => (errors.title = '')} />
    {#if errors.title}<p class="wrong" id="task-title-error">{errors.title}</p>{/if}

    <div class="when-row">
      <div>
        <label for="task-date">Date</label>
        <input id="task-date" class="field" type="date" min="2000-01-01" max="2099-12-31" bind:this={dateEl} bind:value={date}
          aria-invalid={errors.date ? 'true' : undefined} aria-describedby={errors.date ? 'task-date-error' : 'task-date-hint'} oninput={() => (errors.date = '')} />
      </div>
      <div>
        <label for="task-time">Heure</label>
        <input id="task-time" class="field" type="time" bind:this={timeEl} bind:value={hour} aria-describedby={errors.date ? 'task-date-error' : 'task-date-hint'} oninput={() => (errors.date = '')} />
      </div>
    </div>
    {#if errors.date}<p class="wrong" id="task-date-error">{errors.date}</p>{:else}<p class="help" id="task-date-hint">Facultatives. Sans heure : avant la fin de la journée.</p>{/if}

    <label for="task-course">Matière</label>
    <select id="task-course" class="field" bind:value={courseId}>
      <option value={0}>Aucune</option>
      {#each courses as c (c.id)}<option value={c.id}>{c.name}</option>{/each}
      {#if courseId && !courses.some((c) => c.id === courseId)}<option value={courseId}>Matière retirée d'eCampus</option>{/if}
    </select>

    {#if failed}<p class="banner err flush" role="alert">{failed}</p>{/if}
    <button class="btn pri block" disabled={busy}>{id === null ? (busy ? 'Ajout en cours…' : 'Ajouter') : (busy && !confirming ? 'Enregistrement…' : 'Enregistrer')}</button>
  </form>

  {#if id !== null}
    {#if confirming}
      <div class="confirm" role="group" aria-labelledby="task-confirm">
        <p id="task-confirm">Supprimer cette tâche ?</p>
        <div class="sheet-actions">
          <button class="btn" bind:this={confirmEl} onclick={() => ask(false)}>Annuler</button>
          <button class="btn danger" disabled={busy} onclick={remove}>Supprimer</button>
        </div>
      </div>
    {:else}
      <button class="tbtn danger delete" bind:this={deleteEl} onclick={() => ask(true)}>Supprimer la tâche</button>
    {/if}
  {/if}
</Sheet>

<style>
  .task label { display: block; margin: 0 0 6px; font-size: 14px; font-weight: 600; }
  .task .field { display: block; min-width: 0; color: var(--tx); }
  .task .field[aria-invalid] { box-shadow: inset 0 0 0 1.5px var(--late); }
  select.field { appearance: auto; }
  .when-row { display: grid; grid-template-columns: minmax(0, 3fr) minmax(0, 2fr); gap: 10px; }
  .task .help, .task .wrong { margin: -8px 0 14px; font-size: 14px; line-height: 1.35; }
  .task .help { color: var(--mu); }
  .task .wrong { color: var(--late); font-weight: 600; }
  .confirm { margin-top: 14px; }
  .confirm p { margin-bottom: 6px; color: var(--tx); font-weight: 600; }
  .delete { display: block; margin: 8px auto 0; padding: 0 12px; }
</style>
