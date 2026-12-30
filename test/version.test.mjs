import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseVersion, compareVersions, versionCode } from '../core/version.mjs';

test('parseVersion : X.Y.Z et X.Y.Z-dev.N, rien d\'autre', () => {
  assert.deepEqual(parseVersion('v1.7.0-dev.2'), { base: '1.7.0', dev: 2, parts: [1, 7, 0, 2] });
  assert.deepEqual(parseVersion('1.7.0'), { base: '1.7.0', dev: null, parts: [1, 7, 0, 99] });
  assert.equal(parseVersion('1.7.0-dev.98').dev, 98);
  for (const bad of ['1.7.0-beta', '1.7.0-dev', '1.7.0-dev.0', '1.7.0-dev.01', '1.7.0-dev.99', '1.7', '1.7.0.1', '1.7.0-dev.1\n', '1.7.0 ', '9'.repeat(40), '', null, undefined, 12]) assert.equal(parseVersion(bad), null, String(bad));
});

test('compareVersions : une version dev vient avant sa stable et après la stable précédente', () => {
  const tri = ['1.6.2', '1.7.0-dev.1', '1.7.0-dev.2', '1.7.0-dev.10', '1.7.0', '1.7.1-dev.1', '1.10.0'];
  assert.deepEqual([...tri].reverse().sort(compareVersions), tri);
  assert.equal(compareVersions('v1.7.0', '1.7.0'), 0);
});

test('versionCode : croissant dans le même ordre, au-dessus des numéros déjà publiés', () => {
  assert.equal(versionCode('1.1.0-dev.1'), 1010001);
  assert.equal(versionCode('1.1.0'), 1010099);
  assert.ok(versionCode('1.0.1') > 17, 'la 1.0.1 publiée porte le numéro 17');
  assert.ok(versionCode('1.0.2') < versionCode('1.1.0-dev.1'), 'un correctif stable ne passe pas devant la version dev suivante');
  assert.throws(() => versionCode('1.100.0'), /1\.100\.0/);
  assert.throws(() => versionCode('1.0.100'));
  assert.throws(() => versionCode('2101.0.0'), /2101/, 'au-delà de la limite d\'Android');
  assert.throws(() => versionCode('n-importe-quoi'));
});
