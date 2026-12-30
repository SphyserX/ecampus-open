// Connexion automatique : à partir de l'identifiant et du mot de passe de l'établissement, joue la connexion de l'appli mobile
// (page de connexion eCampus, lien de l'établissement, CAS, formulaire SAML renvoyé à eCampus) et rend le token.
// Le mot de passe n'est ni gardé ni journalisé : il ne sert que dans cet appel.
import { rt } from '../core/runtime.mjs';
import { siteUrl } from '../core/moodle.mjs';
import { extractToken } from '../core/token.mjs';
import { createSession } from './http-session.mjs';
import { getMeta, setMeta } from './db.mjs';
import { encryptSecret, decryptSecret, fingerprint } from './secret.mjs';

export class SsoError extends Error {}
// Le CAS a refusé l'identifiant ou le mot de passe (et seulement cela : une page d'erreur quelconque n'en est pas un).
export class SsoRefusedError extends SsoError {}
// La page de connexion n'est pas celle où le mot de passe peut partir : il n'est pas envoyé.
export class SsoHostError extends SsoError {}

// Contrôle fait juste avant l'envoi du mot de passe : HTTPS (sauf adresse configurée en http, pour les tests locaux) et, si un hôte
// est retenu depuis la dernière connexion réussie, ce même hôte.
export function checkLoginHost(target, base, expected) {
  if (target.protocol !== 'https:' && !(target.protocol === 'http:' && new URL(base).protocol === 'http:')) {
    throw new SsoHostError(`La page de connexion n'est pas en HTTPS (${target.host}) : mot de passe non envoyé.`);
  }
  if (expected && target.host !== expected) {
    throw new SsoHostError(`La page de connexion est passée de ${expected} à ${target.host} : mot de passe non envoyé. Ne le ressaisis dans les réglages que si tu reconnais cette nouvelle adresse.`);
  }
}

// Identifiants gardés qu'un CAS a refusés : ils ne repartent plus vers cet hôte, quel que soit le déclencheur, tant qu'ils n'ont pas été
// ressaisis. En base, la liste chiffrée des empreintes (hôte, identifiant, mot de passe), effacée quand les identifiants changent.
const refusals = async (value) => (value ? (await decryptSecret(value).catch(() => '')).split(' ').filter(Boolean) : []);
export const wasRefused = async (host, user, password) => (await refusals(getMeta('cas_refused'))).includes(await fingerprint(host, user, password));
export async function rememberRefusal(host, user, password) {
  const key = await fingerprint(host, user, password);
  // Écrit seulement si la valeur lue est toujours là : un autre refus ou une ressaisie a pu passer pendant le chiffrement.
  for (;;) {
    const before = getMeta('cas_refused');
    const next = await encryptSecret([...new Set(await refusals(before)).add(key)].join(' '));
    if (getMeta('cas_refused') === before) { setMeta('cas_refused', next); return; }
  }
}

const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const decodeEntities = (s) => String(s ?? '')
  .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
  .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
  .replace(/&(amp|lt|gt|quot|apos);/g, (_, k) => ENT[k]);
// Valeur d'un attribut HTML, entre guillemets doubles, simples, ou sans guillemets.
const attr = (tag, name) => { const m = tag.match(new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>"']+))`, 'i')); return m ? (m[1] ?? m[2] ?? m[3]) : undefined; };

// Parcours des balises en une seule passe (indexOf, expressions sans retour arrière) : le temps reste proportionnel à la taille de la
// page, même si elle est hostile. Une balise s'arrête au premier « > ».
function* tags(html, names) {
  const open = new RegExp(`<(?:${names})\\b`, 'gi');
  for (let m; (m = open.exec(html));) {
    const gt = html.indexOf('>', open.lastIndex);
    if (gt < 0) return;
    yield { start: m[0], attrs: html.slice(open.lastIndex, gt), end: gt + 1 };
    open.lastIndex = gt + 1;
  }
}
// Éléments avec leur contenu, jusqu'à la première balise fermante.
function* blocks(html, name) {
  const open = new RegExp(`<${name}\\b`, 'gi'), close = new RegExp(`</${name}>`, 'gi');
  for (let m; (m = open.exec(html));) {
    const gt = html.indexOf('>', open.lastIndex);
    if (gt < 0) return;
    close.lastIndex = gt + 1;
    const c = close.exec(html);
    if (!c) return;
    yield { attrs: html.slice(open.lastIndex, gt), body: html.slice(gt + 1, c.index) };
    open.lastIndex = close.lastIndex;
  }
}

export function formsOf(html) {
  const out = [];
  for (const m of blocks(html, 'form')) {
    const fields = {};
    const inputs = [];
    let visible = 0;
    for (const i of tags(m.body, 'input|button')) {
      const name = attr(i.attrs, 'name');
      const type = (attr(i.attrs, 'type') ?? (i.start.startsWith('<button') ? 'submit' : 'text')).toLowerCase();
      const value = decodeEntities(attr(i.attrs, 'value'));
      if (name) { fields[name] = value; inputs.push({ name, type, value, checked: /\bchecked\b/i.test(i.attrs) }); }
      if (!['hidden', 'submit', 'button', 'checkbox', 'radio'].includes(type)) visible++;
    }
    out.push({ action: decodeEntities(attr(m.attrs, 'action')), method: (attr(m.attrs, 'method') ?? 'get').toLowerCase(), fields, inputs, hiddenOnly: visible === 0 });
  }
  return out;
}

// Liens de connexion par établissement sur la page d'eCampus (SAML) : texte du lien et adresse.
export function idpLinks(html, base) {
  const out = [];
  for (const m of blocks(html, 'a')) {
    const href = decodeEntities(attr(m.attrs, 'href'));
    if (!/\/auth\/[a-z0-9]+\/login\.php/i.test(href)) continue;
    const name = decodeEntities(m.body.replace(/<[^>]+(>?)/g, (tag, closed) => (closed ? ' ' : tag))).replace(/\s+/g, ' ').trim();
    out.push({ name, url: new URL(href, base).href });
  }
  return out;
}

// Page de consentement du serveur d'identité (Shibboleth) : transmission des informations d'identité au service. On la valide avec les
// cases cochées par défaut et sans mémoriser le choix (ni pour ce service, ni pour tous). Rend le corps du formulaire, ou null.
export function consentBody(form) {
  const names = new Set(form.inputs.map((i) => i.name));
  if (!names.has('_eventId_proceed') || !(names.has('_shib_idp_consentIds') || names.has('_shib_idp_consentOptions'))) return null;
  const body = new URLSearchParams();
  for (const i of form.inputs) {
    if (i.type === 'hidden' || i.type === 'text') body.append(i.name, i.value);
  }
  const ids = form.inputs.filter((i) => i.name === '_shib_idp_consentIds');
  for (const i of (ids.some((x) => x.checked) ? ids.filter((x) => x.checked) : ids)) body.append(i.name, i.value);
  const options = form.inputs.filter((i) => i.name === '_shib_idp_consentOptions');
  const choice = options.find((i) => i.value === '_shib_idp_doNotRememberConsent') ?? options.find((i) => i.checked);
  if (choice) body.append(choice.name, choice.value);
  const proceed = form.inputs.find((i) => i.name === '_eventId_proceed');
  body.append('_eventId_proceed', proceed.value || 'Accepter');
  return body;
}

// Redirection demandée par la page elle-même (balise meta refresh ou JavaScript).
function metaRefresh(html) {
  for (const tag of tags(html, 'meta')) {
    const refresh = /http-equiv\s*=\s*["']?refresh["']?/i.exec(tag.attrs);
    if (!refresh) continue;
    const from = tag.end - 1 - tag.attrs.length + refresh.index + refresh[0].length;
    for (const c of tag.attrs.slice(refresh.index + refresh[0].length).matchAll(/content\s*=\s*["']/gi)) {
      // La valeur va jusqu'au guillemet suivant, et peut contenir « > ».
      const quote = /["']/g;
      quote.lastIndex = from + c.index + c[0].length;
      const value = html.slice(quote.lastIndex, quote.exec(html)?.index);
      const url = value.match(/url\s*=\s*([^"'>\s]+)/i)?.[1];
      if (url) return url;
    }
  }
  return null;
}
export function htmlRedirect(html) {
  const js = () => html.match(/(?:window|document|top|self)\.location(?:\.href|\.replace\s*\()?\s*(?:=\s*)?(?:\(\s*)?["']([^"']+)["']/i)?.[1];
  const url = metaRefresh(html) ?? js();
  return url ? decodeEntities(url) : null;
}

const randomHex = (n) => [...globalThis.crypto.getRandomValues(new Uint8Array(n))].map((b) => b.toString(16).padStart(2, '0')).join('');
const isApp = (loc) => /^moodlemobile:\/\//i.test(loc);

// Où la connexion s'est arrêtée, sans rien de personnel : pages visitées (hôte et chemin), titre, structure des formulaires.
function diagnostic(history, page) {
  const trail = history.slice(-7).map((h) => `${h.status} ${h.host}${h.path}`).join(' > ');
  const title = (blocks(page.text, 'title').next().value?.body ?? '').replace(/\s+/g, ' ').trim().slice(0, 70);
  const forms = formsOf(page.text).slice(0, 3).map((f) => `${f.method.toUpperCase()} ${(f.action || '').split('?')[0].slice(-60) || '(même page)'} [${Object.keys(f.fields).slice(0, 8).join(',')}]`).join(' ; ');
  return `(Étapes : ${trail}. Dernière page : ${title ? `« ${title} »` : 'sans titre'}${forms ? `, formulaires : ${forms}` : ', sans formulaire'}.)`;
}

// Hôte où le mot de passe a été envoyé à la dernière connexion réussie. Oublié si ECAMPUS_URL a changé depuis : l'adresse vient de
// la configuration du serveur, pas d'eCampus.
// `expectedHost` vide : les identifiants viennent d'être saisis, l'hôte rencontré est appris.
// `stored` : identifiants gardés, jamais renvoyés à un CAS qui les a déjà refusés.
// `accept(token)` vérifie le token auprès d'eCampus : s'il lève une erreur, l'hôte n'est pas retenu.
export async function tokenFromCredentials({ username, password, expectedHost = null, stored = false, accept = null }) {
  const site = siteUrl();
  if (!site) throw new SsoError('ECAMPUS_URL manquant.');
  if (!username || !password) throw new SsoError('Identifiant et mot de passe requis.');
  const s = createSession({ label: 'Connexion eCampus' });
  const launch = `${site}/admin/tool/mobile/launch.php?${new URLSearchParams({ service: 'moodle_mobile_app', passport: randomHex(8), urlscheme: 'moodlemobile' })}`;

  let page = await s.follow(launch, {}, { stopAt: isApp });
  if (!page.stopped) {
    // Page de connexion d'eCampus : on choisit l'établissement (réglable : SSO_IDP, expression régulière sur le nom).
    let want;
    try { want = new RegExp(rt.env.SSO_IDP || 'Versailles|UVSQ', 'i'); } catch { throw new SsoError('Le réglage SSO_IDP n’est pas une expression régulière valide.'); }
    const links = idpLinks(page.text, page.url);
    const link = links.find((l) => want.test(l.name));
    if (!link) throw new SsoError(links.length
      ? `Établissement introuvable parmi : ${links.map((l) => l.name).join(', ')}. Règle SSO_IDP.`
      : 'La page de connexion d’eCampus ne propose pas de connexion par établissement.');
    page = await s.follow(link.url, {}, { stopAt: isApp });
  }

  const learnt = getMeta('sso_base');
  const expected = learnt && learnt !== site ? null : expectedHost;
  let sent = false;
  let loginHost = null;
  for (let step = 0; step < 16 && !page.stopped; step++) {
    const forms = formsOf(page.text);
    const cas = forms.find((f) => 'execution' in f.fields && 'password' in f.fields);
    if (cas) {
      // Le formulaire revient après l'envoi : le CAS a refusé les identifiants.
      if (sent) {
        if (stored) await rememberRefusal(loginHost, username, password);
        throw new SsoRefusedError(stored ? 'Les identifiants gardés sont refusés : ressaisis-les.' : 'Identifiant ou mot de passe refusé.');
      }
      const action = new URL(cas.action || '', page.url);
      if (!action.search) action.search = new URL(page.url).search;
      checkLoginHost(action, site, expected);
      if (stored && await wasRefused(action.host, username, password)) throw Object.assign(new SsoRefusedError('Les identifiants gardés sont refusés : ressaisis-les.'), { unsent: true });
      loginHost = action.host;
      const body = new URLSearchParams({ ...cas.fields, username, password, _eventId: 'submit' });
      sent = true;
      page = await s.follow(action.href, { method: 'POST', body: body.toString() }, { stopAt: isApp });
      continue;
    }
    const consent = forms.map((f) => ({ f, body: consentBody(f) })).find((x) => x.body);
    if (consent) {
      page = await s.follow(new URL(consent.f.action || '', page.url).href, { method: 'POST', body: consent.body.toString() }, { stopAt: isApp });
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
  let token;
  try { token = extractToken(page.stopLocation).token; } catch { throw new SsoError('eCampus n’a pas renvoyé de token exploitable.'); }
  await accept?.(token);
  if (loginHost) { setMeta('sso_host', loginHost); setMeta('sso_base', site); }
  return token;
}
