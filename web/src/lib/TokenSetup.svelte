<script>
  import Sheet from './Sheet.svelte';
  import { app, ui, startSync } from './store.svelte.js';

  let value = $state('');
  let busy = $state(false);
  let error = $state('');
  let asked = false;
  const site = $derived(app.data?.setup?.site ?? '');
  const expired = $derived(/invalidtoken|token/i.test(app.data?.sync?.error ?? ''));

  // Première ouverture sans token : la feuille s'affiche d'elle-même, une seule fois.
  $effect(() => {
    if (!asked && app.data && app.data.setup && !app.data.setup.tokenSet) { asked = true; ui.token = true; }
  });

  async function save(e) {
    e.preventDefault();
    if (!value.trim() || busy) return;
    busy = true; error = '';
    try {
      const r = await fetch('/api/token', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ value }) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) { error = j.error ?? `Échec (${r.status})`; return; }
      value = ''; ui.token = false;
      startSync();
    } catch { error = 'Serveur injoignable.'; } finally { busy = false; }
  }
</script>

<Sheet open={ui.token} onclose={() => (ui.token = false)} title="Token eCampus">
  <form onsubmit={save}>
    {#if expired}<p class="banner err flush" role="status">Le token a expiré ou été refusé : colles-en un nouveau.</p>{/if}
    <p class="hint-p">Le token donne accès à ton compte eCampus. Il reste sur ce serveur et n'est jamais renvoyé au navigateur.</p>
    <p class="hint-p">Pour l'obtenir : ouvre {#if site}<a href="{site}/user/managetoken.php" target="_blank" rel="noopener">tes clés de sécurité eCampus</a>{:else}tes clés de sécurité eCampus{/if} (Préférences, Clés de sécurité) et copie la clé du service « Moodle mobile web service ». Si ce service n'apparaît pas, suis la méthode du README.</p>
    <input class="tokenfield" type="password" autocomplete="off" spellcheck="false" placeholder="Token ou adresse moodlemobile://…" bind:value />
    {#if error}<p class="banner err flush" role="alert">{error}</p>{/if}
    <button class="btn pri block" disabled={busy || !value.trim()}>Enregistrer et synchroniser</button>
  </form>
</Sheet>
