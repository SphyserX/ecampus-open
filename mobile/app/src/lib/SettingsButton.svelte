<script>
  import Icon from './Icon.svelte';
  import { app, ui } from './store.svelte.js';
</script>

<button class="iconbtn round" aria-label="Réglages" onclick={() => (ui.settings = true)}>
  <Icon name="gear" />{#if app.data?.sync.error || app.offline}<span class="dotbadge"></span>{/if}
</button>
