<script>
  // Pastille d'état d'un devoir : rendu (vert), en retard (rouge), brouillon (ambre), non rendu (neutre). « Fait » reste neutre : c'est le
  // choix de l'utilisateur, le vert est réservé à ce qu'eCampus dit rendu.
  import Icon from './Icon.svelte';
  let { state } = $props();
  const L = { rendu: 'Rendu', fait: 'Fait', retard: 'En retard', brouillon: 'Brouillon', non_rendu: 'Non rendu' };
  const K = { rendu: 'ok', fait: '', retard: 'late', brouillon: 'dr', non_rendu: '' };
</script>

{#if state}<span class="chipx sm {K[state]}">{#if state === 'rendu' || state === 'fait'}<Icon name="check" />{/if}{L[state]}</span>{/if}
