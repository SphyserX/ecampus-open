// Parcours de l'interface dans un vrai navigateur : connexion, token, réglages des rappels, message iPhone.
// Usage : node test/tools/ui-check.mjs <dossier de captures> [url] ; variables PLAYWRIGHT_CORE, CHROMIUM pour les chemins locaux.
import { pathToFileURL } from 'node:url';
import assert from 'node:assert/strict';
const pw = process.env.PLAYWRIGHT_CORE || 'playwright-core';
const exe = process.env.CHROMIUM;
const { chromium, devices } = await import(pw.startsWith('/') ? pathToFileURL(pw).href : pw);
const [out = '.', base = 'http://localhost:8787'] = process.argv.slice(2);
const PASSWORD = process.env.UI_PASSWORD || 'mdp-de-test-local';
const TOKEN = '0123456789abcdef0123456789abcdef';
let failed = 0;
const step = async (n, fn) => { try { await fn(); console.log(`ok   ${n}`); } catch (e) { failed++; console.log(`FAIL ${n}\n     ${e.message.split('\n')[0]}`); } };

const browser = await chromium.launch(exe ? { executablePath: exe } : {});
const ctx = await browser.newContext({ ...devices['Pixel 7'], viewport: { width: 390, height: 800 }, deviceScaleFactor: 2 });
const page = await ctx.newPage();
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
await step('bon mot de passe : on entre, la feuille du token s’ouvre', async () => {
  await page.fill('input[type=password]', PASSWORD);
  await page.click('button:has-text("Se connecter")');
  await page.waitForSelector('dialog[open] .tokenfield');
  await page.screenshot({ path: `${out}/2-token.png` });
});
await step('token faux refusé, bon token accepté, la synchro remplit l’écran', async () => {
  await page.fill('.tokenfield', 'f'.repeat(32));
  await page.click('button:has-text("Enregistrer")');
  await page.waitForSelector('dialog[open] .banner.err');
  await page.fill('.tokenfield', `moodlemobile://token=${Buffer.from(`sig:::${TOKEN}`).toString('base64')}`);
  await page.click('button:has-text("Enregistrer")');
  await page.waitForSelector('dialog[open]', { state: 'detached', timeout: 15000 }).catch(() => {});
  await page.waitForFunction(() => document.querySelectorAll('.pg [href^="#/a/"], .pg a').length > 0 || document.body.innerText.includes('Devoir'), null, { timeout: 60000 });
  await page.waitForTimeout(800);
  await page.screenshot({ path: `${out}/3-todo.png` });
});
await step('réglages : rappels des devoirs et des DS, choix conservés après rechargement', async () => {
  await page.evaluate(() => { location.hash = '#/'; });
  await page.click('button[aria-label="Réglages"], .settings-btn, button:has-text("Réglages")', { timeout: 5000 }).catch(async () => {
    await page.evaluate(() => document.querySelector('[aria-label*="églages"]')?.click());
  });
  await page.waitForSelector('dialog[open] .chips');
  const before = await page.$$eval('dialog[open] .chips[aria-label="Rappels des DS et soutenances"] button[aria-pressed=true]', (b) => b.map((x) => x.textContent.trim()));
  assert.deepEqual(before, ['2 j'], 'DS : 2 j par défaut');
  await page.click('dialog[open] .chips[aria-label="Rappels des DS et soutenances"] button:has-text("1 h")');
  await page.click('dialog[open] .chips[aria-label="Rappels des devoirs"] button:has-text("6 h")');
  await page.click('dialog[open] [role=switch][aria-label="Annonces des professeurs"]');
  await page.waitForTimeout(600);
  await page.screenshot({ path: `${out}/4-reglages.png` });
  await page.reload({ waitUntil: 'load' });
  await page.waitForSelector('[aria-label*="églages"]');
  await page.evaluate(() => document.querySelector('[aria-label*="églages"]')?.click());
  await page.waitForSelector('dialog[open] .chips');
  const exam = await page.$$eval('dialog[open] .chips[aria-label="Rappels des DS et soutenances"] button[aria-pressed=true]', (b) => b.map((x) => x.textContent.trim()));
  const assign = await page.$$eval('dialog[open] .chips[aria-label="Rappels des devoirs"] button[aria-pressed=true]', (b) => b.map((x) => x.textContent.trim()));
  const ann = await page.getAttribute('dialog[open] [role=switch][aria-label="Annonces des professeurs"]', 'aria-checked');
  assert.deepEqual(exam.sort(), ['1 h', '2 j'].sort());
  assert.ok(assign.includes('6 h'));
  assert.equal(ann, 'false');
});
await step('déconnexion : retour à l’écran de connexion, copies locales effacées', async () => {
  await page.click('dialog[open] button:has-text("Se déconnecter")');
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
  await p.evaluate(() => document.querySelector('dialog[open]')?.close());
  await p.evaluate(() => document.querySelector('[aria-label*="églages"]')?.click());
  await p.waitForSelector('dialog[open] .setrow');
  const txt = await p.textContent('dialog[open]');
  assert.match(txt, /Partager/);
  assert.match(txt, /écran d’accueil/);
  await p.screenshot({ path: `${out}/5-iphone.png` });
  await wb.close();
});
await browser.close();
process.exit(failed ? 1 : 0);
