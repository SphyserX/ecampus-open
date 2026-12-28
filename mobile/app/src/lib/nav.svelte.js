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
// Onglets affichés ; `grades` faux retire l'onglet Notes.
export const tabsFor = (grades) => NAV.filter((n) => n.key !== 'grades' || grades);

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

// Niveaux intérieurs à un écran (recherche ouverte) : onBack(fermer) les déclare, la fonction rendue les retire.
const inner = [];
export function onBack(fn) {
  inner.push(fn);
  return () => { const i = inner.lastIndexOf(fn); if (i >= 0) inner.splice(i, 1); };
}

// Bouton Retour d'Android (appelé par MainActivity), un niveau à la fois : la feuille ouverte la plus récente, puis le
// niveau intérieur de l'écran, puis l'historique de l'appli, puis l'onglet « À rendre ». Renvoie false quand il ne reste
// rien à faire : le natif quitte alors l'appli.
window.ecampusBack = () => {
  const open = [...document.querySelectorAll('dialog[open]')].pop();
  if (open) {
    const ev = new Event('cancel', { cancelable: true });
    if (open.dispatchEvent(ev)) open.close();
    return true;
  }
  if (inner.length) { inner.pop()(); return true; }
  if ((history.state?.i ?? 0) > 0) { history.back(); return true; }
  if (depth(route.hash) > 0) { go(route.hash.startsWith('#/courses/') ? '#/courses' : '#/', { replace: true }); return true; }
  if (route.hash !== '#/') { go('#/', { replace: true }); return true; }
  return false;
};

// popstate arrive avant hashchange : la route ne change que dans la transition, sinon l'image de départ serait déjà la nouvelle page.
let popping = null;
addEventListener('popstate', () => {
  const next = location.hash || '#/';
  depthCounter = history.state?.i ?? 0;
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
