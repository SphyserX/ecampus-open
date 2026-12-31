// Thèmes de couleurs : contrastes AA des dix versions (cinq thèmes, clair et sombre) lus dans ui/style.css, script de
// thème des deux pages, et module ui/theme.svelte.js.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { runInNewContext } from 'node:vm';
import { compileModule } from 'svelte/compiler';
import { PALETTES, paletteId, modeId } from '../ui/palettes.js';

const IDS = ['beton', 'lagon', 'lavande', 'rose', 'encre'];
const MODES = ['light', 'dark'];
const css = readFileSync(new URL('../ui/style.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');

// Les seuls sélecteurs qui portent des variables de couleur, et leur poids.
const SELECTOR = /^(?::root|\[data-theme=dark\]( ?)(?:\[data-palette=(\w+)\])?|\[data-palette=(\w+)\])$/;
const rules = [];
for (const [, selectors, body] of css.matchAll(/(?<=^|[{}])\s*([^{}@]+?)\s*\{([^{}]*)\}/g)) {
  const vars = Object.fromEntries([...body.matchAll(/(--[\w-]+)\s*:\s*([^;]+?)\s*(?:;|$)/g)].map((m) => [m[1], m[2]]));
  if (!Object.keys(vars).length) continue;
  for (const sel of selectors.split(',').map((s) => s.trim())) if (SELECTOR.test(sel)) rules.push({ sel, vars });
}

// Variables d'un élément qui porte data-palette, sous la page en `mode` : la page elle-même, ou un aperçu (descendant).
function resolve(palette, mode, { swatch = false } = {}) {
  const matches = (sel) => {
    if (sel === ':root') return !swatch;
    const m = sel.match(SELECTOR);
    const dark = sel.startsWith('[data-theme=dark]');
    const name = m[2] ?? m[3];
    if (dark && mode !== 'dark') return false;
    if (name && name !== palette) return false;
    if (!dark) return true;
    const descendant = m[1] === ' ';
    return swatch ? descendant : !descendant;
  };
  const weight = (sel) => (sel.match(/\[|:root/g) ?? []).length;
  const found = rules.map((r, i) => ({ ...r, i })).filter((r) => matches(r.sel)).sort((a, b) => weight(a.sel) - weight(b.sel) || a.i - b.i);
  const vars = Object.assign({}, ...found.map((r) => r.vars));
  const get = (name, seen = 0) => {
    const v = vars[name];
    const ref = v?.match(/^var\((--[\w-]+)\)$/);
    return ref && seen < 5 ? get(ref[1], seen + 1) : v;
  };
  return Object.fromEntries(Object.keys(vars).map((k) => [k.slice(2), get(k)]));
}

const lum = (hex) => {
  const h = hex.length === 4 ? [...hex.slice(1)].map((c) => c + c).join('') : hex.slice(1);
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16) / 255).map((x) => (x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a, b) => { const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x); return (hi + 0.05) / (lo + 0.05); };

// Texte (4,5:1) : les paires des propositions, puis celles trouvées à l'écran (rail, rangée courante ou appuyée,
// boutons texte sur fond relevé, bandeaux, fiche du grand écran).
const TEXT = [
  ['tx', 'bg'], ['tx', 'surf'], ['mu', 'bg'], ['mu', 'surf'], ['mu', 'raise'], ['mu2', 'raise'], ['mu2', 'bg'], ['mu2', 'surf'],
  ['ac', 'bg'], ['ac', 'surf'], ['ac', 'acbg'], ['mu', 'acbg'], ['onpri', 'pri'],
  ['late', 'bg'], ['late', 'surf'], ['late', 'latebg'], ['soon', 'surf'], ['soon', 'soonbg'], ['ok', 'surf'], ['ok', 'okbg'],
  ['tx', 'rail'], ['mu', 'rail'], ['mu2', 'rail'], ['tx', 'raise'], ['tx', 'press'], ['mu', 'press'], ['tx', 'acbg'], ['tx', 'thumb-bg'],
  ['ac', 'raise'], ['ac', 'press'], ['late', 'raise'], ['soon', 'bg'], ['soon', 'raise'], ['soon', 'acbg'], ['ok', 'raise'],
  ['tx', 'okbg'], ['tx', 'latebg'], ['onlate', 'late'],
];
// Éléments graphiques (3:1) : barres de la répartition, barre de la note de l'utilisateur, interrupteur actif.
const GRAPHIC = [['bar-g', 'raise'], ['bar-g', 'surf'], ['ac', 'raise'], ['pri', 'surf'], ['pri', 'bg']];

for (const palette of IDS) {
  for (const mode of MODES) {
    test(`contrastes AA : ${palette}, ${mode}`, () => {
      const c = resolve(palette, mode);
      c['thumb-bg'] = mode === 'dark' ? c.thumb : c.surf; // pastille des contrôles segmentés
      const low = [];
      for (const [list, min] of [[TEXT, 4.5], [GRAPHIC, 3]]) {
        for (const [fg, bg] of list) {
          assert.ok(c[fg] && c[bg], `${fg} et ${bg} définies`);
          if (contrast(c[fg], c[bg]) < min) low.push(`${fg}/${bg} ${contrast(c[fg], c[bg]).toFixed(2)} < ${min}`);
        }
      }
      assert.deepEqual(low, []);
    });
  }
}

// Le rouge de retard sur la teinte de la ligne courante reste sous 4,5 (4,4) : l'échéance y est posée sur la carte.
test('ligne courante : l\'échéance en retard ou proche est posée sur la carte, pas sur la teinte', () => {
  assert.match(css, /\.item\[aria-current=true\] \.when\.late, \.item\[aria-current=true\] \.when\.soon \{[^}]*background: var\(--surf\)/);
});

test('Béton : les valeurs d\'avant les thèmes ne changent pas', () => {
  const pick = (mode, keys) => { const c = resolve('beton', mode); return keys.split(' ').map((k) => c[k]).join(' '); };
  const KEYS = 'bg rail surf raise press line line2 tx mu mu2 ac acbg pri onpri';
  assert.equal(pick('light', KEYS), '#eceae6 #e5e2dd #ffffff #f3f1ee #e9e6e1 #e4e1dc #d4d0c9 #1c1d1f #66625c #625e58 #2450b8 #e1e7f5 #2450b8 #ffffff');
  assert.equal(pick('dark', KEYS), '#121211 #0d0d0c #1d1c1a #252422 #2d2c29 #2b2a27 #3b3a36 #efede9 #a6a29b #94908a #8aa6f5 #1f2840 #3563d6 #ffffff');
  const light = resolve('beton', 'light');
  assert.deepEqual([light['bar-bg'], light.shadow, light.scrim, light['bar-g'], light.tint],
    ['rgba(236, 234, 230, .82)', '0 1px 2px rgba(28, 29, 31, .05), 0 12px 32px -14px rgba(28, 29, 31, .22)', 'rgba(20, 18, 15, .38)', '#8b867e', 'rgba(28, 29, 31, .06)']);
  const dark = resolve('beton', 'dark');
  assert.deepEqual([dark['bar-bg'], dark.shadow, dark.scrim, dark['bar-g'], dark.thumb, dark.tint],
    ['rgba(18, 18, 17, .82)', '0 1px 2px rgba(0, 0, 0, .3), 0 14px 36px -16px rgba(0, 0, 0, .7)', 'rgba(0, 0, 0, .55)', '#75716a', '#45433f', 'rgba(255, 255, 255, .07)']);
});

test('les couleurs d\'état et de fichiers sont les mêmes dans tous les thèmes', () => {
  for (const mode of MODES) {
    const base = resolve('beton', mode);
    const state = Object.keys(base).filter((k) => /^(late|latebg|soon|soonbg|ok|okbg|onlate|onsolid|ft-\w+)$/.test(k));
    assert.ok(state.length >= 16, 'variables d\'état trouvées');
    for (const palette of IDS) for (const k of state) assert.equal(resolve(palette, mode)[k], base[k], `${palette} ${mode} ${k}`);
  }
});

test('chaque thème redéfinit tout ce qui dépend du fond ou de l\'encre, et son aperçu montre ses couleurs', () => {
  const KEYS = 'bg rail surf raise press line line2 tx mu mu2 ac acbg pri onpri bar-bg bar-g shadow scrim tint thumb'.split(' ');
  for (const mode of MODES) {
    for (const palette of IDS) {
      const page = resolve(palette, mode), swatch = resolve(palette, mode, { swatch: true });
      for (const k of ['bg', 'surf', 'line2', 'tx', 'pri', 'onpri']) assert.equal(swatch[k], page[k], `aperçu ${palette} ${mode} ${k}`);
      const [r, g, b] = [1, 3, 5].map((i) => parseInt(page.bg.slice(i, i + 2), 16));
      assert.equal(page['bar-bg'], `rgba(${r}, ${g}, ${b}, .82)`, `barre ${palette} ${mode}`);
      if (palette === 'beton') continue;
      const own = rules.filter((x) => x.sel.includes(`[data-palette=${palette}]`) && x.sel.includes('[data-theme=dark]') === (mode === 'dark')).flatMap((x) => Object.keys(x.vars));
      // La pastille claire des contrôles segmentés est la carte (--surf) : --thumb ne sert qu'en sombre.
      for (const k of KEYS) if (!(mode === 'light' && k === 'thumb')) assert.ok(own.includes(`--${k}`), `${palette} ${mode} définit --${k}`);
    }
  }
});

test('la liste des thèmes et la couleur de barre du navigateur suivent ui/style.css', () => {
  assert.deepEqual(PALETTES.map((p) => p.id), IDS);
  assert.deepEqual(PALETTES.map((p) => p.name), ['Béton', 'Lagon', 'Lavande', 'Rose', 'Encre']);
  for (const p of PALETTES) assert.deepEqual(p.bg, { light: resolve(p.id, 'light').bg, dark: resolve(p.id, 'dark').bg }, p.id);
});

test('valeurs inconnues : Béton et mode automatique', () => {
  for (const v of [null, undefined, '', 'bleu', 'constructor', 'Lagon']) assert.equal(paletteId(v), 'beton', String(v));
  assert.equal(paletteId('lagon'), 'lagon');
  for (const v of [null, undefined, '', 'gris', 'constructor']) assert.equal(modeId(v), 'auto', String(v));
  assert.deepEqual(['light', 'dark', 'auto'].map(modeId), ['light', 'dark', 'auto']);
});

// Le script en ligne est exécuté tel quel, avec un stockage et un document simulés.
function firstPaint(file, stored, systemDark) {
  const html = readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');
  const script = html.match(/<script>([\s\S]*?)<\/script>/)[1];
  const dataset = {}, meta = {};
  runInNewContext(script, {
    localStorage: { getItem: (k) => stored[k] ?? null },
    matchMedia: () => ({ matches: systemDark }),
    document: { documentElement: { dataset }, querySelector: () => ({ setAttribute: (k, v) => { meta[k] = v; } }) },
  });
  return [dataset.palette, dataset.theme, meta.content];
}

for (const file of ['web/index.html', 'mobile/app/index.html']) {
  test(`${file} : thème et mode posés avant le premier affichage`, () => {
    for (const p of PALETTES) {
      assert.deepEqual(firstPaint(file, { palette: p.id, theme: 'light' }, true), [p.id, 'light', p.bg.light]);
      assert.deepEqual(firstPaint(file, { palette: p.id, theme: 'dark' }, false), [p.id, 'dark', p.bg.dark]);
    }
    assert.deepEqual(firstPaint(file, {}, false), ['beton', 'light', '#eceae6']);
    assert.deepEqual(firstPaint(file, {}, true), ['beton', 'dark', '#121211']);
    // Choix d'avant les thèmes gardé tel quel.
    assert.deepEqual(firstPaint(file, { theme: 'dark' }, false), ['beton', 'dark', '#121211']);
    for (const bad of ['bleu', 'constructor', '']) assert.deepEqual(firstPaint(file, { palette: bad, theme: 'gris' }, false), ['beton', 'light', '#eceae6'], bad);
  });
}

// ---- ui/theme.svelte.js, le vrai module compilé à la volée ----
registerHooks({
  load(url, ctx, next) {
    if (!url.includes('.svelte.js')) return next(url, ctx);
    const r = next(url, { ...ctx, format: 'module' });
    return { ...r, format: 'module', source: compileModule(String(r.source), { filename: url.split('?')[0], generate: 'client' }).js.code };
  },
});

let load = 0;
async function themeModule(stored = {}, systemDark = false) {
  const store = new Map(Object.entries(stored)), dataset = {}, meta = {};
  globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) };
  globalThis.matchMedia = () => ({ matches: systemDark, addEventListener() {} });
  globalThis.document = { documentElement: { dataset }, querySelector: () => ({ setAttribute: (k, v) => { meta[k] = v; } }) };
  const mod = await import(`../ui/theme.svelte.js?${++load}`);
  return { mod, store, dataset, meta };
}

test('module du thème : le choix d\'avant est gardé, le thème choisi est appliqué, enregistré et signalé', async () => {
  const { mod, store, dataset, meta } = await themeModule({ theme: 'dark' });
  assert.deepEqual([mod.theme.pref, mod.theme.palette, dataset.theme, dataset.palette], ['dark', 'beton', 'dark', 'beton']);
  const seen = [];
  mod.onTheme((t, choice) => seen.push([t, choice]));
  assert.deepEqual(seen, [['dark', { mode: 'dark', palette: 'beton', bg: '#121211' }]]);
  mod.setPalette('rose');
  assert.deepEqual([store.get('palette'), store.get('theme'), dataset.palette, meta.content], ['rose', 'dark', 'rose', '#171114']);
  mod.setTheme('light');
  assert.deepEqual([store.get('theme'), dataset.theme, meta.content], ['light', 'light', '#f3e8ec']);
  assert.deepEqual(seen.at(-1), ['light', { mode: 'light', palette: 'rose', bg: '#f3e8ec' }]);
  mod.setPalette('n-importe-quoi');
  assert.deepEqual([store.get('palette'), dataset.palette], ['beton', 'beton']);
});

test('module du thème : le choix gardé en base (Android) passe devant le stockage de la WebView', async () => {
  const { mod, store, dataset } = await themeModule({ theme: 'light' });
  mod.restoreTheme({ mode: 'dark', palette: 'encre' });
  assert.deepEqual([mod.theme.pref, mod.theme.palette, dataset.theme, dataset.palette], ['dark', 'encre', 'dark', 'encre']);
  assert.deepEqual([store.get('theme'), store.get('palette')], ['dark', 'encre']);
  // Rien en base (première ouverture après la mise à jour) : le choix en cours reste.
  mod.restoreTheme({ mode: null, palette: null });
  assert.deepEqual([mod.theme.pref, mod.theme.palette], ['dark', 'encre']);
});

test('module du thème : le choix est signalé sans attendre le fondu', async () => {
  const { mod, dataset } = await themeModule({ theme: 'dark' });
  const seen = [];
  mod.onTheme((t, choice) => seen.push(choice.mode));
  let fade = null;
  globalThis.document.startViewTransition = (fn) => { fade = fn; };
  mod.setTheme('light');
  assert.deepEqual([seen.at(-1), dataset.theme], ['light', 'dark']);
  fade();
  assert.deepEqual([seen.length, dataset.theme], [2, 'light']);
});
