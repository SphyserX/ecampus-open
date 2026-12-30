// Les thèmes de couleurs et les modes. Les couleurs sont dans style.css ; ne sont répétés ici que les fonds (--bg),
// pour la barre du navigateur et les barres système d'Android. Les scripts en ligne des deux index.html reprennent
// cette table (test/theme.test.mjs compare les trois).
export const PALETTES = [
  { id: 'beton', name: 'Béton', bg: { light: '#eceae6', dark: '#121211' } },
  { id: 'lagon', name: 'Lagon', bg: { light: '#e3ecee', dark: '#0d1416' } },
  { id: 'lavande', name: 'Lavande', bg: { light: '#ebe8f2', dark: '#13111a' } },
  { id: 'rose', name: 'Rose', bg: { light: '#f3e8ec', dark: '#171114' } },
  { id: 'encre', name: 'Encre', bg: { light: '#f2f2f2', dark: '#000000' } },
];
export const MODES = [['auto', 'Auto'], ['light', 'Clair'], ['dark', 'Sombre']];

export const paletteId = (value) => (PALETTES.some((p) => p.id === value) ? value : 'beton');
export const modeId = (value) => (MODES.some(([k]) => k === value) ? value : 'auto');
