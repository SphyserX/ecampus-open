// Thème et mode gardés en base sur Android : relus au démarrage, lus aussi par le natif, conservés à la déconnexion.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { initRuntime, rt } from '../local/runtime.mjs';
import { createDb, getMeta, setMeta } from '../../core/db.mjs';
import { ensureSchema } from '../local/schema.mjs';
import { nodeDriver, nodeNet } from '../platform/node.mjs';
import { createApi } from '../local/routes.mjs';
import { readAppearance, writeAppearance } from '../local/appearance.mjs';

beforeEach(async () => {
  initRuntime({ env: { ECAMPUS_URL: 'http://ecampus.test', PAUSE_MS: 0 }, db: createDb(nodeDriver()), net: nodeNet({ fetchImpl: async () => new Response('', { status: 404 }) }), calls: 0 });
  await ensureSchema(rt.db);
});

test('rien en base avant le premier choix', async () => {
  assert.deepEqual(await readAppearance(), { mode: null, palette: null });
});

test('choix gardé en base sous theme_mode et theme_palette', async () => {
  await writeAppearance({ mode: 'dark', palette: 'lagon', bg: '#0d1416' });
  assert.deepEqual([await getMeta('theme_mode'), await getMeta('theme_palette')], ['dark', 'lagon']);
  assert.deepEqual(await readAppearance(), { mode: 'dark', palette: 'lagon' });
});

test('la déconnexion garde le thème et efface le reste', async () => {
  await writeAppearance({ mode: 'light', palette: 'rose' });
  await setMeta('ical_url', 'http://ecampus.test/cal.ics');
  const r = await createApi().fetch(new Request('http://app/api/auth/logout', { method: 'POST' }));
  assert.equal(r.status, 200);
  assert.deepEqual(await readAppearance(), { mode: 'light', palette: 'rose' });
  assert.equal(await getMeta('ical_url'), null);
});
