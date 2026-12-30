<script>
  import Icon from './Icon.svelte';
  import FileIcon from './FileIcon.svelte';
  import StateChip from './StateChip.svelte';
  import Sheet from './Sheet.svelte';
  import { ui, loadOverview, vignette, FichiersCours } from '$plateforme';
  import SettingsButton from './SettingsButton.svelte';
  import { bytes, shortDate, offLabel } from './format.js';
  import { go, back, link, route } from './nav.svelte.js';
  import { ecampusLink } from './ecampus.js';

  let { id } = $props();
  let list = $state(null);
  let course = $state(null);
  let error = $state('');

  $effect(() => {
    ui.rev; ui.sync;
    fetch('/api/courses').then((r) => r.json()).then((j) => (list = j)).catch(() => (error = 'Impossible de charger les cours.'));
  });

  $effect(() => {
    const current = id; ui.rev; ui.sync;
    course = null;
    if (!current) return;
    fetch(`/api/courses/${current}`).then((r) => (r.ok ? r.json() : Promise.reject())).then((j) => { if (current === id) course = j; }).catch(() => (error = 'Impossible de charger ce cours.'));
  });

  // Section demandée par un résultat de recherche (#/courses/<cours>/s/<section>) : montrée une fois le cours affiché.
  let detailEl = $state();
  let shown = '';
  $effect(() => {
    const hash = route.hash, section = hash.match(/^#\/courses\/\d+\/s\/(\d+)/)?.[1];
    if (!section) { shown = ''; return; }
    if (course?.id !== id || !detailEl || shown === hash) return;
    requestAnimationFrame(() => {
      const h = detailEl.querySelector(`[data-sec="${section}"]`);
      if (!h) return;
      shown = hash;
      h.scrollIntoView({ block: 'start', behavior: 'instant' });
      h.focus({ preventScroll: true });
    });
  });

  let renaming = $state(false);
  let draft = $state('');
  let saving = $state(false);
  const startRename = () => { draft = course.name; renaming = true; };
  async function saveName(reset = false) {
    saving = true;
    await fetch(`/api/courses/${course.id}/alias`, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ alias: reset ? '' : draft }) }).catch(() => null);
    saving = false; renaming = false;
    ui.rev++; loadOverview();
  }

  const ICON = { resource: 'file', url: 'ext', assign: 'up', forum: 'bell' };
  const kind = (m, file) => (m.assignmentId ? 'Devoir' : file ? `${m.badge ?? ''} ${bytes(file.size)}`.trim() : m.modname === 'url' ? 'Lien' : m.modname === 'forum' ? 'Forum' : 'eCampus');
</script>

<div class="split" class:open={id !== null}>
  <div class="pane-list" aria-label="Mes cours">
    <header class="appbar"><div class="grow"><h1>Cours</h1></div><SettingsButton /></header>
    {#if error && !list}<div class="empty"><b>{error}</b></div>{/if}
    {#if !list && !error}{#each [0, 1, 2, 3, 4, 5] as i}<div class="skrow"><div class="sk"></div><div class="sk"></div></div>{/each}{/if}
    <div class="group">{#each list ?? [] as c (c.id)}
      <button class="item chev" aria-current={c.id === id ? 'true' : undefined} onclick={() => go(`#/courses/${c.id}`)}>
        <span class="main"><span class="t">{c.name}</span><span class="s">{c.renamed ? c.original : c.code}{c.files ? ` · ${c.files} fichier${c.files > 1 ? 's' : ''}` : ''}</span></span>
        <span class="when">{#if c.activities}<small>{c.activities} devoir{c.activities > 1 ? 's' : ''}</small>{/if}</span><Icon name="right" />
      </button>
    {/each}</div>
  </div>

  <article class="pane-detail" aria-label="Contenu du cours" bind:this={detailEl}>
    <header class="appbar sub-page">
      <button class="iconbtn back" aria-label="Retour" onclick={() => back('#/courses')}><Icon name="back" /></button>
      <div class="grow"></div>
      {#if course}<button class="iconbtn" aria-label="Renommer la matière" onclick={startRename}><Icon name="edit" /></button>{@const l = ecampusLink(course.ecampusUrl)}<a class="iconbtn" href={l.href} target={l.newTab ? '_blank' : undefined} rel="noopener noreferrer" aria-label="Ouvrir sur eCampus"><Icon name="ext" /></a>{/if}
    </header>
    <div class="body">
      {#if !id}
        <div class="empty"><Icon name="book" /><b>Choisis un cours</b><span>Son contenu s'affiche ici.</span></div>
      {:else if !course}
        {#if error}<div class="empty"><b>{error}</b></div>{:else}<div class="sk title"></div><div class="sk block"></div><div class="sk block"></div>{/if}
      {:else}
        <div class="crumb">{course.code}</div>
        <h1 class="dtitle">{course.name}</h1>
        {#if FichiersCours}<FichiersCours {id} />{/if}
        {#each course.sections as s (s.id)}
          <h2 class="sec" data-sec={s.id} tabindex="-1">{s.name}</h2>
          {#if s.summary}<div class="prose small">{@html s.summary}</div>{/if}
          {#each s.modules as m (m.id)}
            {#if m.modname === 'label'}
              <div class="prose small">{@html m.desc}</div>
            {:else if m.modname === 'folder'}
              <details class="mod">
                <summary><span class="ico"><Icon name="folder" /></span><span class="nm">{m.name}</span><small>{m.files.length} fichier{m.files.length > 1 ? 's' : ''}</small><Icon name="chev" /></summary>
                {#each m.files as f}<a class="file" href={f.url} target="_blank" rel="noopener"><FileIcon name={f.name} url={vignette(f)} /><span class="nm">{f.name}<small>{bytes(f.size)}{#if f.offline} · <span class="offl" class:mod={f.offline === 'modified'}>{offLabel(f)}</span>{/if}</small></span></a>{/each}
              </details>
            {:else}
              {@const file = m.modname === 'resource' ? m.files[0] : null}
              {@const l = m.assignmentId ? { href: `#/a/${m.assignmentId}`, newTab: false } : file ? { href: file.url, newTab: true } : m.href ? { href: m.href, newTab: true } : ecampusLink(m.ecampusUrl)}
              <a class="file" href={l.href} use:link target={l.newTab ? '_blank' : undefined} rel="noopener">
                {#if file}<FileIcon name={file.name} url={vignette(file)} />{:else}<span class="ico"><Icon name={ICON[m.modname] ?? 'ext'} /></span>{/if}<span class="nm">{m.name}<small>{[kind(m, file), m.assignmentId && m.duedate ? shortDate(m.duedate) : ''].filter(Boolean).join(' · ')}{#if file?.offline} · <span class="offl" class:mod={file.offline === 'modified'}>{offLabel(file)}</span>{/if}</small></span>
                {#if m.assignmentId}<StateChip state={m.state} />{/if}
              </a>
              {#if m.desc}<div class="prose small moddesc">{@html m.desc}</div>{/if}
            {/if}
          {/each}
        {/each}
      {/if}
    </div>
  </article>
</div>

<Sheet open={renaming} title="Renommer la matière" onclose={() => (renaming = false)}>
  {#if course}
    <p>Nom d'origine sur eCampus : {course.original}. Le nouveau nom s'affiche partout : listes, agenda, notes, notifications.</p>
    <input class="field" bind:value={draft} maxlength="60" placeholder={course.original} aria-label="Nouveau nom" onkeydown={(e) => e.key === 'Enter' && draft.trim() && saveName()} />
    <div class="sheet-actions">
      {#if course.renamed}<button class="btn" disabled={saving} onclick={() => saveName(true)}>Rétablir</button>{:else}<button class="btn" onclick={() => (renaming = false)}>Annuler</button>{/if}
      <button class="btn pri" disabled={saving || !draft.trim()} onclick={() => saveName()}>Enregistrer</button>
    </div>
  {/if}
</Sheet>
