// Lien vers une page d'eCampus : sur Android, ouvre l'application Moodle à la bonne page (repli sur le site si elle
// n'est pas installée) ; ailleurs, le site normal dans un nouvel onglet.
// Format officiel : moodlemobile://<site>?redirect=<page> (application Moodle 3.7 et plus).
const android = /Android/i.test(navigator.userAgent);

export function ecampusLink(url) {
  if (!url) return { href: '#', newTab: false };
  let u;
  try { u = new URL(url); } catch { return { href: url, newTab: true }; }
  if (!android || !/^\/(mod|course|calendar|grade|user|message)\//.test(u.pathname)) return { href: url, newTab: true };
  const site = u.origin;
  const intent = `intent://${site}?redirect=${encodeURIComponent(url)}#Intent;scheme=moodlemobile;package=com.moodle.moodlemobile;S.browser_fallback_url=${encodeURIComponent(url)};end`;
  return { href: intent, newTab: false };
}
