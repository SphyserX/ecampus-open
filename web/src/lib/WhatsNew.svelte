<script>
  import Sheet from './Sheet.svelte';
  import NotesView from './NotesView.svelte';
  import { app, ui } from './store.svelte.js';
  import { notesFor } from '../../../src/changelog.mjs';
  import changelog from '../../../CHANGELOG.md?raw';

  // Après une mise à jour, les notes de la version installée s'affichent une fois. Première ouverture : rien, on note la version.
  const KEY = 'seen-version';
  const version = $derived(app.data?.version ?? null);
  const notes = $derived(version ? notesFor(changelog, version) : null);
  $effect(() => {
    if (!version) return;
    let seen = null;
    try { seen = localStorage.getItem(KEY); } catch { return; }
    if (seen === version) return;
    if (seen && notes) ui.whatsnew = true;
    try { localStorage.setItem(KEY, version); } catch { /* stockage refusé */ }
  });
</script>

<Sheet open={ui.whatsnew} onclose={() => (ui.whatsnew = false)} title={version ? `Quoi de neuf dans la ${version}` : 'Quoi de neuf'}>
  {#if notes}<NotesView text={notes} />{:else}<p class="hint-p">Pas de notes pour cette version.</p>{/if}
</Sheet>
