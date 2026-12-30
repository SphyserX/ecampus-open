<script>
  import Icon from '../../../ui/Icon.svelte';
  import NotesView from './NotesView.svelte';
  import { app, ui } from './store.svelte.js';
  import { dockerSteps } from './docker-steps.js';

  // Une version écartée ne revient pas ; une version encore plus récente réaffiche le bandeau.
  const KEY = 'update-dismissed';
  const read = () => { try { return localStorage.getItem(KEY); } catch { return null; } };
  let dismissed = $state(read());
  // Masquer dans un onglet ou une fenêtre de l'appli masque aussi dans les autres.
  $effect(() => {
    const on = (e) => { if (e.key === KEY) dismissed = e.newValue; };
    // « Voir » dans les Réglages : une version masquée se montre de nouveau.
    const again = () => { dismissed = null; };
    addEventListener('storage', on); addEventListener('update-show', again);
    return () => { removeEventListener('storage', on); removeEventListener('update-show', again); };
  });
  const u = $derived(app.data?.update ?? null);
  const su = $derived(app.data?.selfUpdate ?? { available: false, configured: false });
  const repo = $derived(u?.url.match(/^https:\/\/github\.com\/[^/]+\/[^/]+/)?.[0] ?? null);
  let phase = $state('idle'); // idle | sending | waiting
  let error = $state('');
  let showNotes = $state(false);
  const show = $derived(!!u && !!repo && (dismissed !== u.latest || phase !== 'idle'));
  function close() {
    dismissed = u.latest;
    try { localStorage.setItem(KEY, u.latest); } catch { /* stockage refusé : le bandeau reviendra */ }
  }
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  // Le Worker redémarre sur le nouveau code : la réponse peut se perdre. On attend que l'appli annonce la nouvelle version.
  // Cloudflare peut laisser l'ancien code répondre jusqu'à cinq minutes : après une minute, on demande moins souvent, et on
  // attend six minutes et demie en tout.
  let slow = $state(false);
  async function waitFor(version) {
    slow = false;
    for (let i = 0; i < 42; i++) {
      slow = i >= 20;
      await sleep(slow ? 15000 : 3000);
      try {
        const r = await fetch('/api/overview', { cache: 'no-store' });
        if (r.ok && (await r.json()).version === version) return true;
      } catch { /* redémarrage en cours */ }
    }
    return false;
  }
  async function install() {
    if (phase !== 'idle') return;
    const target = u.latest;
    phase = 'sending'; error = '';
    try {
      const r = await fetch('/api/selfupdate/apply', { method: 'POST' });
      if (r.status === 400 || r.status === 401) {
        error = (await r.json().catch(() => ({}))).error ?? `Échec (${r.status})`;
        phase = 'idle';
        return;
      }
    } catch { /* coupure pendant le redéploiement : on vérifie plus bas */ }
    phase = 'waiting';
    if (await waitFor(target)) { location.reload(); return; }
    phase = 'idle';
    error = 'La nouvelle version ne répond pas encore. Recharge la page dans quelques minutes. Seulement si l\'appli ne démarre plus : tableau de bord Cloudflare, ton Worker, « Deployments », « Rollback ».';
  }
</script>

{#if show}
  <div class="banner info update" role="status">
    <span>La version <b>{u.latest}</b> est disponible (tu as la {u.current}).</span>
    {#if u.notes}
      <button class="linkbtn" aria-expanded={showNotes} onclick={() => (showNotes = !showNotes)}>Nouveautés</button>
    {:else}
      <a href={u.url} target="_blank" rel="noopener noreferrer">Nouveautés</a>
    {/if}
    {#if su.available && su.configured}
      <button class="btn pri" disabled={phase !== 'idle'} onclick={install}>{phase === 'sending' ? 'Envoi…' : phase === 'waiting' ? 'Redémarrage…' : 'Mettre à jour'}</button>
    {:else if su.available}
      <button class="linkbtn" onclick={() => (ui.selfupdate = true)}>Mettre à jour en un clic</button>
    {:else}
      <a href="{repo}#mettre-à-jour-sauvegarder-désinstaller" target="_blank" rel="noopener noreferrer">Comment mettre à jour</a>
    {/if}
    {#if phase === 'idle'}<button class="iconbtn" aria-label="Masquer cette mise à jour" onclick={close}><Icon name="x" /></button>{/if}
    {#if showNotes && u.notes}<div class="update-notes"><NotesView text={u.notes} /></div>{/if}
    {#if !su.available}<span class="update-cmd">Docker : {#each dockerSteps(u.current, u.latest) as step, i}{i ? ', puis ' : ''}<code>{step}</code>{/each}</span>{/if}
    {#if phase === 'waiting' && slow}<span class="update-cmd">Cloudflare peut mettre jusqu'à cinq minutes à passer à la nouvelle version. La page se rechargera toute seule.</span>{/if}
    {#if error}<span class="update-err" role="alert">{error}</span>{/if}
  </div>
{/if}
