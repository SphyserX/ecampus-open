// Captures de l'aperçu (tools/preview.mjs) aux tailles téléphone et tablette, thème sombre et clair.
// node tools/shots.mjs <dossier> [url]   Navigateur : CHROMIUM_PATH, sinon le Chromium du cache Playwright.
import { chromium } from 'playwright-core';
import { readdirSync, mkdirSync } from 'node:fs';
import { homedir } from 'node:os';

const out = process.argv[2] || 'shots';
const base = process.argv[3] || 'http://127.0.0.1:8790';
mkdirSync(out, { recursive: true });
const cache = `${homedir()}/.cache/ms-playwright`;
const dir = readdirSync(cache).filter((d) => /^chromium-\d+$/.test(d)).sort().pop();
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || `${cache}/${dir}/chrome-linux64/chrome` });
const SIZES = [['telephone', 412, 915, 2.625], ['tablette-portrait', 800, 1280, 2], ['tablette-paysage', 1280, 800, 2]];
const VIEWS = [['liste', '#/'], ['devoir', '#/a/1010'], ['cours', '#/courses'], ['cours-detail', '#/courses/101'], ['agenda', '#/calendar'], ['annonces', '#/news'], ['reglages', '#/', true]];
for (const theme of ['dark', 'light']) {
  for (const [name, w, h, dpr] of SIZES) {
    const ctx = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 1, isMobile: name === 'telephone', hasTouch: true, colorScheme: theme });
    await ctx.addInitScript((t) => { localStorage.setItem('theme', t); localStorage.setItem('avertissement-lu', '1'); }, theme);
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    for (const [view, hash, settings] of VIEWS) {
      await page.goto(`${base}/${hash}`); await page.waitForTimeout(900);
      if (settings) { await await page.locator('button[aria-label="Réglages"]:visible, .nav:has-text("Réglages"):visible').first().click(); await page.waitForSelector('dialog.sheet[open]'); await page.waitForTimeout(500); }
      await page.screenshot({ path: `${out}/${theme}-${name}-${view}.png` });
    }
    if (errors.length) console.log(`${theme} ${name} : erreurs JS : ${errors.join(' | ')}`);
    await ctx.close();
  }
}
await browser.close();
console.log(`captures dans ${out}`);
