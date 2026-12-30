import { test } from 'node:test';
import assert from 'node:assert/strict';
import { assembleBundle, contentType, releasePlan } from '../scripts/release-lib.mjs';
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

test('releasePlan : une version dev part de dev en préversion et déplace le repère dev, jamais la stable', () => {
  assert.deepEqual(releasePlan({ target: 'web', version: '1.7.0', branch: 'main' }), { tag: 'v1.7.0', channel: 'stable', prerelease: false, pointer: null });
  assert.deepEqual(releasePlan({ target: 'web', version: '1.7.0-dev.1', branch: 'dev' }), { tag: 'v1.7.0-dev.1', channel: 'dev', prerelease: true, pointer: 'web-dev' });
  assert.deepEqual(releasePlan({ target: 'android', version: '1.1.0', branch: 'main' }), { tag: 'android', channel: 'stable', prerelease: false, pointer: null });
  assert.deepEqual(releasePlan({ target: 'android', version: '1.1.0-dev.1', branch: 'dev' }), { tag: 'android-dev', channel: 'dev', prerelease: true, pointer: null });
});

test('releasePlan : essai (--prerelease) : aucune installation prévenue, quel que soit le canal', () => {
  assert.deepEqual(releasePlan({ target: 'web', version: '1.7.0', branch: 'main', trial: true }), { tag: 'v1.7.0', channel: 'stable', prerelease: true, pointer: null });
  assert.deepEqual(releasePlan({ target: 'web', version: '1.7.0-dev.1', branch: 'dev', trial: true }), { tag: 'v1.7.0-dev.1', channel: 'dev', prerelease: true, pointer: null });
});

test('releasePlan : refuse la mauvaise branche, un numéro invalide et une cible inconnue', () => {
  for (const target of ['web', 'android']) {
    assert.throws(() => releasePlan({ target, version: '1.7.0-dev.1', branch: 'main' }), /branche dev/);
    assert.throws(() => releasePlan({ target, version: '1.7.0', branch: 'dev' }), /branche main/);
    assert.throws(() => releasePlan({ target, version: '1.7.0', branch: 'feat/x' }), /branche main/);
    assert.throws(() => releasePlan({ target, version: '1.7.0-beta', branch: 'dev' }), /1\.7\.0-beta/);
  }
  assert.throws(() => releasePlan({ target: 'ios', version: '1.7.0', branch: 'main' }), /ios/);
});
