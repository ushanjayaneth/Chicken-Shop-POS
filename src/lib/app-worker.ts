const appUpdateReadyEvent = 'app-update-ready';
const script = '/sw.js';
const workers = navigator.serviceWorker;
const registrations = new WeakSet<ServiceWorkerRegistration>();
let starting = false;
let checking = false;
let retryTimer: ReturnType<typeof setTimeout> | undefined;

function retryPreparation() {
  if (!navigator.onLine || retryTimer !== undefined) return;
  retryTimer = setTimeout(() => {
    retryTimer = undefined;
    void prepareOfflineShell();
  }, 6000);
}

function track(registration: ServiceWorkerRegistration) {
  if (registration.waiting) window.dispatchEvent(new Event(appUpdateReadyEvent));
  if (registrations.has(registration)) return;
  registrations.add(registration);
  const observeInstall = () => {
    const worker = registration.installing;
    if (!worker) return;
    worker.addEventListener('statechange', () => {
      if (registration.waiting) window.dispatchEvent(new Event(appUpdateReadyEvent));
      if (worker.state === 'redundant' && !registration.active) retryPreparation();
    });
  };
  registration.addEventListener('updatefound', observeInstall);
  observeInstall();
}

async function prepareOfflineShell() {
  if (!workers || !navigator.onLine || starting) return;
  starting = true;
  try {
    const registration = await workers.getRegistration();
    if (registration?.active || registration?.waiting || registration?.installing) {
      track(registration);
      return;
    }
    track(await workers.register(script, {scope: '/', updateViaCache: 'none'}));
  } catch {
    if (!workers.controller) retryPreparation();
  } finally {
    starting = false;
  }
}

if (import.meta.env.PROD && workers) {
  void prepareOfflineShell();
  window.addEventListener('online', () => void prepareOfflineShell());
}

export async function checkForAppUpdate() {
  if (!workers || !navigator.onLine || checking) return;
  checking = true;
  try {
    await prepareOfflineShell();
    const registration = await workers.getRegistration();
    if (registration && !registration.waiting && !registration.installing) await registration.update();
    if (registration?.waiting) window.dispatchEvent(new Event(appUpdateReadyEvent));
  } catch {
    /* Keep working with the active version when an update cannot be downloaded. */
  } finally {
    checking = false;
  }
}

export function watchAppUpdates(onWaiting: (worker: ServiceWorker) => void, onActivated?: () => void) {
  if (!workers || !import.meta.env.PROD) return () => {};
  let watching = true;
  const reportWaiting = () => {
    void workers.getRegistration().then(registration => {
      if (watching && registration?.waiting) onWaiting(registration.waiting);
    }).catch(() => {});
  };
  const check = () => {
    if (document.visibilityState === 'visible') void checkForAppUpdate();
  };
  let controller = workers.controller;
  const controllerChanged = () => {
    const next = workers.controller;
    if (controller && next && next !== controller) onActivated?.();
    controller = next;
  };
  window.addEventListener(appUpdateReadyEvent, reportWaiting);
  window.addEventListener('focus', check);
  window.addEventListener('online', check);
  document.addEventListener('visibilitychange', check);
  if (onActivated) workers.addEventListener('controllerchange', controllerChanged);
  const timer = window.setInterval(check, 60_000);
  reportWaiting();
  check();
  return () => {
    watching = false;
    window.clearInterval(timer);
    window.removeEventListener(appUpdateReadyEvent, reportWaiting);
    window.removeEventListener('focus', check);
    window.removeEventListener('online', check);
    document.removeEventListener('visibilitychange', check);
    if (onActivated) workers.removeEventListener('controllerchange', controllerChanged);
  };
}

export async function applyAppUpdate() {
  const waiting = (await workers?.getRegistration())?.waiting;
  if (!waiting) throw new Error('The app update is not ready.');
  waiting.postMessage({type: 'SKIP_WAITING'});
}

export async function activateWaitingAppUpdate() {
  if (!workers) throw new Error('App updates are unavailable in this browser.');
  const registration = await workers.getRegistration();
  const waiting = registration?.waiting;
  const previous = workers.controller;
  // Another window can activate the update before this one claims its controller.
  if (!waiting && (!registration?.active || registration.active === previous)) return;
  await new Promise<void>((resolve, reject) => {
    const finish = (error?: Error) => {
      clearTimeout(timeout);
      workers.removeEventListener('controllerchange', changed);
      if (error) reject(error);
      else resolve();
    };
    const changed = () => {
      if (workers.controller && workers.controller !== previous) finish();
    };
    const timeout = window.setTimeout(() => finish(new Error('The update is still activating. Please try Update now again.')), 10_000);
    workers.addEventListener('controllerchange', changed);
    try { waiting?.postMessage({type: 'SKIP_WAITING'}); }
    catch { finish(new Error('The update could not be applied. Please try Update now again.')); }
  });
}

export function subscribeOfflineShell(announce: () => void) {
  workers?.addEventListener('controllerchange', announce);
  return () => workers?.removeEventListener('controllerchange', announce);
}

export function offlineShellReady() {
  const controller = workers?.controller;
  return Boolean(controller && new URL(controller.scriptURL).pathname === script);
}
