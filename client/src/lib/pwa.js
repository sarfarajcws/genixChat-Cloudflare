/**
 * Registers the app-shell service worker in production builds only.
 * The worker caches static build files only; it never sees API or Socket.IO traffic
 * (see client/sw/sw.js), so offline mode can't become message storage.
 */
export function registerServiceWorker() {
  if (!import.meta.env.PROD || !("serviceWorker" in navigator)) return;
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("/sw.js", { scope: "/" }).catch(() => {
      /* installability is optional; the app works without it */
    });
  });
}
