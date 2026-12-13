// Connexion automatique : à partir de l'identifiant et du mot de passe de l'établissement, joue la connexion de l'appli mobile
// (page de connexion eCampus, lien de l'établissement, CAS, formulaire SAML renvoyé à eCampus) et rend le token.
// Le mot de passe n'est ni gardé ni journalisé : il ne sert que dans cet appel.
import { rt } from './runtime.mjs';
import { siteUrl } from './moodle.mjs';
import { extractToken } from './token.mjs';
import { createSession } from './http-session.mjs';

export class SsoError extends Error {}

const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const decodeEntities = (s) => String(s ?? '')
  .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
  .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
  .replace(/&(amp|lt|gt|quot|apos);/g, (_, k) => ENT[k]);
// Valeur d'un attribut HTML, entre guillemets doubles, simples, ou sans guillemets.
const attr = (tag, name) => { const m = tag.match(new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>"']+))`, 'i')); return m ? (m[1] ?? m[2] ?? m[3]) : undefined; };

export function formsOf(html) {
  const out = [];
  for (const m of html.matchAll(/<form\b([^>]*)>([\s\S]*?)<\/form>/gi)) {
    const fields = {};
    let visible = 0;
    for (const i of m[2].matchAll(/<input\b([^>]*)>/gi)) {
      const name = attr(i[1], 'name');
      const type = (attr(i[1], 'type') ?? 'text').toLowerCase();
      if (name) fields[name] = decodeEntities(attr(i[1], 'value'));
      if (!['hidden', 'submit', 'button'].includes(type)) visible++;
    }
    out.push({ action: decodeEntities(attr(m[1], 'action')), method: (attr(m[1], 'method') ?? 'get').toLowerCase(), fields, hiddenOnly: visible === 0 });
  }
  return out;
}

// Liens de connexion par établissement sur la page d'eCampus (SAML) : texte du lien et adresse.
export function idpLinks(html, base) {
  const out = [];
  for (const m of html.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/gi)) {
    const href = decodeEntities(attr(m[1], 'href'));
    if (!/\/auth\/[a-z0-9]+\/login\.php/i.test(href)) continue;
    const name = decodeEntities(m[2].replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
    out.push({ name, url: new URL(href, base).href });
  }
  return out;
}

// Redirection demandée par la page elle-même (balise meta refresh ou JavaScript).
export function htmlRedirect(html) {
  const meta = html.match(/<meta\b[^>]*http-equiv\s*=\s*["']?refresh["']?[^>]*content\s*=\s*["'][^"']*url\s*=\s*([^"'>\s]+)/i)?.[1];
  const js = html.match(/(?:window|document|top|self)\.location(?:\.href|\.replace\s*\()?\s*=?\s*\(?\s*["']([^"']+)["']/i)?.[1];
  const url = meta ?? js;
  return url ? decodeEntities(url) : null;
}

const randomHex = (n) => [...globalThis.crypto.getRandomValues(new Uint8Array(n))].map((b) => b.toString(16).padStart(2, '0')).join('');
const isApp = (loc) => /^moodlemobile:\/\//i.test(loc);

// Où la connexion s'est arrêtée, sans rien de personnel : pages visitées (hôte et chemin), titre, structure des formulaires.
function diagnostic(history, page) {
  const trail = history.slice(-7).map((h) => `${h.status} ${h.host}${h.path}`).join(' > ');
  const title = (page.text.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] ?? '').replace(/\s+/g, ' ').trim().slice(0, 70);
  const forms = formsOf(page.text).slice(0, 3).map((f) => `${f.method.toUpperCase()} ${(f.action || '').split('?')[0].slice(-60) || '(même page)'} [${Object.keys(f.fields).slice(0, 8).join(',')}]`).join(' ; ');
  return `(Étapes : ${trail}. Dernière page : ${title ? `« ${title} »` : 'sans titre'}${forms ? `, formulaires : ${forms}` : ', sans formulaire'}.)`;
}

export async function tokenFromCredentials({ username, password }) {
  const site = siteUrl();
  if (!site) throw new SsoError('ECAMPUS_URL manquant.');
  if (!username || !password) throw new SsoError('Identifiant et mot de passe requis.');
  const s = createSession({ label: 'Connexion eCampus' });
  const launch = `${site}/admin/tool/mobile/launch.php?${new URLSearchParams({ service: 'moodle_mobile_app', passport: randomHex(8), urlscheme: 'moodlemobile' })}`;

  let page = await s.follow(launch, {}, { stopAt: isApp });
  if (!page.stopped) {
    // Page de connexion d'eCampus : on choisit l'établissement (réglable : SSO_IDP, expression régulière sur le nom).
    const want = new RegExp(rt.env.SSO_IDP || 'Versailles|UVSQ', 'i');
    const links = idpLinks(page.text, page.url);
    const link = links.find((l) => want.test(l.name));
    if (!link) throw new SsoError(links.length
      ? `Établissement introuvable parmi : ${links.map((l) => l.name).join(', ')}. Règle SSO_IDP.`
      : 'La page de connexion d’eCampus ne propose pas de connexion par établissement.');
    page = await s.follow(link.url, {}, { stopAt: isApp });
  }

  let sent = false;
  for (let step = 0; step < 16 && !page.stopped; step++) {
    const forms = formsOf(page.text);
    const cas = forms.find((f) => 'execution' in f.fields && 'password' in f.fields);
    if (cas) {
      // Le formulaire revient après l'envoi : le CAS a refusé les identifiants.
      if (sent) throw new SsoError('Identifiant ou mot de passe refusé.');
      const action = new URL(cas.action || '', page.url);
      if (!action.search) action.search = new URL(page.url).search;
      const body = new URLSearchParams({ ...cas.fields, username, password, _eventId: 'submit' });
      sent = true;
      page = await s.follow(action.href, { method: 'POST', body: body.toString() }, { stopAt: isApp });
      continue;
    }
    // Passerelle SAML (ou tout formulaire qui ne contient que des champs cachés) : on le renvoie tel quel,
    // comme le ferait le JavaScript de la page.
    const auto = forms.find((f) => !('password' in f.fields) && Object.keys(f.fields).length && (f.hiddenOnly || 'SAMLResponse' in f.fields || 'SAMLRequest' in f.fields));
    if (auto) {
      const target = new URL(auto.action || '', page.url);
      if (auto.method === 'post') page = await s.follow(target.href, { method: 'POST', body: new URLSearchParams(auto.fields).toString() }, { stopAt: isApp });
      else { for (const [k, v] of Object.entries(auto.fields)) target.searchParams.set(k, v); page = await s.follow(target.href, {}, { stopAt: isApp }); }
      continue;
    }
    const to = htmlRedirect(page.text);
    if (to && sent) { page = await s.follow(new URL(to, page.url).href, {}, { stopAt: isApp }); continue; }
    break;
  }
  if (!page.stopped) {
    const where = diagnostic(s.history, page);
    throw new SsoError(sent
      ? `Connexion non terminée : eCampus n'a pas renvoyé le token après l'envoi des identifiants (double authentification ou page inattendue). ${where} Utilise la saisie manuelle du token.`
      : `Page de connexion inattendue. ${where} Utilise la saisie manuelle du token.`);
  }
  try { return extractToken(page.stopLocation).token; } catch { throw new SsoError('eCampus n’a pas renvoyé de token exploitable.'); }
}
