<script>
  import { auth, login } from './auth.svelte.js';
  let password = $state('');
  const submit = (e) => { e.preventDefault(); if (password) login(password); };
</script>

<main class="login">
  {#if auth.phase === 'setup'}
    <div class="empty"><b>Mot de passe manquant</b><span>{auth.error || "Cette installation n'a pas de mot de passe."} Définis le secret APP_PASSWORD (voir le README), puis recharge la page.</span></div>
  {:else}
    <form onsubmit={submit}>
      <h1>eCampus</h1>
      <label for="pw">Mot de passe de l'appli</label>
      <input id="pw" type="password" autocomplete="current-password" bind:value={password} autofocus />
      {#if auth.error}<p class="banner err flush" role="alert">{auth.error}</p>{/if}
      <button class="btn pri block" disabled={auth.busy || !password}>Se connecter</button>
    </form>
  {/if}
</main>
