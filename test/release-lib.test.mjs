import { test } from 'node:test';
import assert from 'node:assert/strict';
import { assembleBundle, contentType } from '../scripts/release-lib.mjs';
import { validateBundle } from '../server/selfupdate.mjs';

const config = {
  compatibility_date: '2026-12-01', compatibility_flags: ['nodejs_compat'],
  durable_objects: { bindings: [{ name: 'ECAMPUS', class_name: 'EcampusDO' }] },
  migrations: [{ tag: 'v1', new_sqlite_classes: ['EcampusDO'] }],
  assets: { directory: './web/dist', not_found_handling: 'single-page-application', run_worker_first: ['/api/*'] },
};
const assets = [
  { path: '/index.html', bytes: Buffer.from('<!doctype html>') },
  { path: '/assets/index-abc.js', bytes: Buffer.from('console.log(1)') },
  { path: '/icon.png', bytes: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 255]) },
];

test('assembleBundle : un paquet que l\'appli accepte, fidèle à la config de wrangler', () => {
  const b = assembleBundle({ version: '1.4.0', config, moduleText: 'export default {}', assets });
  assert.doesNotThrow(() => validateBundle(b, '1.4.0'));
  assert.deepEqual(b.durable_objects, [{ name: 'ECAMPUS', class_name: 'EcampusDO' }]);
  assert.deepEqual(b.migrations, [{ tag: 'v1', new_sqlite_classes: ['EcampusDO'] }]);
  assert.deepEqual(b.assets_config, { not_found_handling: 'single-page-application', run_worker_first: ['/api/*'] });
  assert.equal(b.modules[0].text, 'export default {}');
  assert.deepEqual(b.assets.map((a) => a.path), ['/assets/index-abc.js', '/icon.png', '/index.html']);
  assert.deepEqual(Buffer.from(b.assets.find((a) => a.path === '/icon.png').b64, 'base64'), assets[2].bytes, 'binaire intact');
  assert.equal(b.assets.find((a) => a.path === '/index.html').type, 'text/html');
});

test('contentType : types courants du front, rien pour l\'inconnu', () => {
  assert.equal(contentType('/a.JS'), 'text/javascript');
  assert.equal(contentType('/manifest.webmanifest'), 'application/manifest+json');
  assert.equal(contentType('/x.svg'), 'image/svg+xml');
  assert.equal(contentType('/LICENSE'), undefined);
  assert.equal(contentType('/a.inconnu'), undefined);
});
