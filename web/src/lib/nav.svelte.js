// Navigation par hash avec historique réel : « retour » revient vraiment en arrière, et chaque changement
// d'écran passe par une transition de vue (glissement vers l'avant, retour, fondu entre onglets).
import { tick } from 'svelte';

export const NAV = [
  { key: 'todo', href: '#/', icon: 'list', label: 'À rendre' },
  { key: 'courses', href: '#/courses', icon: 'book', label: 'Cours' },
  { key: 'calendar', href: '#/calendar', icon: 'cal', label: 'Agenda' },
  { key: 'grades', href: '#/grades', icon: 'grade', label: 'Notes' },
  { key: 'news', href: '#/news', icon: 'bell', label: 'Annonces' },
];

export const route = $state({ hash: location.hash || '#/' });
// Quand le pager horizontal est actif, c'est lui qui anime le changement d'onglet.
export const flags = { pager: false };
let depthCounter = history.state?.i ?? 0;

// Profondeur : un onglet racine vaut 0, un devoir ou un cours ouvert vaut 1.
const depth = (h) => (/^#\/(a|courses)\/\d+/.test(h) ? 1 : 0);

function transition(next, update) {
  const dir = depth(next) > depth(route.hash) ? 'forward' : depth(next) < depth(route.hash) ? 'back' : 'tab';
  // Mouvement réduit : la transition reste, en simple fondu (voir style.css).
  if (!document.startViewTransition || (dir === 'tab' && flags.pager)) return update();
  document.documentElement.dataset.dir = dir;
  const t = document.startViewTransition(async () => { update(); await tick(); });
  t.finished.finally(() => delete document.documentElement.dataset.dir);
}

export function go(href, { replace = false } = {}) {
  if (href === route.hash) return;
  transition(href, () => {
    history[replace ? 'replaceState' : 'pushState']({ i: replace ? depthCounter : ++depthCounter }, '', href);
    route.hash = href;
  });
}

// Retour : l'historique si on est arrivé ici depuis l'application, sinon la racine de la section.
export function back(fallback = '#/') {
  if ((history.state?.i ?? 0) > 0) history.back();
  else go(fallback, { replace: true });
}

// popstate arrive avant hashchange : la route ne change que dans la transition, sinon l'image de départ serait déjà la nouvelle page.
let popping = null;
addEventListener('popstate', () => {
  const next = location.hash || '#/';
  popping = next;
  transition(next, () => { route.hash = next; popping = null; });
});
addEventListener('hashchange', () => { const h = location.hash || '#/'; if (h !== route.hash && h !== popping) route.hash = h; });

// Action pour les liens internes : un clic passe par go() au lieu d'ajouter une entrée d'historique brute.
export function link(node) {
  const onclick = (e) => {
    const href = node.getAttribute('href');
    if (!href?.startsWith('#/') || e.ctrlKey || e.metaKey || e.shiftKey || e.button) return;
    e.preventDefault();
    go(href);
  };
  node.addEventListener('click', onclick);
  return { destroy: () => node.removeEventListener('click', onclick) };
}
