// Thème : sombre par défaut, clair ou automatique (suit le téléphone).
const KEY = 'theme';
const media = matchMedia('(prefers-color-scheme: dark)');
const stored = () => { try { return localStorage.getItem(KEY); } catch { return null; } };

export const theme = $state({ pref: ['dark', 'light', 'auto'].includes(stored()) ? stored() : 'dark' });

const effective = () => (theme.pref === 'auto' ? (media.matches ? 'dark' : 'light') : theme.pref);

export function applyTheme() {
  const t = effective();
  document.documentElement.dataset.theme = t;
  document.querySelector('meta[name=theme-color]')?.setAttribute('content', t === 'dark' ? '#0d0f13' : '#fbfbfd');
}
export function setTheme(pref) {
  theme.pref = pref;
  try { localStorage.setItem(KEY, pref); } catch { /* stockage indisponible */ }
  applyTheme();
}
media.addEventListener('change', () => theme.pref === 'auto' && applyTheme());
applyTheme();
