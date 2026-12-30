<script>
  // Fichiers partagés par une autre appli (ShareActivity) : pour quel devoir ? Ils rejoignent le dépôt préparé, comme
  // après « Ajouter des fichiers », puis la fiche du devoir s'ouvre. Rien n'est envoyé à eCampus ici. Fermer la feuille
  // efface les copies.
  import { onMount, tick } from 'svelte';
  import Sheet from '../../../../ui/Sheet.svelte';
  import FileIcon from '../../../../ui/FileIcon.svelte';
  import { bytes, dayLabel, time } from '../../../../ui/format.js';
  import { go } from '../../../../ui/nav.svelte.js';
  import { app, ui, loadOverview } from './store.svelte.js';
  import { toast } from './toast.js';
  import { depositNotes } from './deposit-notes.js';
  import { Native } from '../../../platform/capacitor.mjs';

  const PROBLEMS = {
    notoken: 'Connecte-toi à eCampus, puis partage à nouveau le fichier.',
    none: 'Ce partage ne contient aucun fichier. Seul un fichier peut rejoindre un dépôt.',
    unreadable: 'Impossible de lire ce fichier : il a peut-être été déplacé ou supprimé. Rien n\'a été gardé.',
    toomany: 'Trop de fichiers à la fois (50 au plus). Rien n\'a été gardé.',
    toobig: 'Fichiers trop gros pour ce téléphone (1 Go au plus, et de la place libre). Rien n\'a été gardé.',
  };

  let open = $state(false);
  let share = $state(null);
  let targets = $state(null);
  let busy = $state(false);
  let error = $state('');
  // Partage encore en attente côté natif : abandonné si la feuille se ferme.
  let waiting = null;

  async function check() {
    let next;
    try { next = (await Native.pendingShare()).share; } catch { return; } // hors Android (aperçu)
    if (!next || next.id === share?.id) return;
    // Après les feuilles ouvertes au démarrage (connexion), pour rester devant elles.
    await loadOverview();
    await tick();
    waiting = next.id;
    share = next; targets = null; error = ''; busy = false; open = true;
    if (next.problem) return;
    try { targets = (await (await fetch('/api/deposit/targets')).json()).assignments; } catch { error = 'Devoirs illisibles. Ferme et partage à nouveau.'; }
  }

  onMount(() => {
    check();
    // Appli quittée pendant la copie : Android ne laisse pas l'activité de partage la rouvrir, la feuille s'ouvre au retour.
    const back = () => document.visibilityState === 'visible' && check();
    window.addEventListener('ecampus-share', check);
    document.addEventListener('visibilitychange', back);
    return () => { window.removeEventListener('ecampus-share', check); document.removeEventListener('visibilitychange', back); };
  });

  function close() {
    open = false;
    if (waiting) Native.dropShare({ id: waiting }).catch(() => {});
    waiting = null;
  }

  async function choose(target) {
    if (busy || !waiting) return;
    busy = true; error = '';
    let files = [];
    try {
      files = (await Native.claimShare({ id: share.id, assignId: target.id })).files;
      waiting = null;
      const res = await fetch(`/api/assignments/${target.id}/deposit/files`, { method: 'POST', body: JSON.stringify({ files }) });
      const added = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(added.error);
      open = false;
      ui.settings = false;
      ui.rev++;
      loadOverview();
      go(`#/a/${target.id}`);
      const notes = depositNotes(added);
      toast([`Ajouté au dépôt, pas encore envoyé.`, ...notes].join(' '), { ms: 5000 + 2000 * notes.length });
    } catch (e) {
      for (const f of files) Native.deleteFile({ path: f.path }).catch(() => {});
      waiting = null;
      error = e.message || 'Ajout impossible. Partage à nouveau le fichier.';
    } finally { busy = false; }
  }

  const when = (d) => (!d ? 'Sans date' : `${d < app.now ? 'En retard · ' : ''}${dayLabel(d, app.now)}, ${time(d)}`);
</script>

<Sheet {open} title="Ajouter à un devoir" onclose={close}>
  {#if share}
    <div class="share">
      {#if share.problem}
        <p class="problem" role="alert">{PROBLEMS[share.problem] ?? PROBLEMS.unreadable}</p>
      {:else}
        <ul class="shared" aria-label="Fichiers partagés">
          {#each share.files as f, i (i)}
            <li class="file"><FileIcon name={f.name} /><span class="nm">{f.name}<small>{bytes(f.size)}</small></span></li>
          {/each}
        </ul>
        {#if error}
          <p class="problem" role="alert">{error}</p>
        {:else if !targets}
          <p class="hint-p" role="status">Chargement…</p>
        {:else if !targets.length}
          <p class="hint-p">Aucun devoir n'accepte de fichiers pour l'instant. « Fermer » efface les copies.</p>
        {:else}
          <h3 id="share-for">Pour quel devoir ?</h3>
          <div class="targets" role="group" aria-labelledby="share-for">
            {#each targets as t (t.id)}
              <button class="file" disabled={busy} onclick={() => choose(t)}><span class="nm">{t.name}<small>{t.course} · {when(t.duedate)}</small></span></button>
            {/each}
          </div>
          <p class="rules">Rien n'est encore envoyé : les fichiers rejoignent le dépôt préparé, et tu touches « Envoyer » sur la fiche du devoir.</p>
        {/if}
      {/if}
    </div>
  {/if}
</Sheet>

<style>
  .share h3 { margin: 18px 0 8px; font-size: 16px; font-weight: 650; }
  .shared { list-style: none; margin: 0; padding: 0; }
  /* Sur la feuille, les lignes se détachent par leur fond. */
  .share .file { background: var(--raise); }
  .share button.file:active { background: var(--press); }
  .share button.file:disabled { opacity: .5; }
</style>
