// Plateforme de test sous Node : SQLite intégré (node:sqlite) et réseau par fetch vers le faux eCampus.
// Le token est gardé dans une variable du module, comme le ferait le stockage natif.
import { DatabaseSync } from 'node:sqlite';
import { mkdir, rename, rm, stat, readFile } from 'node:fs/promises';
import { createWriteStream } from 'node:fs';
import { dirname, join } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { keepAbsences, publicationSetting, published } from '../../core/absences.mjs';

export function nodeDriver(path = ':memory:') {
  const db = new DatabaseSync(path);
  db.exec('PRAGMA foreign_keys = ON');
  return {
    exec: async (sql) => { db.exec(sql); },
    run: async (sql, params) => { const r = db.prepare(sql).run(...params); return { changes: Number(r.changes) }; },
    all: async (sql, params) => db.prepare(sql).all(...params).map((r) => ({ ...r })),
    begin: async () => db.exec('BEGIN'),
    commit: async () => db.exec('COMMIT'),
    rollback: async () => db.exec('ROLLBACK'),
    close: async () => db.close(),
  };
}

// Client ScoDoc des tests, même déroulé que Scodoc.java : doAuth.php, formulaire du CAS, ticket, puis data.php.
// `evaluation` : notes de la promo à cette évaluation au lieu du bulletin. `setting` : lit le réglage de publication des absences.
async function scodocFetch(fetchImpl, base, creds, evaluation, setting) {
  const jar = new Map();
  const req = async (url, init = {}) => {
    const u = new URL(url);
    const res = await fetchImpl(u.href, { ...init, redirect: 'manual', headers: { ...(init.headers ?? {}), cookie: jar.get(u.host) ?? '' } });
    // Un même cookie posé deux fois : le dernier l'emporte (site des bulletins).
    for (const c of res.headers.getSetCookie()) jar.set(u.host, c.split(';')[0]);
    return res;
  };
  const follow = async (url) => {
    for (let hop = 0; hop < 9; hop++) {
      const res = await req(url);
      const loc = res.headers.get('location');
      if (res.status >= 300 && res.status < 400 && loc) { url = new URL(loc, url).href; continue; }
      return { res, url, text: await res.text() };
    }
    throw Object.assign(new Error('redirections'), { code: 'network' });
  };
  const form = await follow(`${base}/services/doAuth.php`);
  const execution = form.text.match(/name="execution"\s+value="([^"]+)"/)?.[1];
  const action = form.text.match(/<form[^>]*id="fm1"[^>]*\saction="([^"]+)"/)?.[1];
  if (!execution || !action) throw Object.assign(new Error('format'), { code: 'format' });
  const target = new URL(action.replace(/&amp;/g, '&'), form.url);
  if (!target.search) target.search = new URL(form.url).search;
  if (target.host !== creds.host) throw Object.assign(new Error('hôte'), { code: 'host' });
  const post = await req(target.href, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ username: creds.user, password: creds.password, execution, _eventId: 'submit', geolocation: '' }) });
  const loc = post.headers.get('location');
  if (!loc?.includes('ticket=')) throw Object.assign(new Error('refusé'), { code: /type="password"/.test(await post.text()) ? 'refused' : 'cas' });
  await follow(new URL(loc, target).href);
  const query = async (q, params = {}) => JSON.parse((await follow(`${base}/services/data.php?${new URLSearchParams({ q, ...params })}`)).text);
  if (evaluation != null) {
    const notes = await query('listeNotes', { eval: evaluation });
    if (!Array.isArray(notes)) throw Object.assign(new Error('scodoc'), { code: 'scodoc' });
    return { notes };
  }
  const out = [];
  for (const s of await query('semestresEtudiant')) {
    const id = String(s.formsemestre_id);
    const response = await query('relevéEtudiant', { semestre: id });
    const r = response['relevé'] ?? {};
    const { publie, ues, ressources, saes, options } = r;
    const sem = r.semestre ?? {};
    out.push({ id, semestre: { formsemestre_id: s.formsemestre_id, titre_num: s.titre_num, titre: s.titre, date_debut: s.date_debut },
      releve: { publie, ues, ressources, saes, options, semestre: { numero: sem.numero, annee_universitaire: sem.annee_universitaire, date_debut: sem.date_debut, notes: sem.notes, rang: sem.rang, ECTS: sem.ECTS } }, response });
  }
  const publication = out.length ? await setting(query) : null;
  return { semestres: out.map(({ response, ...s }) => ({ ...s, absences: published(publication, response['relevé']) ? keepAbsences(response) : null })) };
}

// root : dossier des fichiers téléchargés ; net : état du réseau simulé ({ connected, metered }), modifiable par les tests.
// login(url, { creds, capture }) : fausse WebView de connexion ; `capture` reçoit { user, password, host } quand la case
// « Garder mes identifiants » est cochée, `creds` rejoue des identifiants gardés (reconnexion automatique).
export function nodeNet({ fetchImpl = fetch, login = null, root = null, net = { connected: true, metered: false }, scodocBase = null } = {}) {
  let token = null, site = null;
  let creds = null, blocked = false, captured = null;
  // Réglage de publication des absences, demandé une fois par jour au plus (Scodoc.java le garde de même).
  let kept = null;
  const setting = async (query) => {
    if (kept && Date.now() - kept.at < 86400e3) return kept.setting;
    kept = { at: Date.now(), setting: publicationSetting(await query('donnéesAuthentification')) };
    return kept.setting;
  };
  return {
    net,
    network: async () => ({ ...net }),
    localUrl: null,
    fileExists: async (path) => { try { return (await stat(join(root, path))).isFile(); } catch { return false; } },
    deleteFile: (path) => rm(join(root, path), { force: true }),
    // Écrit d'abord dans un fichier « .part », renommé à la fin : un téléchargement coupé ne laisse jamais un fichier tronqué.
    async download(url, path) {
      if (!token) throw Object.assign(new Error('pas de jeton'), { code: 'notoken' });
      if (!net.connected) throw Object.assign(new Error('réseau'), { code: 'offline' });
      const u = new URL(url);
      u.pathname = u.pathname.replace(/^\/pluginfile\.php\//, '/webservice/pluginfile.php/');
      u.searchParams.set('token', token);
      const res = await fetchImpl(u.href);
      if (!res.ok) throw Object.assign(new Error(`HTTP ${res.status}`), { code: 'http' });
      const dest = join(root, path);
      await mkdir(dirname(dest), { recursive: true });
      await pipeline(Readable.fromWeb(res.body), createWriteStream(`${dest}.part`));
      await rename(`${dest}.part`, dest);
      return { size: (await stat(dest)).size };
    },
    hasToken: async () => !!token,
    setToken: async (t, s) => { token = t; site = s; },
    clearToken: async () => { token = null; },
    async login(launchUrl, { keep = false } = {}) {
      captured = null;
      const back = login ? await login(launchUrl, { capture: (c) => { captured = c; } }) : null;
      if (back && keep && captured) { creds = captured; blocked = false; }
      return back;
    },
    async renew(launchUrl) {
      if (!creds) throw Object.assign(new Error('nocreds'), { code: 'nocreds' });
      if (blocked) throw Object.assign(new Error('blocked'), { code: 'blocked' });
      const back = login ? await login(launchUrl, { creds }) : null;
      if (!back) { blocked = true; throw Object.assign(new Error('refused'), { code: 'refused' }); }
      return back;
    },
    credentials: async () => ({ stored: !!creds, blocked: !!creds && blocked, user: creds?.user ?? null }),
    forgetCredentials: async () => { creds = null; blocked = false; kept = null; },
    // Pour les tests : identifiants posés ou changés directement.
    setCredentials: (c) => { creds = c; blocked = false; },
    scodocNotes(id) { return this.scodoc(id); },
    async scodoc(evaluation = null) {
      if (!creds) throw Object.assign(new Error('nocreds'), { code: 'nocreds' });
      if (blocked) throw Object.assign(new Error('blocked'), { code: 'blocked' });
      try { return await scodocFetch(fetchImpl, scodocBase, creds, evaluation, setting); } catch (e) {
        if (e.code === 'refused') blocked = true;
        throw Object.assign(new Error(e.code ?? 'network'), { code: e.code ?? 'network' });
      }
    },
    // Téléchargement sans jeton (emploi du temps) : redirections suivies à la main, 4 au plus.
    async get(url, { timeoutMs }) {
      let target = new URL(url);
      for (let hop = 0; hop < 5; hop++) {
        let res;
        try { res = await fetchImpl(target.href, { redirect: 'manual', signal: AbortSignal.timeout(timeoutMs) }); } catch (e) { throw Object.assign(new Error('réseau'), { code: e.name === 'TimeoutError' ? 'timeout' : 'network' }); }
        const loc = res.headers.get('location');
        if (res.status >= 300 && res.status < 400 && loc) { target = new URL(loc, target); continue; }
        return { status: res.status, body: await res.text() };
      }
      throw Object.assign(new Error('trop de redirections'), { code: 'network' });
    },
    // Envoi d'un fichier dans la zone brouillon de l'utilisateur ; itemid 0 crée la zone, puis on réutilise celui renvoyé.
    async upload(path, name, itemid) {
      if (!token) throw Object.assign(new Error('pas de jeton'), { code: 'notoken' });
      if (!net.connected) throw Object.assign(new Error('réseau'), { code: 'network' });
      const form = new FormData();
      form.set('token', token); form.set('filearea', 'draft'); form.set('itemid', String(itemid)); form.set('filepath', '/');
      form.set('file_1', new Blob([await readFile(join(root, path))]), name);
      const res = await fetchImpl(`${site}/webservice/upload.php`, { method: 'POST', body: form });
      const out = await res.json().catch(() => null);
      if (!res.ok || !Array.isArray(out) || !out[0]?.itemid) throw Object.assign(new Error('refusé'), { code: 'http' });
      return { itemid: out[0].itemid };
    },
    async ws(site, wsfunction, params, { timeoutMs }) {
      if (!token) throw Object.assign(new Error('pas de token'), { code: 'notoken' });
      let res;
      try {
        res = await fetchImpl(`${site}/webservice/rest/server.php`, {
          method: 'POST',
          headers: { 'content-type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({ ...params, wstoken: token, wsfunction, moodlewsrestformat: 'json' }),
          signal: AbortSignal.timeout(timeoutMs),
        });
      } catch (e) { throw Object.assign(new Error('réseau'), { code: e.name === 'TimeoutError' ? 'timeout' : 'network' }); }
      return { status: res.status, body: await res.text() };
    },
  };
}
