// Petit client HTTP avec cookies, pour les connexions CAS / SAML : redirections suivies à la main (on peut s'arrêter
// sur une adresse qui n'est pas du web, comme moodlemobile://), cookies gardés par hôte, jamais de journal des corps.
import { rt } from './runtime.mjs';
import { timeoutSignal } from './timeout.mjs';

const MAX_BYTES = 5 * 1024 * 1024;

export function createSession({ label = 'Session', userAgent = 'ecampus-open' } = {}) {
  const f = rt.fetchExtra ?? fetch;
  const jar = new Map();
  // Pages visitées (statut, hôte, chemin) : sert aux messages de diagnostic, sans requête, cookie ni corps.
  const history = [];
  const cookieHeader = (host) => [...(jar.get(host) ?? new Map())].map(([k, v]) => `${k}=${v}`).join('; ');
  function store(host, setCookie = []) {
    const m = jar.get(host) ?? new Map();
    for (const c of setCookie) {
      const [pair] = c.split(';');
      const i = pair.indexOf('=');
      if (i > 0) m.set(pair.slice(0, i).trim(), pair.slice(i + 1).trim());
    }
    jar.set(host, m);
  }
  async function request(url, { method = 'GET', body = null } = {}) {
    const u = new URL(url);
    const headers = { 'User-Agent': userAgent, Accept: '*/*' };
    const cookies = cookieHeader(u.host);
    if (cookies) headers.Cookie = cookies;
    if (body) headers['Content-Type'] = 'application/x-www-form-urlencoded';
    rt.calls++;
    let res;
    try { res = await f(url, { method, headers, body, redirect: 'manual', signal: timeoutSignal(20000) }); }
    catch (e) { throw new Error(`${label} : ${e.code || e.cause?.code || e.name}`); }
    store(u.host, res.headers.getSetCookie?.() ?? []);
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
