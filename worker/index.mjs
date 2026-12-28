// Worker Cloudflare : tout passe par un seul Durable Object (SQLite intégré), qui joue le rôle du serveur.
// Le Cron Trigger le réveille toutes les 5 minutes ; une alarme enchaîne les tranches de synchro.
import { DurableObject } from 'cloudflare:workers';
import { initRuntime } from '../server/runtime.mjs';
import { ensureSchema } from '../server/db.mjs';
import { createApp } from '../server/app.mjs';
import { tick } from '../server/planner.mjs';
import { wrapStorage } from './sqldb.mjs';
import { syncEnv, forward } from '../server/envheader.mjs';

// Appels sortants par tranche : le plan gratuit en autorise 50 par invocation.
const BUDGET = 40;

export class EcampusDO extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.sql = wrapStorage(ctx.storage);
    ensureSchema(this.sql);
    this.env = Object.fromEntries(Object.entries(env).filter(([, v]) => typeof v === 'string'));
    initRuntime({
      env: this.env, sql: this.sql, requireAuth: true, fetchExtra: null, platform: 'worker',
      // Posé par Cloudflare, qui remplace toute valeur envoyée par le client.
      clientIp: (c) => c.req.header('cf-connecting-ip') || null,
      kick: () => { ctx.storage.setAlarm(Date.now() + 100); },
    });
    this.app = createApp();
  }

  // Appelée par le Worker avant chaque requête (voir forward).
  sync(vars) { syncEnv(this.env, vars); }
  fetch(request) { return this.app.fetch(request); }

  async run(vars) {
    if (vars) syncEnv(this.env, vars);
    const minutes = Math.max(15, Number(this.env.SYNC_MINUTES) || 45);
    const r = await tick({ budget: BUDGET, minutes });
    // Il reste des tâches : la tranche suivante repart tout de suite, avec un nouveau quota d'appels.
    if (!r.done) await this.ctx.storage.setAlarm(Date.now() + 1000);
    return { done: !!r.done };
  }
  alarm() { return this.run(); }
}

const stub = (env) => env.ECAMPUS.get(env.ECAMPUS.idFromName('main'));
const stringVars = (env) => Object.fromEntries(Object.entries(env).filter(([, v]) => typeof v === 'string'));

export default {
  fetch(request, env) { return forward(() => stub(env), request, stringVars(env)); },
  scheduled: (event, env, ctx) => { ctx.waitUntil(stub(env).run(stringVars(env))); },
};
