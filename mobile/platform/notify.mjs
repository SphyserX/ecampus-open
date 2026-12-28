// Notifications locales. Alarmes exactes si l'utilisateur l'a permis (Réglages), sinon Android peut décaler un rappel de
// quelques minutes. Synchro en arrière-plan (SyncWorker.kt) réglée ici aussi.
import { LocalNotifications } from '@capacitor/local-notifications';
import { Native } from './capacitor.mjs';

let ready = null;

export function initNotify() {
  ready ??= (async () => {
    // Rappels programmés par le plugin dans une version précédente (0.4.0) : annulés, le code natif les reprend.
    const old = await LocalNotifications.getPending().catch(() => ({ notifications: [] }));
    if (old.notifications.length) await LocalNotifications.cancel({ notifications: old.notifications.map((n) => ({ id: n.id })) }).catch(() => {});
  })();
  return ready;
}

// isExactNotification : seulement si l'alarme exacte est déjà permise. Sinon le plugin ouvrirait l'écran Android
// « Alarmes et rappels » à chaque programmation ; la demande se fait une fois, depuis les Réglages.
// Rappels et nouveautés : programmés par le code natif (Reminders.kt), qui revérifie au moment de sonner qu'un devoir
// n'a pas été rendu entre-temps. Le plugin ne sert plus qu'aux autorisations Android.
export const capacitorNotify = {
  // La liste complète remplace la précédente (annulation comprise) : cancel n'a rien à faire de plus.
  async cancel() {},
  schedule: (items) => Native.setReminders({ items }),
  async show(items) { if (items.length) await Native.notifyNow({ items }); },
};

// État des autorisations, pour les Réglages : notifications (Android 13+) et alarmes exactes (Android 12+).
export async function notifyState() {
  const p = await LocalNotifications.checkPermissions().catch(() => ({ display: 'denied' }));
  const ex = await LocalNotifications.checkExactNotificationSetting().catch(() => ({ exact_alarm: 'granted' }));
  return { display: p.display, exact: ex.exact_alarm };
}
export const askNotify = () => LocalNotifications.requestPermissions();
export const askExact = () => LocalNotifications.changeExactNotificationSetting();

export const backgroundHours = async () => (await Native.background({})).hours;
export const setBackgroundHours = async (hours) => (await Native.background({ hours })).hours;
export const runBackgroundNow = () => Native.runBackgroundNow();
