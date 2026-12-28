<script>
  import Sheet from '../../../ui/Sheet.svelte';
  import { app, ui, loadOverview } from './store.svelte.js';

  let username = $state('');
  let password = $state('');
  let busy = $state(false);
  let error = $state('');
  const on = $derived(!!app.data?.setup?.scodoc);
  const from = $derived(app.data?.setup?.notesFrom ?? null);
  const renewOn = $derived(!!app.data?.setup?.renew?.on);
  let notice = $state('');
  // Identifiants gardés refusés ou illisibles : on montre le formulaire pour en saisir de nouveaux.
  let retype = $state(false);

  async function send(init, useStored = false) {
    if (busy) return;
    busy = true; error = '';
    try {
      const r = await fetch('/api/settings/scodoc', init);
      const j = await r.json().catch(() => ({}));
      if (!r.ok) { error = j.error ?? `Échec (${r.status})`; if (r.status === 400 && useStored) retype = true; return; }
      username = ''; password = ''; retype = false;
      loadOverview();
      // Les notes restent actives si les identifiants sont dans la configuration du serveur : on le dit au lieu de fermer la feuille.
      if (j.stillOn) { notice = 'Les notes restent actives : leurs identifiants sont dans la configuration du serveur (UVSQ_USER, UVSQ_PASSWORD_B64). Retire-les de là pour les arrêter.'; return; }
      ui.notes = false; ui.rev++;
    } catch { error = 'Serveur injoignable.'; } finally { busy = false; }
  }
  const stored = $derived(!!app.data?.setup?.renew?.stored);
  const connect = (e) => { e.preventDefault(); if (username.trim() && password) send({ method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username, password }) }); };
</script>

<Sheet open={ui.notes} onclose={() => (ui.notes = false)} title="Notes (bulletin)">
  <p class="hint-p">Affiche ton bulletin de notes (moyennes par UE, ressources, SAÉ). Ton identifiant et ton mot de passe sont vérifiés, puis <b>gardés chiffrés sur ton serveur</b> : il les faut à chaque synchro. Tu peux les effacer à tout moment.</p>
  <p class="banner flush">Ce mot de passe ouvre tout ton compte universitaire. N'active les notes que si tu en as besoin.</p>
  {#if stored && !on && !retype}
    <p class="hint-p">Tes identifiants sont déjà gardés (renouvellement du token) : activer les notes <b>ne stocke rien de plus</b>.</p>
    <button class="btn pri block" disabled={busy} onclick={() => send({ method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ useStored: true }) }, true)}>Activer les notes</button>
  {:else}
  <form onsubmit={connect}>
    <input class="tokenfield" autocomplete="username" autocapitalize="none" spellcheck="false" placeholder="Identifiant" bind:value={username} />
    <input class="tokenfield" type="password" autocomplete="current-password" placeholder="Mot de passe" bind:value={password} />
    <button class="btn pri block" disabled={busy || !username.trim() || !password}>{on ? 'Remplacer mes identifiants' : 'Activer les notes'}</button>
  </form>
  {/if}
  {#if error}<p class="banner err flush" role="alert">{error}</p>{/if}
  {#if on && from === 'env'}
    <p class="banner flush">Les identifiants des notes viennent de la configuration de ton serveur (UVSQ_USER, UVSQ_PASSWORD_B64) : l'appli ne peut pas les effacer. Pour arrêter les notes, retire-les de la configuration.</p>
  {:else if on}
    <button class="btn block" style="margin-top:10px" disabled={busy} onclick={() => send({ method: 'DELETE' })}>{renewOn ? 'Désactiver les notes (les identifiants restent pour le renouvellement du token)' : 'Désactiver les notes et oublier mes identifiants'}</button>
  {/if}
  {#if notice}<p class="banner flush" role="status">{notice}</p>{/if}
</Sheet>
