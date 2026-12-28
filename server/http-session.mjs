// Petit client HTTP avec cookies, pour les connexions CAS / SAML : redirections suivies à la main (on peut s'arrêter
// sur une adresse qui n'est pas du web, comme moodlemobile://), cookies gardés par hôte, jamais de journal des corps.
import { rt } from '../core/runtime.mjs';

const MAX_BYTES = 5 * 1024 * 1024;

// Cookies par hôte, avec leur chemin. Un cookie supprimé par le serveur (valeur vide, Max-Age nul ou négatif, Expires passé) n'est plus renvoyé.
// Le domaine n'est pas géré : un cookie n'est envoyé qu'à l'hôte qui l'a posé.
export class CookieJar {
  jar = new Map();
  store(host, setCookie = []) {
    const m = this.jar.get(host) ?? new Map();
    for (const raw of setCookie) {
      const [pair, ...attrs] = raw.split(';');
      const i = pair.indexOf('=');
      if (i <= 0) continue;
      const name = pair.slice(0, i).trim(), value = pair.slice(i + 1).trim();
      let path = '/', gone = value === '' && attrs.some((a) => /^\s*(max-age|expires)\s*=/i.test(a));
      for (const a of attrs) {
        const [k, ...v] = a.split('=');
        const key = k.trim().toLowerCase(), val = v.join('=').trim();
        if (key === 'path' && val.startsWith('/')) path = val;
        if (key === 'max-age' && Number(val) <= 0) gone = true;
        if (key === 'expires' && Date.parse(val) <= Date.now()) gone = true;
      }
      const id = `${name}\0${path}`;
      if (gone) m.delete(id); else m.set(id, { name, value, path });
    }
    this.jar.set(host, m);
  }
  header(host, pathname = '/') {
    return [...(this.jar.get(host)?.values() ?? [])]
      .filter((c) => pathname === c.path || pathname.startsWith(c.path.endsWith('/') ? c.path : `${c.path}/`))
      .map((c) => `${c.name}=${c.value}`).join('; ');
  }
}

export function createSession({ label = 'Session', userAgent = 'ecampus-open' } = {}) {
  const f = rt.fetchExtra ?? fetch;
  const jar = new CookieJar();
  // Pages visitées (statut, hôte, chemin) : sert aux messages de diagnostic, sans requête, cookie ni corps.
  const history = [];
  async function request(url, { method = 'GET', body = null } = {}) {
    const u = new URL(url);
    const headers = { 'User-Agent': userAgent, Accept: '*/*' };
    const cookies = jar.header(u.host, u.pathname);
    if (cookies) headers.Cookie = cookies;
    if (body) headers['Content-Type'] = 'application/x-www-form-urlencoded';
    rt.calls++;
    let res;
    try { res = await f(url, { method, headers, body, redirect: 'manual', signal: AbortSignal.timeout(20000) }); }
    catch (e) { throw new Error(`${label} : ${e.code || e.cause?.code || e.name}`); }
    jar.store(u.host, res.headers.getSetCookie?.() ?? []);
    history.push({ status: res.status, host: u.host, path: u.pathname.replace(/;[^/]*/g, '').replace(/[0-9a-f]{16,}/gi, '…') });
    const text = await res.text();
    if (text.length > MAX_BYTES) throw new Error(`${label} : réponse trop grosse`);
    const loc = res.headers.get('location');
    return { status: res.status, location: loc ? new URL(loc, u).href : null, text };
  }
  // Suit les redirections ; `stopAt(adresse)` vrai : on s'arrête sans la demander (résultat { stopped: true, stopLocation }).
  async function follow(url, opts, { stopAt } = {}) {
    let res = await request(url, opts);
    let at = url;
    for (let hops = 0; res.location && res.status >= 300 && res.status < 400; hops++) {
      if (stopAt?.(res.location)) return { ...res, url: at, stopped: true, stopLocation: res.location };
      if (hops > 12) throw new Error(`${label} : trop de redirections`);
      at = res.location;
      res = await request(at);
    }
    return { ...res, url: at };
  }
  return { request, follow, history };
}
