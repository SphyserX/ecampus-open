// Signal d'annulation après un délai, avec un minuteur explicite. Remplace AbortSignal.timeout(), dont les minuteurs internes ont
// figé tous les setTimeout du processus dans l'image Docker (Node 24) après quelques requêtes sortantes.
export function timeoutSignal(ms) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(Object.assign(new Error('délai dépassé'), { name: 'TimeoutError' })), ms);
  timer.unref?.();
  controller.signal.addEventListener('abort', () => clearTimeout(timer), { once: true });
  return controller.signal;
}
