// Worker Cloudflare : tout passe par un seul Durable Object (SQLite intégré), qui joue le rôle du serveur.
// Le Cron Trigger le réveille toutes les 5 minutes ; une alarme enchaîne les tranches de synchro.
import { DurableObject } from 'cloudflare:workers';
import { initRuntime } from '../src/runtime.mjs';
import { ensureSchema } from '../src/db.mjs';
import { createApp } from '../src/app.mjs';
import { tick } from '../src/sync.mjs';
import { wrapStorage } from './sqldb.mjs';
import { ENV_HEADER, encodeEnv, decodeEnv, syncEnv } from '../src/envheader.mjs';

// Appels sortants par tranche : le plan gratuit en autorise 50 par invocation.
const BUDGET = 40;

export class EcampusDO extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.db = wrapStorage(ctx.storage);
    ensureSchema(this.db);
    this.env = Object.fromEntries(Object.entries(env).filter(([, v]) => typeof v === 'string'));
    initRuntime({
      env: this.env, db: this.db, requireAuth: true, fetchExtra: null, platform: 'worker',
      // Posé par Cloudflare, qui remplace toute valeur envoyée par le client.
      clientIp: (c) => c.req.header('cf-connecting-ip') || null,
      kick: () => { ctx.storage.setAlarm(Date.now() + 100); },
    });
    this.app = createApp();
  }

  fetch(request) {
    const fresh = request.headers.get(ENV_HEADER) && decodeEnv(request.headers.get(ENV_HEADER));
    if (fresh) syncEnv(this.env, fresh);
    return this.app.fetch(request);
  }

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
  fetch(request, env) {
    // L'en-tête reçu est remplacé : un client ne peut pas imposer ses propres variables.
    const headers = new Headers(request.headers);
    headers.set(ENV_HEADER, encodeEnv(stringVars(env)));
    return stub(env).fetch(new Request(request, { headers }));
  },
  scheduled: (event, env, ctx) => { ctx.waitUntil(stub(env).run(stringVars(env))); },
};
