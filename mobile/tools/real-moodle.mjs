// Le cœur de l'appli (plateforme Node) contre un vrai Moodle de test, et les mêmes sondes contre le faux eCampus :
// toute différence entre les deux est un bug du faux ou de l'appli. Jamais contre le vrai eCampus.
// MOODLE_ENV=<fichier> node tools/real-moodle.mjs   (fichier : MOODLE_URL, MOODLE_USER, MOODLE_PASS ; défaut
// ~/build/ecampus-mobile/moodle-test.env). MOODLE_CONNECT=127.0.0.1 : hôte joint à la place de celui de MOODLE_URL
// (tunnel SSH), l'en-tête Host restant celui du site, comme le voit Moodle.
import http from 'node:http';
import { readFileSync } from 'node:fs';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir, homedir } from 'node:os';
import { join } from 'node:path';
import { initRuntime, rt } from '../local/runtime.mjs';
import { createDb } from '../../core/db.mjs';
import { ensureSchema } from '../local/schema.mjs';
import { nodeDriver, nodeNet } from '../platform/node.mjs';
import { runSync } from '../../core/sync.mjs';
import { call } from '../../core/moodle.mjs';
import { createApi } from '../local/routes.mjs';
import { connect } from '../local/auth.mjs';
import { uploadName } from '../../core/moodlefile.mjs';
import { mockMoodle } from '../mock/mock-moodle.mjs';

const envFile = process.env.MOODLE_ENV || join(homedir(), 'build/ecampus-mobile/moodle-test.env');
const conf = Object.fromEntries(readFileSync(envFile, 'utf8').split('\n').filter((l) => l.includes('=')).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]));
const SITE = conf.MOODLE_URL.replace(/\/$/, '');
if (/paris-saclay\.fr/i.test(SITE)) throw new Error('Jamais contre le vrai eCampus.');
const CONNECT = process.env.MOODLE_CONNECT || '127.0.0.1';

let fails = 0;
const check = (label, ok, seen) => { console.log(`${ok ? 'OK   ' : 'ÉCHEC'}  ${label}${ok ? '' : ` : ${seen}`}`); if (!ok) fails++; };
const note = (label) => console.log(`       ${label}`);

// fetch vers le site par le tunnel : connexion à CONNECT, en-tête Host du site (le fetch de Node ne permet pas de le fixer).
function siteFetch(url, init = {}) {
  return new Promise(async (resolve, reject) => {
    const req = new Request(url, init);
    const u = new URL(req.url);
    const body = ['GET', 'HEAD'].includes(req.method) ? null : Buffer.from(await req.arrayBuffer());
    const headers = { ...Object.fromEntries(req.headers), host: u.host };
    if (body) headers['content-length'] = String(body.length);
    const r = http.request({ host: CONNECT, port: u.port || 80, path: u.pathname + u.search, method: req.method, headers }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        const h = new Headers();
        for (const [k, v] of Object.entries(res.headers)) for (const x of [].concat(v)) h.append(k, x);
        resolve(new Response([204, 304].includes(res.statusCode) ? null : Buffer.concat(chunks), { status: res.statusCode, headers: h }));
      });
    });
    r.on('error', reject);
    init.signal?.addEventListener('abort', () => { r.destroy(); reject(Object.assign(new Error('délai'), { name: 'TimeoutError' })); });
    if (body) r.write(body);
    r.end();
  });
}

// Connexion comme dans la WebView : launch.php, page de connexion de Moodle (formulaire et logintoken), retour moodlemobile://.
async function webLogin(launch) {
  const jar = new Map();
  const cookie = () => [...jar].map(([k, v]) => `${k}=${v}`).join('; ');
  const keep = (res) => { for (const c of res.headers.getSetCookie?.() ?? []) { const [kv] = c.split(';'); const i = kv.indexOf('='); jar.set(kv.slice(0, i), kv.slice(i + 1)); } };
  let url = launch;
  for (let i = 0; i < 15; i++) {
    let res = await siteFetch(url, { headers: { cookie: cookie() }, redirect: 'manual' });
    keep(res);
    const loc = res.headers.get('location');
    if (loc?.startsWith('moodlemobile://')) return loc;
    if (loc) { url = new URL(loc, url).href; continue; }
    const html = await res.text();
    const meta = html.match(/http-equiv="refresh"[^>]*url=([^"]+)"/i) ?? html.match(/location\.href\s*=\s*"([^"]+)"/);
    if (meta?.[1].startsWith('moodlemobile://')) return meta[1].replace(/&amp;/g, '&');
    const token = html.match(/name="logintoken" value="([^"]+)"/)?.[1];
    if (!token) { note(`page inattendue pendant la connexion : ${url} ${html.replace(/\s+/g, ' ').slice(0, 300)}`); return null; }
    res = await siteFetch(`${SITE}/login/index.php`, { method: 'POST', redirect: 'manual', headers: { cookie: cookie(), 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ username: conf.MOODLE_USER, password: conf.MOODLE_PASS, logintoken: token, anchor: '' }) });
    keep(res);
    url = new URL(res.headers.get('location') ?? `${SITE}/login/index.php`, SITE).href;
  }
  return null;
}

// Runtime du cœur sur un site donné ; chaque appel web service en erreur est relevé (la synchro les avale).
async function runtime(site, fetchImpl, login) {
  const root = await mkdtemp(join(tmpdir(), 'ecampus-reel-'));
  const net = nodeNet({ fetchImpl, login, root });
  const wsErrors = [];
  const ws = net.ws;
  net.ws = async (s, fn, params, o) => {
    const r = await ws(s, fn, params, o);
    try { const d = JSON.parse(r.body); if (d?.exception) wsErrors.push({ fn, errorcode: d.errorcode, debuginfo: d.debuginfo }); } catch { wsErrors.push({ fn, errorcode: 'badjson' }); }
    return r;
  };
  initRuntime({ env: { ECAMPUS_URL: site, PAUSE_MS: 0 }, db: createDb(nodeDriver()), net, calls: 0, onSync: () => {} });
  await ensureSchema(rt.db);
  const api = createApi();
  const req = async (method, path, b) => {
    const r = await api.fetch(new Request(`http://app${path}`, { method, body: b === undefined ? undefined : JSON.stringify(b) }));
    const j = await r.json();
    return Array.isArray(j) ? j : { status: r.status, ...j };
  };
  let n = 0;
  const pick = async (id, name, text = 'contenu de test') => {
    const path = `depots/${id}/${Date.now()}-${n++}.bin`;
    await mkdir(join(root, `depots/${id}`), { recursive: true });
    await writeFile(join(root, path), text);
    return { path, name, size: Buffer.byteLength(text) };
  };
  return { root, net, req, pick, wsErrors };
}

async function scenarios() {
  console.log(`== Cœur contre le Moodle de test (${SITE})`);
  const env = await runtime(SITE, siteFetch, webLogin);
  const { req, pick, wsErrors } = env;
  const c = await connect().catch((e) => ({ error: e.message }));
  check(`connexion par launch.php, signature vérifiée (${JSON.stringify(c)})`, c.ok === true, JSON.stringify(c));
  if (!c.ok) return;
  await runSync('test');
  const ov = await req('GET', '/api/overview');
  check(`synchro sans erreur (${ov.assignments.length} devoirs, erreur : ${ov.sync.error || 'aucune'})`, !ov.sync.error && ov.assignments.length >= 9, JSON.stringify(ov.sync));
  check(`aucun appel web service refusé pendant la synchro (${wsErrors.length})`, wsErrors.length === 0, JSON.stringify(wsErrors));
  const byName = (n) => ov.assignments.find((a) => a.name === n)?.id;
  const courses = await req('GET', '/api/courses');
  check(`cours nommés comme sur eCampus (${courses.map((x) => x.name).join(' ; ')})`, courses.some((x) => x.name === 'Réseaux de test'), JSON.stringify(courses.map((x) => x.name)));

  // Noms piégés : le nom calculé par l'appli doit être celui que Moodle enregistre.
  const id = byName('Fichiers seulement');
  await req('DELETE', `/api/assignments/${id}/deposit`);
  // Cinq fichiers au plus sur ce devoir : quatre noms piégés, plus l'ajout qui suit.
  const trap = ["Capture d'écran.png", 'rapport "final" v2 & <TP:1>.pdf', 'cours 📚 été #1 ?.pdf', `${'long'.repeat(70)}.pdf`];
  const prep = await req('POST', `/api/assignments/${id}/deposit/files`, { files: await Promise.all(trap.map((t) => pick(id, t))) });
  check(`noms préparés (${prep.pending?.files.map((f) => f.name).join(' | ')})`, prep.pending?.files.length === trap.length, JSON.stringify(prep).slice(0, 300));
  let chk = await req('POST', `/api/assignments/${id}/deposit/check`);
  let sent = await req('POST', `/api/assignments/${id}/deposit/send`, { seen: chk.server.map((f) => f.name) });
  check(`dépôt aux noms piégés reçu tel que prévu (reçu : ${sent.actual?.map((f) => f.name).join(' | ')})`, sent.ok === true, JSON.stringify(sent).slice(0, 600));

  // Fichiers gardés : retéléchargés depuis l'adresse que donne Moodle (noms à espaces, #, emoji) puis renvoyés.
  await req('POST', `/api/assignments/${id}/deposit/files`, { files: [await pick(id, 'ajout.pdf')] });
  chk = await req('POST', `/api/assignments/${id}/deposit/check`);
  sent = await req('POST', `/api/assignments/${id}/deposit/send`, { seen: chk.server.map((f) => f.name) });
  check(`fichiers gardés retéléchargés et renvoyés (${sent.actual?.length ?? 0} fichiers)`, sent.ok === true && sent.actual.length === trap.length + 1, JSON.stringify(sent).slice(0, 600));
  const urls = JSON.parse((await rt.db.get('SELECT files_json FROM submissions WHERE assign_id = ?', id)).files_json).map((f) => f.url);
  note(`adresses de fichiers données par Moodle (début) : ${urls.slice(0, 3).map((u) => u.replace(/token=[^&]+/, 'token=…')).join(' ; ')}`);

  // Remplacement d'un fichier du même nom.
  await req('POST', `/api/assignments/${id}/deposit/files`, { files: [await pick(id, 'ajout.pdf', 'version 2')] });
  chk = await req('POST', `/api/assignments/${id}/deposit/check`);
  sent = await req('POST', `/api/assignments/${id}/deposit/send`, { seen: chk.server.map((f) => f.name) });
  const size = sent.actual?.find((f) => f.name === 'ajout.pdf')?.size;
  check(`fichier du même nom remplacé (taille ${size}, attendue ${'version 2'.length})`, sent.ok === true && size === 'version 2'.length, JSON.stringify(sent).slice(0, 400));

  // Types par groupe.
  const img = byName('Images seulement');
  await req('DELETE', `/api/assignments/${img}/deposit`);
  await req('POST', `/api/assignments/${img}/deposit/files`, { files: [await pick(img, 'Capture.png'), await pick(img, 'photo.JPG')] });
  chk = await req('POST', `/api/assignments/${img}/deposit/check`);
  sent = await req('POST', `/api/assignments/${img}/deposit/send`, { seen: chk.server.map((f) => f.name) });
  check('« image » : .png et .JPG acceptés par l\'appli et par Moodle', chk.problems.length === 0 && sent.ok === true, JSON.stringify({ p: chk.problems, sent }).slice(0, 400));
  await req('POST', `/api/assignments/${img}/deposit/files`, { files: [await pick(img, 'photo.heic')] });
  chk = await req('POST', `/api/assignments/${img}/deposit/check`);
  check('« image » : .heic refusé par l\'appli avant l\'envoi (absent du groupe image de Moodle)', chk.problems.some((p) => /heic/.test(p)), JSON.stringify(chk.problems));
  await req('DELETE', `/api/assignments/${img}/deposit`);

  // Règles : un fichier maximum, taille, date limite passée.
  const one = byName('Un fichier maximum');
  await req('POST', `/api/assignments/${one}/deposit/files`, { files: [await pick(one, 'a.pdf'), await pick(one, 'b.pdf')] });
  chk = await req('POST', `/api/assignments/${one}/deposit/check`);
  check('un fichier maximum : deux fichiers refusés avant l\'envoi', chk.problems.some((p) => /maximum/.test(p)), JSON.stringify(chk.problems));
  await req('DELETE', `/api/assignments/${one}/deposit`);
  const small = byName('Taille maximale 10 Ko');
  await req('POST', `/api/assignments/${small}/deposit/files`, { files: [await pick(small, 'gros.pdf', 'x'.repeat(20000))] });
  chk = await req('POST', `/api/assignments/${small}/deposit/check`);
  check('taille maximale : fichier de 20 Ko refusé avant l\'envoi', chk.problems.some((p) => /taille/.test(p)), JSON.stringify(chk.problems));
  await req('DELETE', `/api/assignments/${small}/deposit`);
  const late = byName('Date limite passée');
  await req('POST', `/api/assignments/${late}/deposit/files`, { files: [await pick(late, 'tard.pdf')] });
  chk = await req('POST', `/api/assignments/${late}/deposit/check`);
  check('date limite passée : dépôt verrouillé', chk.locked === true, JSON.stringify(chk).slice(0, 300));
  await req('DELETE', `/api/assignments/${late}/deposit`);

  // Brouillon puis soumission, avec et sans déclaration.
  for (const [name, statement] of [['Brouillon puis soumission', false], ['Déclaration obligatoire', true]]) {
    const d = byName(name);
    await req('DELETE', `/api/assignments/${d}/deposit`);
    await req('POST', `/api/assignments/${d}/deposit/files`, { files: [await pick(d, 'brouillon.pdf')] });
    chk = await req('POST', `/api/assignments/${d}/deposit/check`);
    sent = await req('POST', `/api/assignments/${d}/deposit/send`, { seen: chk.server.map((f) => f.name) });
    check(`${name} : brouillon enregistré (statut ${sent.status})`, sent.ok === true && sent.status === 'draft', JSON.stringify(sent).slice(0, 300));
    if (statement) {
      const no = await req('POST', `/api/assignments/${d}/finalize`, { acceptStatement: false });
      check(`${name} : soumission refusée sans la déclaration`, no.status === 400, JSON.stringify(no));
    }
    const fin = await req('POST', `/api/assignments/${d}/finalize`, { acceptStatement: true });
    check(`${name} : soumis pour évaluation (statut ${fin.status})`, fin.ok === true && fin.status === 'submitted', JSON.stringify(fin));
  }

  // Devoirs d'équipe : la remise est celle du groupe. Le premier, échu, a été rendu par un camarade.
  const teamDone = byName('Compte rendu en équipe');
  const td = await req('GET', `/api/assignments/${teamDone}`);
  check(`équipe, rendu par un camarade : affiché rendu (état ${td.state}, remise ${td.submission?.status})`, td.state === 'rendu', JSON.stringify(td.submission).slice(0, 300));
  check('équipe, rendu par un camarade : texte du groupe affiché', /camarade/.test(td.submission?.text ?? ''), JSON.stringify(td.submission).slice(0, 300));
  const cal = (await req('GET', '/api/calendar')).find((e) => e.assignmentId === teamDone);
  check('équipe, rendu par un camarade : pas « en retard » dans l\'agenda', !!cal && cal.overdue === false, JSON.stringify(cal));
  const team = byName('Projet en équipe');
  await req('DELETE', `/api/assignments/${team}/deposit`);
  await req('POST', `/api/assignments/${team}/deposit/files`, { files: [await pick(team, 'equipe.pdf')] });
  chk = await req('POST', `/api/assignments/${team}/deposit/check`);
  sent = await req('POST', `/api/assignments/${team}/deposit/send`, { seen: chk.server.map((f) => f.name) });
  check(`équipe : dépôt par l'appli reçu (reçu : ${sent.actual?.map((f) => f.name).join(' | ')})`, sent.ok === true && sent.actual?.some((f) => f.name === 'equipe.pdf'), JSON.stringify(sent).slice(0, 400));
  const tp = await req('GET', `/api/assignments/${team}`);
  check(`équipe : après le dépôt, rendu et fichier visible (état ${tp.state})`, tp.state === 'rendu' && tp.submission?.files.some((f) => f.name === 'equipe.pdf'), JSON.stringify(tp.submission).slice(0, 300));
  // Texte en ligne déjà rendu par le camarade : un dépôt de fichiers par l'appli doit le garder.
  await req('POST', `/api/assignments/${teamDone}/deposit/files`, { files: [await pick(teamDone, 'annexe.pdf')] });
  chk = await req('POST', `/api/assignments/${teamDone}/deposit/check`);
  sent = await req('POST', `/api/assignments/${teamDone}/deposit/send`, { seen: chk.server.map((f) => f.name) });
  const kept = await req('GET', `/api/assignments/${teamDone}`);
  check('texte en ligne déjà rendu conservé après un dépôt de fichiers', sent.ok === true && /camarade/.test(kept.submission?.text ?? ''), JSON.stringify({ sent, text: kept.submission?.text }).slice(0, 400));

  // Retirer tous les fichiers : Moodle efface la remise, garde un texte en ligne, et un nouveau dépôt reste possible.
  const withdraw = async (a) => {
    await req('PUT', `/api/assignments/${a}/deposit`, { keep: [] });
    const c = await req('POST', `/api/assignments/${a}/deposit/check`);
    return { c, sent: await req('POST', `/api/assignments/${a}/deposit/send`, { seen: c.server.map((f) => f.name), withdraw: c.withdraw, keepsText: c.keepsText }), after: await req('GET', `/api/assignments/${a}`) };
  };
  const put = async (a, name) => {
    await req('POST', `/api/assignments/${a}/deposit/files`, { files: [await pick(a, name)] });
    const c = await req('POST', `/api/assignments/${a}/deposit/check`);
    return req('POST', `/api/assignments/${a}/deposit/send`, { seen: c.server.map((f) => f.name) });
  };
  let w = await withdraw(id);
  check(`retrait de ${w.c.server.length} fichiers : plus rien sur Moodle (statut ${w.sent.status}, état ${w.after.state})`, w.c.withdraw && w.sent.ok === true && w.sent.status === 'new' && w.after.state === 'non_rendu' && !w.after.submission.files.length, JSON.stringify(w).slice(0, 600));
  sent = await put(id, 'apres-retrait.pdf');
  check(`nouveau dépôt après un retrait (statut ${sent.status})`, sent.ok === true && sent.status === 'submitted', JSON.stringify(sent).slice(0, 300));
  w = await withdraw(team);
  check('équipe : retrait refusé par l\'appli, fichiers du groupe intacts', /équipe/.test(w.sent.error ?? '') && w.after.submission.files.length > 0, JSON.stringify(w).slice(0, 400));
  await req('DELETE', `/api/assignments/${team}/deposit`);
  w = await withdraw(byName('Brouillon puis soumission'));
  check('déjà soumis pour évaluation : verrouillé, rien d\'effacé', w.c.locked === true && w.after.submission.files.length > 0, JSON.stringify(w).slice(0, 400));
  await req('DELETE', `/api/assignments/${byName('Brouillon puis soumission')}/deposit`);
  const both = byName('Fichiers et texte');
  check('devoir « Fichiers et texte » présent sur le site de test', !!both, 'absent : les contrôles du texte gardé ne tournent pas');
  if (both) {
    await put(both, 'seul.pdf');
    w = await withdraw(both);
    check(`texte permis mais vide : remise effacée (statut ${w.sent.status})`, w.sent.ok === true && w.sent.status === 'new', JSON.stringify(w).slice(0, 400));
    const { itemid } = await call('core_files_get_unused_draft_itemid');
    await call('mod_assign_save_submission', { assignmentid: both, plugindata: { files_filemanager: itemid, onlinetext_editor: { text: '<p>Ma réponse</p>', format: 1, itemid: 0 } } });
    await put(both, 'avec-texte.pdf');
    w = await withdraw(both);
    check(`fichiers et texte : fichiers retirés, texte gardé (état ${w.after.state})`, w.c.keepsText === true && w.sent.ok === true && !w.after.submission.files.length && /Ma réponse/.test(w.after.submission.text ?? '') && w.after.state === 'rendu', JSON.stringify(w).slice(0, 600));
  }
  check(`aucun appel web service refusé pendant les dépôts (${wsErrors.length})`, wsErrors.length === 0, JSON.stringify(wsErrors));
  await rm(env.root, { recursive: true, force: true });
}

// Sondes brutes, même requête vers le faux eCampus et vers Moodle : les réponses doivent avoir la même forme.
async function probes() {
  console.log('== Sondes : faux eCampus et Moodle de test, mêmes requêtes');
  const mock = mockMoodle();
  const sides = {
    faux: { site: 'http://ecampus.test', fetchImpl: (u, i) => mock.handle(new Request(u, i)), login: null },
    moodle: { site: SITE, fetchImpl: siteFetch, login: webLogin },
  };
  const out = {};
  for (const [side, s] of Object.entries(sides)) {
    const env = await runtime(s.site, s.fetchImpl, s.login);
    if (side === 'faux') await env.net.setToken('0123456789abcdef0123456789abcdef', s.site);
    else { const c = await connect(); if (!c.ok) { check('connexion pour les sondes', false, JSON.stringify(c)); return; } }
    const r = {};
    // Envoi par la plateforme (qui ajoute le jeton), comme le fait l'appli.
    const up = async (name, itemid = 0) => env.net.upload((await env.pick(1, name)).path, name, itemid).then((x) => ({ ok: true, itemid: x.itemid }), (e) => ({ ok: false, code: e.code }));
    const first = await up('doublon.pdf');
    r.uploadNew = first.ok;
    r.sameAreaOk = (await up('autre.pdf', first.itemid)).itemid === first.itemid;
    r.duplicate = await up('doublon.pdf', first.itemid);
    r.emptyName = await up(':::', 0);
    r.basename = (await up('dossier/sous.pdf', 0)).ok;
    // Numéro tiré au hasard : la zone d'un passage précédent contiendrait déjà x.pdf (doublon refusé).
    r.unknownArea = (await up('x.pdf', 1e8 + Math.floor(Math.random() * 9e8))).ok;
    const call = (fn, p) => env.net.ws(s.site, fn, p, { timeoutMs: 20000 }).then((x) => { const d = JSON.parse(x.body); return d?.exception ? { errorcode: d.errorcode } : { ok: true, warnings: Array.isArray(d) ? d.map((w) => w.warningcode) : d?.warnings?.map((w) => w.warningcode) }; });
    r.unknownKey = await call('core_webservice_get_site_info', { inconnu: '1' });
    r.badInt = await call('mod_assign_get_submission_status', { assignid: 'abc' });
    r.missing = await call('mod_assign_get_submission_status', {});
    r.badToken = await (async () => { await env.net.setToken('f'.repeat(32), s.site); return call('core_webservice_get_site_info', {}); })();
    out[side] = r;
  }
  for (const k of Object.keys(out.faux)) {
    const a = JSON.stringify(out.faux[k]), b = JSON.stringify(out.moodle[k]);
    check(`sonde ${k} : faux ${a} / Moodle ${b}`, a === b, 'différent');
  }
}

const which = process.argv.slice(2);
if (!which.length || which.includes('scenarios')) await scenarios();
if (!which.length || which.includes('sondes')) await probes();
console.log(fails ? `${fails} échec(s)` : 'tout est OK');
process.exit(fails ? 1 : 0);
