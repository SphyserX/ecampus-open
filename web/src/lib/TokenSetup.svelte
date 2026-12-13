<script>
  import Sheet from './Sheet.svelte';
  import { app, ui, startSync } from './store.svelte.js';

  let username = $state('');
  let password = $state('');
  let manual = $state('');
  let keep = $state(false);
  let busy = $state(false);
  let autoError = $state('');
  let manualError = $state('');
  let asked = false;
  const site = $derived(app.data?.setup?.site ?? '');
  const expired = $derived(/invalidtoken|token/i.test(app.data?.sync?.error ?? ''));
  // Lien de connexion de l'appli mobile, pour la méthode manuelle.
  const launch = $derived(site ? `${site}/admin/tool/mobile/launch.php?service=moodle_mobile_app&passport=${[...crypto.getRandomValues(new Uint8Array(8))].map((b) => b.toString(16).padStart(2, '0')).join('')}&urlscheme=moodlemobile` : '');

  // Première ouverture sans token : la feuille s'affiche d'elle-même, une seule fois.
  $effect(() => {
    if (!asked && app.data && app.data.setup && !app.data.setup.tokenSet) { asked = true; ui.token = true; }
  });

  // `which` : zone où afficher l'erreur (formulaire automatique ou saisie manuelle).
  async function send(path, payload, which) {
    if (busy) return;
    busy = true; autoError = ''; manualError = '';
    const fail = (m) => { if (which === 'auto') autoError = m; else manualError = m; };
    try {
      const r = await fetch(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) { fail(j.error ?? `Échec (${r.status})`); return; }
      username = ''; password = ''; manual = ''; keep = false; ui.token = false;
      startSync();
    } catch { fail('Serveur injoignable.'); } finally { busy = false; password = ''; }
  }
  const auto = (e) => { e.preventDefault(); if (username.trim() && password) send('/api/token/login', { username, password, keep }, 'auto'); };
  const byHand = (e) => { e.preventDefault(); if (manual.trim()) send('/api/token', { value: manual }, 'manual'); };
</script>

<Sheet open={ui.token} onclose={() => (ui.token = false)} title="Connexion à eCampus">
  {#if expired}<p class="banner err flush" role="status">Le token a expiré ou été refusé : reconnecte-toi.</p>{/if}
  <form onsubmit={auto}>
    <p class="hint-p">Entre l'identifiant et le mot de passe de ton établissement (ceux d'eCampus). Ils sont envoyés <b>uniquement à ton propre serveur</b>, servent <b>une seule fois</b> à obtenir ton token et <b>ne sont pas gardés</b>, sauf si tu coches la case ci-dessous. La page de consentement de ton établissement est validée pour toi, sans mémoriser ta réponse.</p>
    <input class="tokenfield" autocomplete="username" autocapitalize="none" spellcheck="false" placeholder="Identifiant" bind:value={username} />
    <input class="tokenfield" type="password" autocomplete="current-password" placeholder="Mot de passe" bind:value={password} />
    <label class="keepbox">
      <input type="checkbox" bind:checked={keep} />
      <span><b>Renouveler mon token automatiquement</b> quand il expire. Mon identifiant et mon mot de passe sont alors <b>gardés, chiffrés, sur mon serveur</b> (sinon rien n'est gardé et il faudra se reconnecter à chaque expiration). Désactivable à tout moment dans Réglages.</span>
    </label>
    {#if autoError}<p class="banner err flush" role="alert">{autoError}</p>{/if}
    <button class="btn pri block" disabled={busy || !username.trim() || !password}>{busy ? 'Connexion…' : 'Me connecter'}</button>
  </form>
  <details class="manual">
    <summary>Ça ne marche pas ? Saisir le token à la main</summary>
    <form onsubmit={byHand}>
      <p class="hint-p">1. Ouvre {#if launch}<a href={launch} target="_blank" rel="noopener">ce lien de connexion</a>{:else}le lien de connexion de l'appli mobile{/if} dans ton navigateur, avec les outils de développement ouverts (F12), onglet Réseau, « Conserver les journaux » coché.<br>2. Connecte-toi. Le navigateur dit qu'il ne sait pas ouvrir « moodlemobile:// » : c'est normal.<br>3. Dans l'onglet Réseau, copie l'en-tête <code>Location</code> de la dernière requête <code>launch.php</code> : il commence par <code>moodlemobile://token=</code>. Colle-le ici.</p>
      <input class="tokenfield" type="password" autocomplete="off" spellcheck="false" placeholder="moodlemobile://token=… ou token" bind:value={manual} />
      {#if manualError}<p class="banner err flush" role="alert">{manualError}</p>{/if}
      <button class="btn block" disabled={busy || !manual.trim()}>Enregistrer ce token</button>
    </form>
  </details>
</Sheet>
