<script>
  import Sheet from '../../../ui/Sheet.svelte';
  import { app, ui, followSync } from './store.svelte.js';

  let username = $state('');
  let password = $state('');
  let busy = $state(false);
  let error = $state('');
  // Identifiants gardés mais refusés ou illisibles (mot de passe de l'appli changé) : on montre le formulaire pour les ressaisir.
  let retype = $state(false);
  const renew = $derived(app.data?.setup?.renew ?? { on: false, stored: false });
  const notesOn = $derived(!!app.data?.setup?.scodoc);

  async function send(payload) {
    if (busy) return;
    busy = true; error = '';
    try {
      const r = await fetch('/api/settings/renew', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) { error = j.error ?? `Échec (${r.status})`; if (payload.enabled && !payload.username) retype = true; return; }
      username = ''; password = ''; retype = false; ui.renew = false; followSync();
    } catch { error = 'Serveur injoignable.'; } finally { busy = false; }
  }
  const activate = (e) => { e.preventDefault(); if (username.trim() && password) send({ enabled: true, username, password }); };
</script>

<Sheet open={ui.renew} onclose={() => (ui.renew = false)} title="Renouvellement du token">
  <p class="hint-p">Le token d'eCampus expire. Quand eCampus le refuse, l'appli peut <b>se reconnecter toute seule</b> avec tes identifiants et enregistrer le nouveau token, sans que tu aies rien à faire. Sans cette option, tu te reconnectes à la main à chaque expiration. <b>Désactivé par défaut.</b></p>
  <p class="banner flush">Ces identifiants ouvrent tout ton compte universitaire. Ils sont <b>chiffrés</b> sur ton serveur, effaçables ici à tout moment, et si eCampus les refuse un jour (mot de passe changé), le renouvellement se désactive de lui-même.</p>
  {#if renew.on}
    <p class="hint-p">{renew.last ? 'Actif. Dernier renouvellement automatique réussi.' : 'Actif. Aucun renouvellement n\'a encore été nécessaire.'}{notesOn ? ' Les mêmes identifiants servent aux notes.' : ''}</p>
    <button class="btn block" disabled={busy} onclick={() => send({ enabled: false })}>{notesOn ? 'Désactiver (les identifiants restent pour les notes)' : 'Désactiver et effacer mes identifiants'}</button>
  {:else if renew.stored && !retype}
    <p class="hint-p">Tes identifiants sont déjà gardés pour les notes : activer le renouvellement <b>ne stocke rien de plus</b>.</p>
    <button class="btn pri block" disabled={busy} onclick={() => send({ enabled: true })}>Activer le renouvellement automatique</button>
  {:else}
    <form onsubmit={activate}>
      <input class="tokenfield" autocomplete="username" autocapitalize="none" spellcheck="false" placeholder="Identifiant" bind:value={username} />
      <input class="tokenfield" type="password" autocomplete="current-password" placeholder="Mot de passe" bind:value={password} />
      <button class="btn pri block" disabled={busy || !username.trim() || !password}>{busy ? 'Vérification…' : 'Activer le renouvellement automatique'}</button>
    </form>
  {/if}
  {#if error}<p class="banner err flush" role="alert">{error}</p>{/if}
  {#if renew.error}<p class="banner err flush">Dernier échec : {renew.error}</p>{/if}
</Sheet>
