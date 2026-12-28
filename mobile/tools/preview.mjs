// Aperçu de l'interface dans un navigateur, pour les captures téléphone / tablette : sert dist/ (construit avec
// VITE_PREVIEW=1) et répond aux /api/* avec la vraie couche locale (local/routes.mjs) sous Node, base en mémoire, faux eCampus en mémoire,
// connexion déjà faite et une synchro passée. node tools/preview.mjs [port]  (8790 par défaut)
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { join, extname } from 'node:path';
import { mockMoodle } from '../mock/mock-moodle.mjs';
import { initRuntime, rt } from '../local/runtime.mjs';
import { createDb, setMeta } from '../../core/db.mjs';
import { ensureSchema } from '../local/schema.mjs';
import { nodeDriver, nodeNet } from '../platform/node.mjs';
import { createApi } from '../local/routes.mjs';
import { runSync } from '../../core/sync.mjs';

const SITE = 'http://ecampus.test';
const mock = mockMoodle({ courses: 6 });
const mockFetch = (url, init = {}) => mock.handle(new Request(url, { ...init, signal: undefined }));
initRuntime({ env: { ECAMPUS_URL: SITE, PAUSE_MS: 0 }, db: createDb(nodeDriver()), net: nodeNet({ fetchImpl: mockFetch, scodocBase: `${SITE}/scodoc` }), calls: 0 });
await ensureSchema(rt.db);
if (process.env.PREVIEW_EMPTY !== '1') {
  await rt.net.setToken('0123456789abcdef0123456789abcdef', SITE);
  await setMeta('ical_url', `${SITE}/cal/ical/G1-FICTIF/schedule.ics`);
  // Identifiants gardés (faux CAS) : bulletin ScoDoc lu par la synchro, onglet Notes affiché. PREVIEW_NOTES=0 : sans.
  if (process.env.PREVIEW_NOTES !== '0') rt.net.setCredentials({ user: 'etudiant', password: 'mot-de-passe-fictif', host: new URL(SITE).host });
  await runSync('aperçu');
}
const api = createApi();
const DIST = new URL('../dist/', import.meta.url).pathname;
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2', '.svg': 'image/svg+xml', '.png': 'image/png' };

createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  let r;
  if (url.pathname.startsWith('/api/')) {
    const body = ['GET', 'HEAD'].includes(req.method) ? undefined : await new Promise((ok) => { const c = []; req.on('data', (d) => c.push(d)); req.on('end', () => ok(Buffer.concat(c))); });
    r = await api.fetch(new Request(`http://app${req.url}`, { method: req.method, headers: req.headers, body }));
  } else {
    const path = join(DIST, url.pathname === '/' ? 'index.html' : url.pathname);
    try { r = new Response(await readFile(path), { headers: { 'content-type': TYPES[extname(path)] ?? 'application/octet-stream' } }); } catch { r = new Response('introuvable', { status: 404 }); }
  }
  res.writeHead(r.status, Object.fromEntries(r.headers)); res.end(Buffer.from(await r.arrayBuffer()));
}).listen(Number(process.argv[2] || 8790), '127.0.0.1', () => console.log(`aperçu sur http://127.0.0.1:${process.argv[2] || 8790}`));
