// Notifications Web Push : abonnement depuis la PWA installée, enregistré côté serveur.
const isIos = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const standalone = navigator.standalone === true || matchMedia('(display-mode: standalone)').matches;
function unsupportedReason() {
  // iPhone : le Web Push n'existe que dans l'appli ajoutée à l'écran d'accueil (iOS 16.4 ou plus).
  if (isIos && !standalone) return 'Sur iPhone : touche Partager, puis « Sur l’écran d’accueil », et ouvre l’appli depuis son icône (iOS 16.4 ou plus).';
  if (!isSecureContext) return 'La page n’est pas sécurisée (HTTPS requis).';
  if (!('serviceWorker' in navigator)) return 'Ce navigateur ne gère pas les service workers.';
  if (!('PushManager' in window)) return 'Ce navigateur ne gère pas les notifications push. Installe l’application depuis Chrome (Android) ou ajoute-la à l’écran d’accueil (iPhone).';
  if (!('Notification' in window)) return 'Ce navigateur ne gère pas les notifications.';
  return '';
}
const reason = unsupportedReason();

export const push = $state({ supported: !reason, reason, subscribed: false, denied: false, busy: false, message: '' });

const toKey = (b64) => {
  const pad = '='.repeat((4 - (b64.length % 4)) % 4);
  return Uint8Array.from(atob((b64 + pad).replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
};

// Chaque étape est envoyée au serveur, pour diagnostiquer un appareil qu'on n'a pas sous la main.
const trace = (step, detail = '') => fetch('/api/push/trace', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ step, detail }) }).catch(() => {});
// Une étape qui ne répond pas finit en erreur au lieu de laisser l'interrupteur grisé.
const within = (ms, p, name) => Promise.race([p, new Promise((_, no) => setTimeout(() => no(Object.assign(new Error(name), { name: 'TimeoutError' })), ms))]);
// Attend que le service worker soit prêt (premier lancement compris).
const registration = () => within(10000, navigator.serviceWorker.ready, 'service worker pas prêt');

// Clé VAPID chargée d'avance : au tap, rien n'attend le réseau avant la demande d'autorisation.
let keyPromise = null;
const serverKey = () => (keyPromise ??= fetch('/api/push/key').then((r) => r.json()).then((j) => j.publicKey).catch((e) => { keyPromise = null; throw e; }));

export async function initPush() {
  serverKey().catch(() => {});
  trace('init', `supported=${push.supported} reason=${push.reason} perm=${'Notification' in window ? Notification.permission : 'absent'} standalone=${matchMedia('(display-mode: standalone)').matches} ua=${navigator.userAgent.replace(/^.*\) /, '').slice(0, 80)}`);
  if (!push.supported) return;
  push.denied = Notification.permission === 'denied';
  try {
    const sub = await (await registration()).pushManager.getSubscription();
    push.subscribed = !!sub && Notification.permission === 'granted';
    if (push.subscribed && !push.busy) await resend(sub);
  } catch { /* état inconnu : le bouton reste utilisable */ }
}

// Le serveur oublie les abonnements quand le mot de passe de l'appli change : l'appareil redonne le sien à chaque
// ouverture, sans message de confirmation. L'interrupteur ne s'éteint que si le serveur refuse l'abonnement (400) ; une panne passagère ne change rien.
async function resend(sub) {
  const r = await fetch('/api/push/subscribe', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ...sub.toJSON(), silent: true }) }).catch(() => null);
  if (r?.status !== 400) return;
  push.subscribed = false;
  push.message = 'Le serveur n’a pas repris l’abonnement : touche pour réactiver les notifications.';
}

const explain = (e) => {
  if (e?.name === 'AbortError') return 'Le service de notifications de l’appareil est injoignable (Google Play Services, connexion ou économiseur de batterie). Réessaie avec le réseau, ou installe l’appli depuis Chrome.';
  if (e?.name === 'TimeoutError') return `L’appareil ne répond pas (${e.message}). Ferme complètement l’appli et rouvre-la, puis réessaie.`;
  if (e?.name === 'NotAllowedError') return 'Les notifications sont bloquées. Autorise-les dans Android : Paramètres, Applications, eCampus, Notifications.';
  return `Échec : ${e?.name ?? 'erreur'}${e?.message ? ` (${String(e.message).slice(0, 90)})` : ''}`;
};

export async function togglePush() {
  if (!push.supported || push.busy) return;
  // La demande d'autorisation part en premier, dans le geste même : certains navigateurs (Samsung Internet)
  // ignorent sans rien dire une demande faite après des attentes réseau.
  const asked = Notification.permission === 'default' ? Notification.requestPermission() : Promise.resolve(Notification.permission);
  push.busy = true; push.message = 'Activation…';
  trace('tap', `perm=${Notification.permission}`);
  try {
    const perm = await within(60000, asked, 'demande d’autorisation sans réponse');
    trace('permission', perm);
    push.denied = perm === 'denied';
    const reg = await registration();
    trace('sw-pret', reg.active?.state ?? 'inactif');
    const existing = await within(10000, reg.pushManager.getSubscription(), 'lecture de l’abonnement');
    trace('abonnement-existant', existing ? 'oui' : 'non');
    if (existing && push.subscribed) {
      await fetch('/api/push/unsubscribe', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ endpoint: existing.endpoint }) });
      await existing.unsubscribe();
      push.subscribed = false;
      push.message = 'Notifications désactivées.';
      return;
    }
    if (perm !== 'granted') { push.message = perm === 'denied' ? 'Notifications bloquées. Autorise-les dans Android : Paramètres, Applications, eCampus, Notifications.' : 'Autorisation non accordée.'; return; }
    // Abonnement que l'appli n'affiche pas comme actif : remplacé, la clé du serveur a pu changer.
    if (existing) await existing.unsubscribe();
    const publicKey = await serverKey();
    trace('demande', 'subscribe');
    const sub = await within(60000, reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: toKey(publicKey) }), 'abonnement au service push');
    trace('abonne', new URL(sub.endpoint).host);
    const r = await fetch('/api/push/subscribe', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(sub.toJSON()) });
    if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error ?? `le serveur a refusé l’abonnement (${r.status})`);
    push.subscribed = true;
    push.message = 'Notifications activées.';
  } catch (e) {
    trace('erreur', `${e?.name} ${e?.message ?? ''} perm=${Notification.permission}`);
    push.denied = Notification.permission === 'denied';
    push.message = explain(e);
  } finally {
    push.busy = false;
  }
}
