// Rappels locaux de l'appli Android : alarmes programmées à l'avance (elles survivent au redémarrage du téléphone). Après chaque
// synchro, toute la programmation est refaite : un devoir rendu, déplacé ou supprimé perd ses anciens rappels. Les nouveautés
// (nouveau devoir, annonce) sont montrées tout de suite.
import { rt } from '../../core/runtime.mjs';
import { getMeta, setMeta } from '../../core/db.mjs';
import { upcoming, freshNotices, parseReminders, fmtWhen } from '../../core/reminders.mjs';
import { myAssignments } from '../../core/assignments.mjs';

const nowSec = () => Math.floor(Date.now() / 1000);
// Au plus tant de rappels programmés à la fois (Android limite le nombre d'alarmes d'une appli) : les plus proches.
export const MAX_SCHEDULED = 64;

// Identifiant numérique stable d'une notification (Android en veut un entier positif sur 31 bits).
export function notifId(key) {
  let h = 2166136261;
  for (const ch of key) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
  return (h >>> 1) || 1;
}

const KEY = { assign: 'due', quiz: 'quiz', perso: 'perso', exam: 'exam' };
// Ce que le natif relit au moment de sonner, et refait appli fermée.
const REF = { assign: 'assignId', quiz: 'quizId', perso: 'persoId' };
// Tous les rappels à venir : { id, at (s), title, body, route }, un par seuil choisi. assignId, quizId ou persoId, et due (échéance annoncée) :
// relus par le natif au moment de sonner (Reminders.kt) et refaits par lui appli fermée (ReminderPlan.kt).
export async function planReminders(now = nowSec()) {
  const out = [];
  for (const u of await upcoming(now)) {
    for (const t of u.thresholds) {
      const at = u.at - t.before;
      if (at <= now) continue;
      out.push({ id: notifId(`${KEY[u.kind]}:${u.id}:${u.at}:${t.tag}`), at, title: u.title(t, at), body: u.body, route: u.route, ...(REF[u.kind] ? { [REF[u.kind]]: u.id, due: u.at } : {}) });
    }
  }
  // Dépôt préparé mais pas envoyé : rappels fixes la veille, 3 h et 1 h avant l'échéance, quels que soient les réglages.
  for (const a of (await myAssignments(now)).filter((x) => x.pending && x.state !== 'fait' && !x.gradedOnly && x.duedate > now)) {
    for (const t of parseReminders('1d,3h,1h')) {
      const at = a.duedate - t.before;
      if (at > now) out.push({ id: notifId(`pending:${a.id}:${a.duedate}:${t.tag}`), at, title: `PAS ENCORE RENDU : ${a.name}`, body: `Ton dépôt est préparé sur le téléphone mais n'est pas envoyé. Échéance ${fmtWhen(a.duedate)}.`, route: `#/a/${a.id}`, assignId: a.id, due: a.duedate, pending: true });
    }
  }
  return out.sort((x, y) => x.at - y.at).slice(0, MAX_SCHEDULED);
}

// Refait toute la programmation et montre les nouveautés. Sans plateforme de notifications (tests), rend le plan seulement.
export async function refreshReminders(now = nowSec()) {
  const plan = await planReminders(now);
  const notices = [];
  for await (const n of freshNotices(now)) notices.push({ id: notifId(n.key), title: n.title, body: n.body, route: n.route });
  if (rt.notify) {
    const before = JSON.parse((await getMeta('reminder_ids')) || '[]');
    await rt.notify.cancel(before);
    await rt.notify.schedule(plan);
    await rt.notify.show(notices);
    await setMeta('reminder_ids', JSON.stringify(plan.map((r) => r.id)));
  }
  return { scheduled: plan.length, notices: notices.length, plan, shown: notices };
}

// Jeton refusé : une seule alerte par épisode, remise à zéro quand une synchro réussit.
export async function tokenExpiredNotice() {
  if ((await getMeta('token_alert')) === '1') return;
  await setMeta('token_alert', '1');
  await rt.notify?.show([{ id: notifId('token'), title: 'Session eCampus expirée', body: 'Tes données restent lisibles. Ouvre l\'appli pour te reconnecter.', route: '#/' }]);
}
export const clearTokenNotice = () => setMeta('token_alert', '0');
