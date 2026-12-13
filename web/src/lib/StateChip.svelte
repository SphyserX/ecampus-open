<script>
  // Pastille d'état d'un devoir : rendu (vert), en retard (rouge), brouillon (ambre), non rendu (neutre).
  import Icon from './Icon.svelte';
  let { state } = $props();
  const L = { rendu: 'Rendu', retard: 'En retard', brouillon: 'Brouillon', non_rendu: 'Non rendu' };
  const K = { rendu: 'ok', retard: 'late', brouillon: 'dr', non_rendu: '' };
</script>

{#if state}<span class="chipx sm {K[state]}">{#if state === 'rendu'}<Icon name="check" />{/if}{L[state]}</span>{/if}
