<script>
  // Fichiers d'un cours hors ligne : état, téléchargement de tout le cours (suivi jusqu'à la fin), suppression.
  import { bytes } from '../../../../ui/format.js';
  import { ui } from './store.svelte.js';

  let { id } = $props();
  let off = $state(null);
  let offBusy = $state(false);
  const meteredStop = $derived(/Wi-Fi/.test(off?.error ?? ''));
  async function loadOff(cid) { off = await fetch(`/api/files/course/${cid}`).then((r) => r.json()).catch(() => null); }
  $effect(() => { const cid = id; ui.rev; off = null; if (cid) loadOff(cid); });
  async function downloadCourse(force = false) {
    offBusy = true;
    await fetch(`/api/files/course/${id}`, { method: 'POST', body: JSON.stringify({ force }) });
    for (let i = 0; i < 600; i++) { await loadOff(id); if (!off?.running) break; await new Promise((r) => setTimeout(r, 1000)); }
    offBusy = false; ui.rev++;
  }
  async function deleteCourse() { await fetch(`/api/files/course/${id}`, { method: 'DELETE' }); ui.rev++; }
</script>

{#if off?.total}
  <div class="offbar" role="status">
    <span>{off.running ? `Téléchargement : ${off.done} / ${off.total}` : off.downloaded === off.total && !off.modified ? `Disponible hors ligne · ${bytes(off.bytes)}` : `${off.downloaded} / ${off.total} fichiers hors ligne${off.modified ? ` · ${off.modified} modifié${off.modified > 1 ? 's' : ''}` : ''}`}</span>
    {#if !off.running && (off.downloaded < off.total || off.modified)}<button class="btn sm" disabled={offBusy} onclick={() => downloadCourse(meteredStop)}>{meteredStop ? 'Télécharger sur données mobiles' : off.modified ? 'Mettre à jour' : 'Tout télécharger'}</button>{/if}
    {#if !off.running && off.downloaded}<button class="btn sm" onclick={deleteCourse}>Supprimer du téléphone</button>{/if}
    {#if off.error && !off.running}<span class="offl mod">{off.error}</span>{/if}
  </div>
{/if}
