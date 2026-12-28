<script>
  import Sheet from '../../../ui/Sheet.svelte';
  import NotesView from './NotesView.svelte';
  import { app, ui } from './store.svelte.js';
  import { notesFor } from '../../../server/changelog.mjs';
  import changelog from '../../../CHANGELOG.md?raw';

  // Après une mise à jour, les notes de la version installée s'affichent une fois. Sans version déjà vue (première
  // ouverture, ou mise à jour depuis une version qui ne la notait pas), elles s'affichent seulement si la mise à jour
  // en un clic est possible mais pas activée, pour la proposer. Avant la connexion à eCampus, rien ne s'ouvre : sa feuille est
  // déjà à l'écran.
  const KEY = 'seen-version';
  const version = $derived(app.data?.version ?? null);
  const notes = $derived(version ? notesFor(changelog, version) : null);
  const offer = $derived(!!app.data?.selfUpdate?.available && !app.data.selfUpdate.configured);
  $effect(() => {
    if (!version || app.data?.selfUpdate === undefined) return; // aperçu en cache d'une version antérieure : on attend le serveur
    if (!app.data.setup?.tokenSet) return;
    let seen = null;
    try { seen = localStorage.getItem(KEY); } catch { return; }
    if (seen === version) return;
    if ((seen && notes) || (!seen && offer)) ui.whatsnew = true;
    try { localStorage.setItem(KEY, version); } catch { /* stockage refusé */ }
  });
</script>

<Sheet open={ui.whatsnew} onclose={() => (ui.whatsnew = false)} title={version ? `Quoi de neuf dans la ${version}` : 'Quoi de neuf'}>
  {#if offer}
    <p class="banner info flush">Les prochaines versions peuvent s'installer <b>en un clic</b> depuis l'appli, sans terminal.</p>
    <button class="btn pri block" onclick={() => { ui.whatsnew = false; ui.selfupdate = true; }}>Activer la mise à jour en un clic</button>
  {/if}
  {#if notes}<NotesView text={notes} />{:else}<p class="hint-p">Pas de notes pour cette version.</p>{/if}
</Sheet>
