// Les scripts que le README fait lancer à la main se chargent : leurs imports existent.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';

test('scripts : chaque import local existe', () => {
  const dir = new URL('../scripts/', import.meta.url);
  for (const f of readdirSync(dir).filter((x) => x.endsWith('.mjs'))) {
    for (const m of readFileSync(new URL(f, dir), 'utf8').matchAll(/(?:from|import\()\s*'(\.{1,2}\/[^']+)'/g)) {
      assert.ok(existsSync(new URL(m[1], new URL(f, dir))), `${f} : ${m[1]} introuvable`);
    }
  }
});
