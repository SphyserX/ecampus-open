<script>
  import Sheet from './Sheet.svelte';
  import { app, ui, loadOverview } from './store.svelte.js';

  let token = $state('');
  let account = $state('');
  let script = $state('');
  let busy = $state(false);
  let error = $state('');
  let more = $state(false);
  const st = $derived(app.data?.selfUpdate ?? { available: false, configured: false });

  async function call(method, payload) {
    if (busy) return;
    busy = true; error = '';
    try {
      const r = await fetch('/api/selfupdate/token', { method, headers: { 'content-type': 'application/json' }, body: payload && JSON.stringify(payload) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) { error = j.error ?? `Échec (${r.status})`; if (/compte|nom du Worker/.test(error)) more = true; return; }
      token = ''; await loadOverview();
    } catch { error = 'Serveur injoignable.'; } finally { busy = false; }
  }
  const save = (e) => { e.preventDefault(); if (token.trim()) call('PUT', { token: token.trim(), ...(account.trim() ? { account: account.trim() } : {}), ...(script.trim() ? { script: script.trim() } : {}) }); };
</script>

<Sheet open={ui.selfupdate} onclose={() => (ui.selfupdate = false)} title="Mise à jour en un clic">
  {#if !st.available}
    <p class="hint-p">La mise à jour en un clic existe seulement sur Cloudflare. Sur Docker : <code>git pull</code> puis <code>docker compose up -d --build</code>.</p>
  {:else if st.configured}
    <p class="hint-p">Activée pour le Worker <b>{st.script}</b>. Quand une version plus récente est publiée, le bandeau propose « Mettre à jour » : l'appli se redéploie elle-même et garde ta base, tes réglages et tes secrets.</p>
    <button class="btn block" disabled={busy} onclick={() => call('DELETE')}>Retirer le token</button>
  {:else}
    <p class="hint-p">Pour se mettre à jour elle-même, l'appli a besoin d'un <b>token Cloudflare</b> qui lui permet de redéployer ton Worker, et rien d'autre :</p>
    <ol class="steps">
      <li>Ouvre <a href="https://dash.cloudflare.com/profile/api-tokens" target="_blank" rel="noopener noreferrer">dash.cloudflare.com/profile/api-tokens</a>, « Create Token », puis « Create Custom Token ».</li>
      <li>Permissions : <b>Account</b>, <b>Workers Scripts</b>, <b>Edit</b>. Account Resources : ton compte. Rien d'autre.</li>
      <li>« Continue to summary », « Create Token », puis copie le token ici.</li>
    </ol>
    <form onsubmit={save}>
      <input class="tokenfield" type="password" autocomplete="off" autocapitalize="none" spellcheck="false" placeholder="Token Cloudflare" bind:value={token} />
      {#if more}
        <input class="tokenfield" autocapitalize="none" spellcheck="false" placeholder="Identifiant du compte (Account ID)" bind:value={account} />
        <input class="tokenfield" autocapitalize="none" spellcheck="false" placeholder="Nom du Worker (ecampus par défaut)" bind:value={script} />
      {/if}
      <button class="btn pri block" disabled={busy || !token.trim()}>{busy ? 'Vérification…' : 'Enregistrer'}</button>
    </form>
    <p class="hint-p">Le token est vérifié auprès de Cloudflare, gardé <b>chiffré</b> sur ton serveur et jamais renvoyé au navigateur. Tu peux le retirer ici, ou le révoquer chez Cloudflare.</p>
  {/if}
  {#if error}<p class="banner err flush" role="alert">{error}</p>{/if}
</Sheet>
