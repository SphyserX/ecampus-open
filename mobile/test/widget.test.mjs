// Le widget Android reprend les couleurs de l'appli (ui/style.css) : ses tables ne doivent pas s'en écarter.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PALETTES } from '../../ui/palettes.js';

const css = readFileSync(new URL('../../ui/style.css', import.meta.url), 'utf8');
const kotlin = readFileSync(new URL('../android/app/src/main/java/io/github/sphyserx/ecampus/WidgetColors.kt', import.meta.url), 'utf8');
// Ordre des champs de WidgetColors.
const TOKENS = ['surf', 'tx', 'mu', 'line', 'line2', 'soon', 'late', 'ac'];

const block = (start) => {
  const at = css.indexOf(start);
  assert.ok(at >= 0, `bloc ${start}`);
  return Object.fromEntries([...css.slice(at, css.indexOf('\n}', at)).matchAll(/--([\w-]+):\s*(#[0-9a-f]{6})\b/gi)].map((m) => [m[1], m[2].toLowerCase()]));
};
// Couleurs d'un thème : celles de Béton, puis les siennes par-dessus.
function colors(palette, mode) {
  const light = block(':root, [data-palette=beton] {');
  const base = mode === 'dark' ? { ...light, ...block('[data-theme=dark], [data-theme=dark] [data-palette=beton] {') } : light;
  if (palette === 'beton') return base;
  return { ...base, ...block(mode === 'dark' ? `[data-theme=dark][data-palette=${palette}], [data-theme=dark] [data-palette=${palette}] {` : `[data-palette=${palette}] {`) };
}

test('widget : mêmes couleurs que ui/style.css, pour chaque thème et chaque mode', () => {
  const found = Object.fromEntries([...kotlin.matchAll(/"(\w+):(light|dark)" to WidgetColors\(([^)]*)\)/g)]
    .map((m) => [`${m[1]}:${m[2]}`, [...m[3].matchAll(/#([0-9a-f]{6})/gi)].map((x) => `#${x[1].toLowerCase()}`)]));
  const wanted = Object.fromEntries(PALETTES.flatMap((p) => ['light', 'dark'].map((mode) => [`${p.id}:${mode}`, TOKENS.map((t) => colors(p.id, mode)[t])])));
  assert.deepEqual(found, wanted);
});
