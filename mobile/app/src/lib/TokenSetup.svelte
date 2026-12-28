<script>
  import Sheet from '../../../../ui/Sheet.svelte';
  import { app, ui, followSync, loadOverview } from './store.svelte.js';
  import { askNotify } from '../../../platform/notify.mjs';

  let busy = $state(false);
  let error = $state('');
  let asked = false;
  const expired = $derived(/invalidtoken/.test(app.data?.sync?.error ?? ''));
  const host = $derived(app.data?.setup?.site ? new URL(app.data.setup.site).host : 'eCampus');
  // Identifiants déjà gardés : la reconnexion les remplace par ceux tapés ; « Oublier » les efface.
  const stored = $derived(!!app.data?.setup?.creds?.stored);
  $effect(() => { if (ui.token && stored) ui.keep = true; });
  async function forget() {
    await fetch('/api/credentials', { method: 'DELETE' });
    ui.keep = false;
    await loadOverview();
    ui.rev++;
  }

  // Premier lancement sans session : la feuille s'ouvre d'elle-même, une seule fois, après l'avertissement.
  $effect(() => {
    if (!asked && ui.noticeDone && app.data?.setup && !app.data.setup.tokenSet) { asked = true; ui.token = true; }
  });

  // La page de connexion d'eCampus s'ouvre dans une fenêtre dédiée : le mot de passe y est tapé sur le vrai site. Sans la
  // case, seul le jeton renvoyé à la fin est gardé ; avec, le natif garde aussi identifiant et mot de passe, chiffrés.
  async function connect() {
    if (busy) return;
    busy = true; error = '';
    try {
      const r = await fetch('/api/token/login', { method: 'POST', body: JSON.stringify({ keep: ui.keep }) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) { if (j.error !== 'Connexion annulée.') error = j.error ?? `Échec (${r.status})`; return; }
      ui.token = false;
      ui.rev++;
      // Première connexion : Android demande l'autorisation d'afficher les rappels (une seule fois).
      askNotify().catch(() => {});
      followSync();
    } catch { error = 'Connexion impossible pour le moment.'; } finally { busy = false; }
  }
</script>

<Sheet open={ui.token} onclose={() => (ui.token = false)} title="Connexion à eCampus">
  {#if expired}<p class="banner err flush" role="status">Ta session eCampus a expiré : reconnecte-toi pour mettre tes données à jour. Rien n'a été effacé.</p>{/if}
  <p class="hint-p">La page de connexion de <b>{host}</b> va s'ouvrir. Tu y tapes ton identifiant et ton mot de passe <b>sur le site de l'université</b>. L'appli garde le jeton d'accès renvoyé à la fin, chiffré sur ce téléphone.</p>
  {#if stored}
    <div class="keep">
      <span class="lb">Identifiants gardés<span class="hint">Ceux que tu vas taper les remplaceront. Ils servent à tes notes et à la reconnexion automatique.</span></span>
      <button class="tbtn danger" onclick={forget}>Oublier</button>
    </div>
  {:else}
    <label class="keep">
      <span class="lb">Garder mes identifiants<span class="hint">Il les faut pour les notes : leur site demande de se reconnecter à chaque fois. Ton mot de passe, qui ouvre tout ton compte universitaire, reste chiffré sur ce téléphone. Effaçable à tout moment.</span></span>
      <button class="switch" role="switch" aria-checked={ui.keep} aria-label="Garder mes identifiants" onclick={() => (ui.keep = !ui.keep)}></button>
    </label>
  {/if}
  {#if error}<p class="banner err flush" role="alert">{error}</p>{/if}
  <button class="btn pri block" disabled={busy} onclick={connect}>{busy ? 'Connexion en cours…' : 'Ouvrir la page de connexion'}</button>
</Sheet>
