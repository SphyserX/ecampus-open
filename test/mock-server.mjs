// Faux eCampus en vrai serveur HTTP local, pour les tests de Node.
import { createServer } from 'node:http';
import { mockMoodle } from '../scripts/mock-moodle.mjs';

export async function startMock(opts) {
  const m = mockMoodle(opts);
  const server = createServer(async (req, res) => {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const r = await m.handle(new Request(`http://${req.headers.host}${req.url}`, { method: req.method, headers: req.headers, body: ['GET', 'HEAD'].includes(req.method) ? undefined : Buffer.concat(chunks) }));
    res.writeHead(r.status, Object.fromEntries(r.headers));
    res.end(Buffer.from(await r.arrayBuffer()));
  });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  return { url: `http://127.0.0.1:${server.address().port}`, state: m.state, close: () => server.close() };
}
