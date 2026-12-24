import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';

const html = readFileSync(new URL('../web/index.html', import.meta.url), 'utf8');
const csp = html.match(/<meta http-equiv="Content-Security-Policy" content="([^"]*)">/)?.[1] ?? '';
const directive = (name) => csp.split(';').map((d) => d.trim().split(/\s+/)).find((d) => d[0] === name)?.slice(1);

test('politique de sécurité déclarée avant tout contenu chargé', () => {
  assert.ok(csp, 'balise meta présente');
  assert.ok(html.indexOf('Content-Security-Policy') < html.search(/<(link|script)\b/), 'avant les liens et les scripts');
  assert.deepEqual(directive('default-src'), ["'self'"]);
  assert.deepEqual(directive('object-src'), ["'none'"]);
  assert.deepEqual(directive('base-uri'), ["'none'"]);
  assert.deepEqual(directive('form-action'), ["'self'"]);
});

test('empreinte du script en ligne (thème) à jour', () => {
  const inline = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => `'sha256-${createHash('sha256').update(m[1]).digest('base64')}'`);
  assert.equal(inline.length, 1);
  assert.deepEqual(directive('script-src'), ["'self'", ...inline]);
});
