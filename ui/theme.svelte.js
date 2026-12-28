// Thème : automatique par défaut (suit le téléphone), ou sombre, ou clair.
const KEY = 'theme';
const media = matchMedia('(prefers-color-scheme: dark)');
const stored = () => { try { return localStorage.getItem(KEY); } catch { return null; } };

export const theme = $state({ pref: ['dark', 'light', 'auto'].includes(stored()) ? stored() : 'auto' });

const effective = () => (theme.pref === 'auto' ? (media.matches ? 'dark' : 'light') : theme.pref);

// Prévenus à chaque changement, et tout de suite (barres système sur Android).
const listeners = [];
export function onTheme(fn) { listeners.push(fn); fn(effective()); }

export function applyTheme() {
  const t = effective();
  document.documentElement.dataset.theme = t;
  document.querySelector('meta[name=theme-color]')?.setAttribute('content', t === 'dark' ? '#121211' : '#eceae6');
  for (const fn of listeners) fn(t);
}
export function setTheme(pref) {
  theme.pref = pref;
  try { localStorage.setItem(KEY, pref); } catch { /* stockage indisponible */ }
  // Fondu entre clair et sombre : pas de saut de luminosité.
  if (document.startViewTransition && effective() !== document.documentElement.dataset.theme) document.startViewTransition(applyTheme);
  else applyTheme();
}
media.addEventListener('change', () => theme.pref === 'auto' && applyTheme());
applyTheme();
