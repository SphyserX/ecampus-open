<script>
  import Sheet from './Sheet.svelte';
  import { app, ui, loadOverview } from './store.svelte.js';

  let url = $state('');
  let busy = $state(false);
  let error = $state('');
  const on = $derived(!!app.data?.setup?.ical);

  async function save(value) {
    if (busy) return;
    busy = true; error = '';
    try {
      const r = await fetch('/api/settings/ical', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ url: value }) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) { error = j.error ?? `Échec (${r.status})`; return; }
      url = ''; ui.ical = false; ui.rev++; loadOverview();
    } catch { error = 'Enregistrement impossible pour le moment.'; } finally { busy = false; }
  }
</script>

<Sheet open={ui.ical} onclose={() => (ui.ical = false)} title="Emploi du temps">
  <p class="hint-p">Colle le lien iCal de ton emploi du temps : il remplit l'Agenda et repère les DS, examens et soutenances.</p>
  <p class="hint-p">Sur le site d'emploi du temps de ta formation (Celcat, ADE, Hyperplanning…), cherche « iCal », « Exporter » ou « S'abonner » et copie le lien tel quel : un lien qui commence par <code>webcal://</code> ou <code>webcals://</code> est accepté.</p>
  <p class="hint-p"><b>IUT de Vélizy</b> : ouvre <a href="https://celcat.iut-velizy.uvsq.fr/cal/groups.aspx" target="_blank" rel="noopener">celcat.iut-velizy.uvsq.fr/cal/groups.aspx</a>, choisis ta classe et copie le lien obtenu.</p>
  <form onsubmit={(e) => { e.preventDefault(); if (url.trim()) save(url.trim()); }}>
    <input class="tokenfield" type="text" inputmode="url" autocomplete="off" spellcheck="false" placeholder="https://… ou webcals://…" bind:value={url} />
    {#if error}<p class="banner err flush" role="alert">{error}</p>{/if}
    <button class="btn pri block" disabled={busy || !url.trim()}>{on ? 'Remplacer le lien' : 'Enregistrer'}</button>
  </form>
  {#if on}<button class="btn block" style="margin-top:10px" disabled={busy} onclick={() => save('')}>Retirer le lien</button>{/if}
</Sheet>
