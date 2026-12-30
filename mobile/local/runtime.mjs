// Contexte de l'appli Android (et de ses tests) : le contexte commun et ses ports, branchés sur ce que la plateforme fournit.
// `net` et `notify` viennent de platform/capacitor.mjs et platform/notify.mjs dans l'appli, de platform/node.mjs dans les tests.
import { rt, ports } from '../../core/runtime.mjs';
import { runSync } from '../../core/sync.mjs';
import { hasToken } from '../../core/moodle.mjs';
import { annotate, offlineRows, knownFiles } from './offline.mjs';
import { refreshReminders, tokenExpiredNotice, clearTokenNotice } from './reminders.mjs';
import { credentialsState, readBulletin, readNotes, scodocStatus } from './scodoc.mjs';
import { renewToken } from './auth.mjs';
import { overview } from './routes.mjs';
import { pendingIds } from './deposit.mjs';

export { rt };

export function initRuntime(opts) {
  const base = ports();
  Object.assign(rt, base, {
    calls: 0,
    // Notifications locales : cancel(ids), schedule(rappels), show(nouveautés). null : pas de notifications (tests).
    notify: null,
    options: { ...base.options, pauseMs: 150, callTimeoutMs: 20000, oneBaseline: true, queueTasks: false, allowHttp: (u) => rt.env.ALLOW_HTTP_ICAL === '1' && u.protocol === 'http:', here: 'ce téléphone' },
    kick: () => { runSync('demandée').catch(() => {}); },
    auth: { canStart: hasToken, canRenew: async () => (await credentialsState()).stored, renew: renewToken },
    hooks: { tokenOk: clearTokenNotice, tokenExpired: tokenExpiredNotice, synced: refreshReminders, prefsChanged: refreshReminders },
    bulletin: { enabled: async () => (await credentialsState()).stored, read: readBulletin, notes: readNotes, status: scodocStatus },
    messages: {
      ...base.messages, onScreen: true, retryS: null, // un échec : nouvel essai à la prochaine ouverture
      get everyS() { return Number(rt.env.BROADCAST_EVERY_S ?? base.messages.everyS); },
      enabled: () => !!rt.env.BROADCAST_URL,
      read: () => rt.net.get(rt.env.BROADCAST_URL, { timeoutMs: 10000 }),
    },
    pendingDeposits: async () => new Set(await pendingIds()),
    async fileView() {
      const rows = await offlineRows(), known = await knownFiles();
      return (shown, files) => annotate(shown, files, rows, known);
    },
    overview,
  }, opts);
  return rt;
}
