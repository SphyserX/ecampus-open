<script>
  import Sheet from '../../../ui/Sheet.svelte';
  import { app, ui, loadOverview } from './store.svelte.js';
  import { TOKEN_URL } from '../../../server/tokenlink.mjs';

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
  {:else if st.configured && st.source === 'install'}
    <p class="hint-p">Activée lors de l'installation (<code>npm run setup</code>) pour le Worker <b>{st.script}</b>. Quand une version plus récente est publiée, le bandeau propose « Mettre à jour ».</p>
    <p class="hint-p">Pour la retirer : <code>npx wrangler secret delete CF_UPDATE</code> dans le dossier du projet, ou révoque le token chez Cloudflare.</p>
  {:else if st.configured}
    <p class="hint-p">Activée pour le Worker <b>{st.script}</b>. Quand une version plus récente est publiée, le bandeau propose « Mettre à jour » : l'appli se redéploie elle-même et garde ta base, tes réglages et tes secrets.</p>
    <button class="btn block" disabled={busy} onclick={() => call('DELETE')}>Retirer le token</button>
  {:else}
    <p class="hint-p">Pour se mettre à jour elle-même, l'appli a besoin d'un <b>token Cloudflare</b> qui lui permet de redéployer ton Worker, et rien d'autre. Trente secondes :</p>
    <a class="btn pri block" href={TOKEN_URL} target="_blank" rel="noopener noreferrer">1. Créer le token chez Cloudflare</a>
    <p class="hint-p">2. Dans la page qui s'ouvre, déjà remplie : choisis ton compte dans « Account Resources » à la place de « All accounts », puis « Continue to summary » et « Create Token ».<br />3. Copie le token et colle-le ci-dessous.</p>
    <details class="manual">
      <summary>Le formulaire n'est pas rempli ?</summary>
      <p class="hint-p">« Create Token », « Create Custom Token ». Permissions : <b>Account</b>, <b>Workers Scripts</b>, <b>Edit</b>. Account Resources : ton compte. Rien d'autre.</p>
    </details>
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
