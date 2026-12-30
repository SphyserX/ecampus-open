// Contexte du serveur (Node, Worker, tests du web) : le contexte commun et ses ports, branchés sur la base synchrone, le token gardé
// en base et Web Push.
import { rt, ports } from '../core/runtime.mjs';
import { createSyncDb } from '../core/db.mjs';
import { serverNet, getToken } from './net.mjs';
import { runNotifications, notifyTokenExpired, clearTokenAlert, notifyMessage } from './notify.mjs';
import { renewEnabled, renewToken } from './renew.mjs';
import { notesEnabled, readBulletin, readNotes, scodocStatus } from './scodoc.mjs';
import { overview } from './overview.mjs';
import { REPO } from './version.mjs';
import { setMeta } from './db.mjs';

export { rt };

const off = (v) => ['off', '0', 'false'].includes(String(v ?? '').trim().toLowerCase());
const LOCAL = ['127.0.0.1', 'localhost'];
const BROADCAST = `https://raw.githubusercontent.com/${REPO}/main/announcements.json`;

// `sql` : base synchrone { prepare, exec, tx } (node/db.mjs, worker/sqldb.mjs). Le code du serveur s'en sert directement là où une
// lecture et l'écriture qui en dépend ne doivent pas être séparées (verrous, clés, sceau des abonnements).
export function initRuntime(opts) {
  const base = ports();
  Object.assign(rt, base, {
    // fetch avec autorités de certification supplémentaires (Node seulement), pour l'emploi du temps et ScoDoc.
    fetchExtra: null,
    // Résolution d'un nom en adresses IP (Node seulement) : sert à refuser un lien iCal dont le nom pointe vers le réseau local.
    resolveHost: null,
    // Les Workers sont publics : le mot de passe est obligatoire.
    requireAuth: false,
    // « worker » sur Cloudflare (mise à jour en un clic possible), « node » sinon (Docker, Node).
    platform: 'node',
    calls: 0,
    vapid: null,
    // Adresse du client (verrou de connexion par adresse) : (contexte Hono) -> chaîne ou null.
    clientIp: null,
    net: serverNet,
    options: { ...base.options, bulletinAlerts: true, allowHttp: (u) => rt.env.ALLOW_LOCAL_HTTP === '1' && u.protocol === 'http:' && LOCAL.includes(u.hostname) },
    // Sans token, la synchro démarre quand même si le renouvellement automatique peut en obtenir un.
    auth: { canStart: async () => !!getToken() || renewEnabled(), canRenew: async () => renewEnabled(), renew: renewToken },
    hooks: {
      // La synchro a abouti : une erreur de renouvellement passée n'a plus lieu d'être affichée.
      async tokenOk() { setMeta('renew_error', ''); clearTokenAlert(); },
      tokenExpired: notifyTokenExpired,
      synced: () => runNotifications(),
    },
    bulletin: { enabled: async () => notesEnabled(), read: readBulletin, notes: readNotes, status: async () => scodocStatus() },
    messages: {
      ...base.messages,
      enabled: () => !off(rt.env.BROADCAST_CHECK),
      async read() {
        const res = await fetch(rt.env.BROADCAST_URL || BROADCAST, { headers: { accept: 'application/json', 'user-agent': 'ecampus-open' }, signal: AbortSignal.timeout(3000) });
        return { status: res.status, body: await res.text() };
      },
      notify: notifyMessage,
    },
    overview,
  }, opts);
  if (opts.sql) rt.db = createSyncDb(opts.sql);
  return rt;
}
