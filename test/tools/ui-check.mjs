// Parcours de l'interface dans un vrai navigateur : connexion, token, réglages des rappels, message iPhone.
// Usage : node test/tools/ui-check.mjs <dossier de captures> [url] ; variables PLAYWRIGHT_CORE, CHROMIUM pour les chemins locaux.
import { pathToFileURL } from 'node:url';
import assert from 'node:assert/strict';
const pw = process.env.PLAYWRIGHT_CORE || 'playwright-core';
const exe = process.env.CHROMIUM;
const { chromium, devices } = await import(pw.startsWith('/') ? pathToFileURL(pw).href : pw);
const [out = '.', base = 'http://localhost:8787'] = process.argv.slice(2);
const MOCK = process.env.MOCK_URL || 'http://127.0.0.1:8788'; // faux eCampus (scripts/mock-moodle.mjs)
const PASSWORD = process.env.UI_PASSWORD || 'mdp-de-test-local';
const TOKEN = '0123456789abcdef0123456789abcdef';
let failed = 0;
const step = async (n, fn) => { try { await fn(); console.log(`ok   ${n}`); } catch (e) { failed++; console.log(`FAIL ${n}\n     ${e.message.split('\n').slice(0, 3).join(' | ')}`); } };

const browser = await chromium.launch(exe ? { executablePath: exe } : {});
// Service worker bloqué : il traite lui-même les requêtes d'API, que Playwright ne pourrait alors pas intercepter.
const ctx = await browser.newContext({ ...devices['Pixel 7'], viewport: { width: 390, height: 800 }, deviceScaleFactor: 2, serviceWorkers: 'block' });
const page = await ctx.newPage();
page.setDefaultTimeout(8000);

// Ouvre les réglages une fois toute feuille précédente refermée (sinon la fermeture en cours annule l'ouverture).
const openSettings = async () => {
  await page.waitForSelector('dialog[open]', { state: 'detached' }).catch(() => {});
  await page.waitForTimeout(250); // l'événement « close » de la feuille précédente doit être passé
  await page.evaluate(() => document.querySelector('[aria-label*="églages"]')?.click());
  await page.waitForSelector('dialog[open]:not(.closing) .setrow');
};
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));

await step('écran de connexion', async () => {
  await page.goto(base, { waitUntil: 'networkidle' });
  await page.waitForSelector('input[type=password]');
  await page.screenshot({ path: `${out}/1-login.png` });
});
await step('mauvais mot de passe : message d’erreur', async () => {
  await page.fill('input[type=password]', 'faux');
  await page.click('button:has-text("Se connecter")');
  await page.waitForSelector('.banner.err');
  assert.match(await page.textContent('.banner.err'), /incorrect/i);
});
await step('bon mot de passe : on entre, la feuille de connexion à eCampus s’ouvre', async () => {
  await page.fill('input[type=password]', PASSWORD);
  await page.click('button:has-text("Se connecter")');
  await page.waitForSelector('dialog[open]:not(.closing) input[placeholder="Identifiant"]');
  assert.equal(await page.isChecked('dialog[open]:not(.closing) label.keepbox input'), false, 'renouvellement automatique : désactivé par défaut');
  assert.match(await page.textContent('dialog[open]:not(.closing) label.keepbox'), /Renouveler mon token automatiquement.*chiffrés/s);
  await page.screenshot({ path: `${out}/2-connexion.png` });
});
await step('connexion automatique : mauvais mot de passe refusé, bon identifiant accepté, la synchro remplit l’écran', async () => {
  await page.fill('dialog[open]:not(.closing) input[placeholder="Identifiant"]', 'etudiant');
  await page.fill('dialog[open]:not(.closing) input[placeholder="Mot de passe"]', 'mauvais');
  await page.click('dialog[open]:not(.closing) button:has-text("Me connecter")');
  await page.waitForSelector('dialog[open]:not(.closing) .banner.err[role=alert]');
  assert.match(await page.textContent('dialog[open]:not(.closing) .banner.err[role=alert]'), /refusé/);
  assert.equal(await page.inputValue('dialog[open]:not(.closing) input[placeholder="Mot de passe"]'), 'mauvais', 'après un échec le mot de passe reste saisi (pour corriger une faute de frappe)');
  await page.fill('dialog[open]:not(.closing) input[placeholder="Mot de passe"]', 'mot-de-passe-fictif');
  await page.click('dialog[open]:not(.closing) button:has-text("Me connecter")');
  await page.waitForSelector('dialog[open]', { state: 'detached', timeout: 15000 }).catch(() => {});
  await page.waitForFunction(() => document.body.innerText.includes('Devoir'), null, { timeout: 60000 });
  await page.waitForTimeout(800);
  await page.screenshot({ path: `${out}/3-todo.png` });
});
await step('saisie manuelle du token : explications dépliables, faux token refusé', async () => {
  await page.evaluate(() => { location.hash = '#/'; });
  await openSettings();
  await page.click('dialog[open]:not(.closing) button:has-text("Remplacer")');
  await page.waitForSelector('dialog[open]:not(.closing) details.manual');
  await page.click('dialog[open]:not(.closing) details.manual summary');
  assert.match(await page.textContent('dialog[open]:not(.closing) details.manual'), /Location/);
  await page.fill('dialog[open]:not(.closing) details.manual input', 'f'.repeat(32));
  await page.click('dialog[open]:not(.closing) details.manual button:has-text("Enregistrer")');
  await page.waitForSelector('dialog[open]:not(.closing) details.manual .banner.err[role=alert]'); // l'erreur s'affiche dans la zone manuelle, pas sous les identifiants
  await page.screenshot({ path: `${out}/2-token.png` });
  await page.keyboard.press('Escape');
  await page.waitForSelector('dialog[open]', { state: 'detached' });
});
await step('renouvellement du token : activation depuis les réglages (vérifiée par une vraie connexion), puis désactivation', async () => {
  await openSettings();
  assert.match(await page.textContent('dialog[open]:not(.closing) .setrow:has-text("Renouvellement")'), /Désactivé/);
  await page.click('dialog[open]:not(.closing) .setrow:has-text("Renouvellement") button');
  await page.waitForSelector('dialog[open]:not(.closing) input[placeholder="Identifiant"]');
  assert.match(await page.textContent('dialog[open]:not(.closing)'), /ouvrent tout ton compte universitaire/);
  await page.screenshot({ path: `${out}/8-renouvellement.png` });
  await page.fill('dialog[open]:not(.closing) input[placeholder="Identifiant"]', 'etudiant');
  await page.fill('dialog[open]:not(.closing) input[placeholder="Mot de passe"]', 'mauvais');
  await page.click('dialog[open]:not(.closing) button:has-text("Activer le renouvellement")');
  await page.waitForSelector('dialog[open]:not(.closing) .banner.err[role=alert]');
  await page.fill('dialog[open]:not(.closing) input[placeholder="Mot de passe"]', 'mot-de-passe-fictif');
  await page.click('dialog[open]:not(.closing) button:has-text("Activer le renouvellement")');
  await page.waitForSelector('dialog[open]', { state: 'detached' });
  await openSettings();
  await page.waitForFunction(() => /Actif/.test(document.querySelector('dialog[open]:not(.closing)')?.textContent ?? ''), null, { timeout: 15000 });
  assert.match(await page.textContent('dialog[open]:not(.closing) .setrow:has-text("Renouvellement")'), /Actif/);
  await page.click('dialog[open]:not(.closing) .setrow:has-text("Renouvellement") button');
  await page.click('dialog[open]:not(.closing) button:has-text("Désactiver et effacer mes identifiants")');
  await page.waitForSelector('dialog[open]', { state: 'detached' });
  await openSettings();
  await page.waitForFunction(() => /Désactivé/.test(document.querySelector('dialog[open]:not(.closing)')?.textContent ?? ''));
  await page.keyboard.press('Escape');
  await page.waitForSelector('dialog[open]', { state: 'detached' });
});
await step('renouvellement : identifiants gardés mais illisibles, le formulaire de ressaisie apparaît', async () => {
  // Simulation : l'appli croit avoir des identifiants gardés, et le serveur répond qu'ils sont illisibles.
  await page.route('**/api/overview', async (route) => { const r = await route.fetch(); const j = await r.json(); j.setup.renew = { on: false, last: null, error: null, stored: true }; await route.fulfill({ response: r, json: j }); });
  await page.route('**/api/settings/renew', (route) => (route.request().method() === 'PUT'
    ? route.fulfill({ status: 400, json: { error: 'Identifiant et mot de passe requis (ceux qui étaient gardés sont illisibles : ressaisis-les).' } })
    : route.continue()));
  try {
    // On attend la réponse (modifiée) de l'aperçu : sinon la feuille s'ouvre sur la copie locale d'avant.
    await Promise.all([page.waitForResponse((r) => r.url().includes('/api/overview') && r.ok()), page.reload({ waitUntil: 'load' })]);
    await page.waitForSelector('[aria-label*="églages"]');
    await openSettings();
    await page.click('dialog[open]:not(.closing) .setrow:has-text("Renouvellement") button');
    await page.waitForSelector('dialog[open]:not(.closing) button:has-text("Activer le renouvellement automatique")');
    assert.match(await page.textContent('dialog[open]:not(.closing)'), /déjà gardés pour les notes/);
    assert.equal(await page.locator('dialog[open]:not(.closing) input[placeholder="Identifiant"]').count(), 0, 'pas de formulaire tant que rien n’a échoué');
    await page.click('dialog[open]:not(.closing) button:has-text("Activer le renouvellement automatique")');
    await page.waitForSelector('dialog[open]:not(.closing) .banner.err[role=alert]');
    await page.waitForSelector('dialog[open]:not(.closing) input[placeholder="Identifiant"]');
    assert.match(await page.textContent('dialog[open]:not(.closing)'), /illisibles/);
  } finally {
    await page.unroute('**/api/overview'); await page.unroute('**/api/settings/renew');
    await page.reload({ waitUntil: 'load' });
    await page.waitForSelector('[aria-label*="églages"]');
  }
});
await step('emploi du temps : lien refusé s’il n’est pas un calendrier, webcals:// accepté, lien enregistré', async () => {
  await openSettings();
  await page.click('dialog[open]:not(.closing) .setrow:has-text("Emploi du temps") button');
  await page.waitForSelector('dialog[open]:not(.closing) input[inputmode=url]');
  assert.match(await page.textContent('dialog[open]:not(.closing)'), /IUT de Vélizy/);
  assert.match(await page.textContent('dialog[open]:not(.closing)'), /webcals:\/\//);
  for (const bad of ['http://exemple.test/x.ics', 'webcals://celcat.invalide.test/cal/ical/G1/schedule.ics']) {
    await page.fill('dialog[open]:not(.closing) input[inputmode=url]', bad);
    await page.click('dialog[open]:not(.closing) button:has-text("Enregistrer")');
    await page.waitForSelector('dialog[open]:not(.closing) .banner.err[role=alert]');
  }
  await page.fill('dialog[open]:not(.closing) input[inputmode=url]', `${MOCK}/cal/ical/G1-FICTIF/schedule.ics`);
  await page.click('dialog[open]:not(.closing) button:has-text("Enregistrer")');
  await page.waitForSelector('dialog[open]', { state: 'detached' });
  await openSettings();
  await page.waitForFunction(() => /Lien enregistré · 3 séances/.test(document.querySelector('dialog[open]:not(.closing)')?.textContent ?? ''), null, { timeout: 30000 }).catch(async () => {
    await page.keyboard.press('Escape'); await page.waitForSelector('dialog[open]', { state: 'detached' }); await openSettings();
    await page.waitForFunction(() => /Lien enregistré · 3 séances/.test(document.querySelector('dialog[open]:not(.closing)')?.textContent ?? ''), null, { timeout: 30000 });
  });
  await page.keyboard.press('Escape');
  await page.waitForSelector('dialog[open]', { state: 'detached' });
  await page.evaluate(() => { location.hash = '#/'; });
  await page.waitForFunction(() => /Soutenance/.test(document.body.innerText), null, { timeout: 30000 });
  await page.screenshot({ path: `${out}/7-soutenance.png` });
});
await step('notes : activées avec identifiant et mot de passe, puis oubliées', async () => {
  await openSettings();
  await page.click('dialog[open]:not(.closing) .setrow:has-text("Notes") button');
  await page.waitForSelector('dialog[open]:not(.closing) input[placeholder="Identifiant"]');
  assert.match(await page.textContent('dialog[open]:not(.closing)'), /ouvre tout ton compte universitaire/);
  await page.waitForTimeout(600);
  await page.screenshot({ path: `${out}/6-notes.png` });
  await page.fill('dialog[open]:not(.closing) input[placeholder="Identifiant"]', 'etudiant');
  await page.fill('dialog[open]:not(.closing) input[placeholder="Mot de passe"]', 'mauvais');
  await page.click('dialog[open]:not(.closing) button:has-text("Activer les notes")');
  await page.waitForSelector('dialog[open]:not(.closing) .banner.err[role=alert]');
  await page.fill('dialog[open]:not(.closing) input[placeholder="Mot de passe"]', 'mot-de-passe-fictif');
  await page.click('dialog[open]:not(.closing) button:has-text("Activer les notes")');
  await page.waitForSelector('dialog[open]', { state: 'detached' });
  await openSettings();
  await page.waitForFunction(() => /Bulletin activé/.test(document.querySelector('dialog[open]:not(.closing)')?.textContent ?? ''));
  await page.click('dialog[open]:not(.closing) .setrow:has-text("Notes") button');
  await page.click('dialog[open]:not(.closing) button:has-text("Désactiver les notes et oublier mes identifiants")');
  await page.waitForSelector('dialog[open]', { state: 'detached' });
});
await step('réglages : rappels des devoirs et des DS, choix conservés après rechargement', async () => {
  await page.evaluate(() => { location.hash = '#/'; });
  await page.click('button[aria-label="Réglages"], .settings-btn, button:has-text("Réglages")', { timeout: 5000 }).catch(async () => {
    await page.evaluate(() => document.querySelector('[aria-label*="églages"]')?.click());
  });
  await page.waitForSelector('dialog[open]:not(.closing) .chips');
  const before = await page.$$eval('dialog[open]:not(.closing) .chips[aria-label="Rappels des DS et soutenances"] button[aria-pressed=true]', (b) => b.map((x) => x.textContent.trim()));
  assert.deepEqual(before, ['2 j'], 'DS : 2 j par défaut');
  await page.click('dialog[open]:not(.closing) .chips[aria-label="Rappels des DS et soutenances"] button:has-text("1 h")');
  await page.click('dialog[open]:not(.closing) .chips[aria-label="Rappels des devoirs"] button:has-text("6 h")');
  await page.click('dialog[open]:not(.closing) [role=switch][aria-label="Annonces des professeurs"]');
  await page.waitForTimeout(600);
  await page.screenshot({ path: `${out}/4-reglages.png` });
  await page.reload({ waitUntil: 'load' });
  await page.waitForSelector('[aria-label*="églages"]');
  await page.evaluate(() => document.querySelector('[aria-label*="églages"]')?.click());
  await page.waitForSelector('dialog[open]:not(.closing) .chips');
  const exam = await page.$$eval('dialog[open]:not(.closing) .chips[aria-label="Rappels des DS et soutenances"] button[aria-pressed=true]', (b) => b.map((x) => x.textContent.trim()));
  const assign = await page.$$eval('dialog[open]:not(.closing) .chips[aria-label="Rappels des devoirs"] button[aria-pressed=true]', (b) => b.map((x) => x.textContent.trim()));
  const ann = await page.getAttribute('dialog[open]:not(.closing) [role=switch][aria-label="Annonces des professeurs"]', 'aria-checked');
  assert.deepEqual(exam.sort(), ['1 h', '2 j'].sort());
  assert.ok(assign.includes('6 h'));
  assert.equal(ann, 'false');
});
await step('déconnexion : retour à l’écran de connexion, copies locales effacées', async () => {
  await page.click('dialog[open]:not(.closing) button:has-text("Se déconnecter")');
  await page.waitForSelector('input[type=password]');
  assert.equal(await page.evaluate(() => localStorage.getItem('overview-v1')), null);
});
assert.deepEqual(errors, [], `erreurs de page : ${errors.join(' | ')}`);

// iPhone (WebKit) hors écran d'accueil : le message doit expliquer comment installer l'appli.
await step('iPhone : réglages expliquent l’ajout à l’écran d’accueil', async () => {
  // Chromium avec l'identité d'un iPhone (le WebKit local n'a pas la version attendue) : la détection se fait sur l'user-agent.
  const wb = await chromium.launch(exe ? { executablePath: exe } : {});
  const { defaultBrowserType, ...phone } = devices['iPhone 14'];
  const c = await wb.newContext(phone);
  const p = await c.newPage();
  await p.goto(base, { waitUntil: 'load' });
  await p.waitForSelector('input[type=password]');
  await p.fill('input[type=password]', PASSWORD);
  await p.click('button:has-text("Se connecter")');
  await p.waitForSelector('[aria-label*="églages"]');
  await p.evaluate(() => document.querySelector('dialog[open]:not(.closing)')?.close());
  await p.evaluate(() => document.querySelector('[aria-label*="églages"]')?.click());
  await p.waitForSelector('dialog[open]:not(.closing) .setrow');
  const txt = await p.textContent('dialog[open]:not(.closing)');
  assert.match(txt, /Partager/);
  assert.match(txt, /écran d’accueil/);
  await p.screenshot({ path: `${out}/5-iphone.png` });
  await wb.close();
});
await browser.close();
process.exit(failed ? 1 : 0);
