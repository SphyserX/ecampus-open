<script>
  // Icônes dessinées sur une grille de 24 : trait de 1,7 arrondi ; les variantes « -f » sont pleines (onglet actif).
  let { name } = $props();
  const P = {
    list: 'M7.5 3.5h9a3 3 0 0 1 3 3v11a3 3 0 0 1-3 3h-9a3 3 0 0 1-3-3v-11a3 3 0 0 1 3-3zM8.5 12l2.5 2.5 4.5-5',
    book: 'M12 6.8C10.2 5.3 7.5 4.6 4.3 4.8v12.6c3.2-.2 5.9.5 7.7 2 1.8-1.5 4.5-2.2 7.7-2V4.8c-3.2-.2-5.9.5-7.7 2zM12 6.8v12.6',
    cal: 'M7 4.5h10a3 3 0 0 1 3 3v9.5a3 3 0 0 1-3 3H7a3 3 0 0 1-3-3V7.5a3 3 0 0 1 3-3zM4 9.5h16M8.5 2.8v3.4M15.5 2.8v3.4',
    grade: 'M5 20V10M12 20V4M19 20v-7',
    bell: 'M6 16.5V11a6 6 0 0 1 12 0v5.5l1.3 1.8H4.7zM10 21h4',
    search: 'M10.5 4.5a6 6 0 1 0 0 12 6 6 0 0 0 0-12zM15 15l5 5',
    file: 'M7.5 3.5h6l5 5v9a3 3 0 0 1-3 3h-8a3 3 0 0 1-3-3v-11a3 3 0 0 1 3-3zM13.5 3.5v5h5',
    up: 'M12 15V4.5m0 0-4 4m4-4 4 4M5 14.5V17a3 3 0 0 0 3 3h8a3 3 0 0 0 3-3v-2.5',
    back: 'm14.5 5.5-6.5 6.5 6.5 6.5',
    refresh: 'M19.5 11A7.5 7.5 0 0 0 6.3 6.6M4.5 4v4h4M4.5 13a7.5 7.5 0 0 0 13.2 4.4M19.5 20v-4h-4',
    gear: 'M12 9.2a2.8 2.8 0 1 0 0 5.6 2.8 2.8 0 0 0 0-5.6zM10.3 3.5h3.4l.5 2.3 1.6.9 2.2-.8 1.7 3-1.7 1.5v1.8l1.7 1.5-1.7 3-2.2-.8-1.6.9-.5 2.3h-3.4l-.5-2.3-1.6-.9-2.2.8-1.7-3 1.7-1.5v-1.8L4.1 8.9l1.7-3 2.2.8 1.6-.9z',
    chev: 'm6.5 9.5 5.5 5.5 5.5-5.5',
    right: 'm9.5 5.5 6.5 6.5-6.5 6.5',
    x: 'M6.5 6.5l11 11M17.5 6.5l-11 11',
    check: 'm5 12.5 4.5 4.5L19 7.5',
    plus: 'M12 5.5v13M5.5 12h13',
    pdf: 'M7 3h7l5 5v13H7zM14 3v5h5M9.5 14.5h5M9.5 17.5h3',
    folder: 'M3.5 7.5a2.5 2.5 0 0 1 2.5-2.5h3.6l2.1 2.4H18a2.5 2.5 0 0 1 2.5 2.5v7a2.5 2.5 0 0 1-2.5 2.5H6a2.5 2.5 0 0 1-2.5-2.5z',
    edit: 'M4.5 19.5h3.8L18.7 9.1a2.1 2.1 0 0 0-3-3L5.3 16.5zM14.4 7.4l3 3',
    ext: 'M13.5 4.5h6v6M19.5 4.5 11 13M17.5 14v3.5a2 2 0 0 1-2 2h-9a2 2 0 0 1-2-2v-9a2 2 0 0 1 2-2H10',
  };
  // Formes pleines des onglets : le dessin intérieur reste en creux, couleur du fond.
  const F = {
    list: ['M7.5 3.5h9a3 3 0 0 1 3 3v11a3 3 0 0 1-3 3h-9a3 3 0 0 1-3-3v-11a3 3 0 0 1 3-3z', 'm8.5 12 2.5 2.5 4.5-5'],
    book: ['M12 6.8C10.2 5.3 7.5 4.6 4.3 4.8v12.6c3.2-.2 5.9.5 7.7 2 1.8-1.5 4.5-2.2 7.7-2V4.8c-3.2-.2-5.9.5-7.7 2z', 'M12 7v12'],
    cal: ['M7 4.5h10a3 3 0 0 1 3 3v9.5a3 3 0 0 1-3 3H7a3 3 0 0 1-3-3V7.5a3 3 0 0 1 3-3z', 'M4.5 9.5h15M8.5 2.8v3.4M15.5 2.8v3.4'],
    bell: ['M6 16.5V11a6 6 0 0 1 12 0v5.5l1.3 1.8H4.7z', 'M10 21h4'],
    // Barres pleines, arrondies comme le trait : rien à creuser.
    grade: ['M3.4 11.2a1.6 1.6 0 0 1 3.2 0V19a1.6 1.6 0 0 1-3.2 0zM10.4 5.6a1.6 1.6 0 0 1 3.2 0V19a1.6 1.6 0 0 1-3.2 0zM17.4 14.6a1.6 1.6 0 0 1 3.2 0V19a1.6 1.6 0 0 1-3.2 0z', ''],
  };
  const filled = $derived(name.endsWith('-f') ? F[name.slice(0, -2)] : null);
</script>

{#if filled}
  <svg viewBox="0 0 24 24" aria-hidden="true" class="filled"><path class="fill" d={filled[0]} /><path class="cut" d={filled[1]} /></svg>
{:else}
  <svg viewBox="0 0 24 24" aria-hidden="true"><path d={P[name]} /></svg>
{/if}
