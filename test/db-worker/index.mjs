// Durable Object d'essai : les garanties de core/db.mjs, dans workerd (test/worker-db.mjs le lance).
import { DurableObject } from 'cloudflare:workers';
import { createSyncDb } from '../../core/db.mjs';
import { wrapStorage } from '../../worker/sqldb.mjs';
import { runScenarios } from '../db-scenarios.mjs';

export class EssaiDO extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.db = createSyncDb(wrapStorage(ctx.storage));
    ctx.storage.sql.exec('CREATE TABLE IF NOT EXISTS compte (id INTEGER PRIMARY KEY, n INTEGER NOT NULL)');
    ctx.storage.sql.exec('INSERT OR IGNORE INTO compte VALUES(1, 0)');
  }
  async fetch(request) {
    const { pathname } = new URL(request.url);
    if (pathname === '/scenarios') return Response.json(await runScenarios(this.db));
    if (pathname === '/plus') {
      // Requêtes HTTP simultanées sur le même objet, avec une vraie attente entre deux transactions.
      for (let i = 0; i < 5; i++) {
        await this.db.tx(function* (t) { const { n } = yield t.get('SELECT n FROM compte WHERE id = 1'); yield t.run('UPDATE compte SET n = ? WHERE id = 1', n + 1); });
        await new Promise((r) => setTimeout(r, Math.random() * 5));
      }
    }
    if (pathname === '/rate') await this.db.tx(function* (t) { yield t.run('UPDATE compte SET n = 1000 WHERE id = 1'); throw new Error('annulée'); }).catch(() => {});
    return Response.json(await this.db.get('SELECT n FROM compte WHERE id = 1'));
  }
}
export default { fetch: (request, env) => env.ESSAI.get(env.ESSAI.idFromName('essai')).fetch(request) };
