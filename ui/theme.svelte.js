// Thème de couleurs (Béton par défaut) et mode : automatique (suit le téléphone), clair ou sombre.
import { PALETTES, paletteId, modeId } from './palettes.js';

const media = matchMedia('(prefers-color-scheme: dark)');
const stored = (key) => { try { return localStorage.getItem(key); } catch { return null; } };
const store = (key, value) => { try { localStorage.setItem(key, value); } catch { /* stockage indisponible */ } };

// La clé « theme » garde le mode, comme avant l'arrivée des thèmes ; le thème de couleurs est sous « palette ».
export const theme = $state({ pref: modeId(stored('theme')), palette: paletteId(stored('palette')) });

const effective = () => (theme.pref === 'auto' ? (media.matches ? 'dark' : 'light') : theme.pref);
const background = () => PALETTES.find((p) => p.id === theme.palette).bg[effective()];
const choice = () => ({ mode: theme.pref, palette: theme.palette, bg: background() });

// Prévenus à chaque changement, et tout de suite (barres système et base sur Android).
const listeners = [];
export function onTheme(fn) { listeners.push(fn); fn(effective(), choice()); }

const tell = () => { for (const fn of listeners) fn(effective(), choice()); };
function paint() {
  document.documentElement.dataset.theme = effective();
  document.documentElement.dataset.palette = theme.palette;
  document.querySelector('meta[name=theme-color]')?.setAttribute('content', background());
}
export function applyTheme() { paint(); tell(); }
// Fondu d'un thème ou d'un mode à l'autre : pas de saut de luminosité. Le choix est gardé tout de suite : le fondu peut attendre une
// image, et l'appli être fermée entre-temps.
function change() {
  tell();
  const { theme: mode, palette } = document.documentElement.dataset;
  if (document.startViewTransition && (effective() !== mode || theme.palette !== palette)) document.startViewTransition(paint);
  else paint();
}
export function setTheme(pref) {
  theme.pref = modeId(pref);
  store('theme', theme.pref);
  change();
}
export function setPalette(id) {
  theme.palette = paletteId(id);
  store('palette', theme.palette);
  change();
}
// Choix gardé ailleurs que dans le navigateur (base de l'appli Android), repris au démarrage ; null : rien de gardé.
export function restoreTheme({ mode, palette }) {
  if (mode) { theme.pref = modeId(mode); store('theme', theme.pref); }
  if (palette) { theme.palette = paletteId(palette); store('palette', theme.palette); }
  applyTheme();
}
media.addEventListener('change', () => theme.pref === 'auto' && applyTheme());
applyTheme();
