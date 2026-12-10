interface BrowserInstallPrompt extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{outcome: 'accepted' | 'dismissed'}>;
}

const changed = 'app-install-status';
const display = window.matchMedia('(display-mode: standalone)');
let pending: BrowserInstallPrompt | null = null;
let installed = false;

function markInstalled() {
  installed = true;
  pending = null;
  window.dispatchEvent(new Event(changed));
}

window.addEventListener('beforeinstallprompt', event => {
  const prompt = event as BrowserInstallPrompt;
  if (typeof prompt.prompt !== 'function') return;
  pending = prompt;
});
window.addEventListener('appinstalled', markInstalled);

export function subscribeToAppInstall(listener: () => void) {
  window.addEventListener(changed, listener);
  display.addEventListener('change', listener);
  return () => {
    window.removeEventListener(changed, listener);
    display.removeEventListener('change', listener);
  };
}

export function isAppInstalled() {
  return installed || display.matches || Boolean((navigator as Navigator & {standalone?: boolean}).standalone);
}

export async function requestAppInstall() {
  const request = pending;
  if (!request) return 'instructions';
  pending = null;
  try {
    await request.prompt();
    const {outcome} = await request.userChoice;
    if (outcome === 'accepted') markInstalled();
    return outcome;
  } catch {
    return 'instructions';
  }
}

export function installInstructions() {
  const appleMobile = /iPhone|iPad|iPod/i.test(navigator.userAgent) ||
    (/Mac/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
  if (appleMobile) return 'Open this page in Safari. Tap Share, choose Add to Home Screen, then tap Add.';
  if (/Android/i.test(navigator.userAgent)) return 'Open this page in Chrome. Tap the ⋮ menu and choose Install app or Add to Home screen.';
  return 'Open this page in Chrome or Edge. Use the install icon in the address bar or choose Install app from the browser menu.';
}
