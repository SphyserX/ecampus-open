// app/src/lib/update.svelte.js avec un natif simulé : le vrai module, compilé par Svelte à la volée.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { compileModule } from 'svelte/compiler';

const NATIVE = 'natif-simule:capacitor';
registerHooks({
  resolve: (spec, ctx, next) => (spec.endsWith('/platform/capacitor.mjs') ? { url: NATIVE, shortCircuit: true } : next(spec, ctx)),
  load(url, ctx, next) {
    if (url === NATIVE) return { format: 'module', shortCircuit: true, source: 'export const updateCheck = (c) => globalThis.natif.check(c); export const updateInstall = (c) => globalThis.natif.install(c);' };
    if (!url.endsWith('.svelte.js')) return next(url, ctx);
    const r = next(url, { ...ctx, format: 'module' });
    return { ...r, format: 'module', source: compileModule(String(r.source), { filename: url, generate: 'client' }).js.code };
  },
});

const calls = [];
let saved = 'stable', putOk = true, release = null;
const store = new Map();
globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: (k) => store.delete(k) };
globalThis.natif = {
  check: async (c) => { calls.push(`check ${c}`); return { available: c === 'dev', versionName: '1.1.0-dev.2', published: true }; },
  install: async (c) => { calls.push(`install ${c}`); },
};
globalThis.fetch = async (path, init) => {
  assert.equal(path, '/api/update/channel');
  if (init?.method !== 'PUT') return Response.json({ channel: saved });
  if (release) await release;
  if (!putOk) return Response.json({ error: 'x' }, { status: 500 });
  saved = JSON.parse(init.body).channel;
  return Response.json({ channel: saved });
};
const { update, setChannel, checkUpdate, checkUpdateDaily, installUpdate } = await import('../app/src/lib/update.svelte.js');

test('à l\'ouverture : le canal gardé en base sert à la recherche du jour', async () => {
  saved = 'dev';
  await checkUpdateDaily();
  assert.deepEqual([calls.splice(0), update.channel, update.info.available], [['check dev'], 'dev', true]);
  await checkUpdateDaily();
  assert.deepEqual(calls.splice(0), [], 'une fois par jour');
});

test('pendant le changement de canal : ni recherche ni installation avec l\'ancien', async () => {
  let go; release = new Promise((ok) => { go = ok; });
  const change = setChannel('stable');
  await installUpdate();
  await checkUpdate();
  const during = { calls: calls.splice(0), phase: update.phase };
  go(); release = null;
  await change;
  assert.deepEqual(during, { calls: [], phase: 'checking' }, 'boutons sans effet tant que le choix n\'est pas enregistré');
  assert.deepEqual([calls.splice(0), update.channel, update.info.available, update.phase], [['check stable'], 'stable', false, 'idle']);
});

test('choix non enregistré : l\'ancien canal reste, l\'erreur est dite, rien n\'est cherché', async () => {
  putOk = false;
  await setChannel('dev');
  assert.deepEqual([calls.splice(0), update.channel, update.phase], [[], 'stable', 'idle']);
  assert.match(update.error, /non enregistré/);
  putOk = true;
});

test('changement de canal sans réseau : recherche refaite à la prochaine ouverture', async () => {
  const check = globalThis.natif.check;
  globalThis.natif.check = async () => { throw Object.assign(new Error('x'), { code: 'network' }); };
  await setChannel('dev');
  assert.match(update.error, /réseau/);
  globalThis.natif.check = check;
  await checkUpdateDaily();
  assert.deepEqual(calls.splice(0), ['check dev']);
});
