import {installSoundRecovery, play, prepareSound, soundEnabled} from './lib/sound';

const readyScreen = '#root .login-page, #root .app, #root .boot-error, #ccLogin:not([hidden]), #ccWorkspace:not([hidden]), .offline-access-screen:not([hidden])';

function waitForWorkspace() {
  if (document.querySelector(readyScreen)) return Promise.resolve();
  return new Promise<void>(resolve => {
    function finish() {
      observer.disconnect();
      clearTimeout(timeout);
      resolve();
    }
    const observer = new MutationObserver(() => {
      if (document.querySelector(readyScreen)) finish();
    });
    const timeout = window.setTimeout(finish, 12000);
    observer.observe(document.body, {subtree:true, childList:true, attributes:true, attributeFilter:['hidden']});
  });
}

function playOpeningSound(loader: HTMLElement, onTap: () => void) {
  const hint = loader.querySelector<HTMLButtonElement>('#ldh');
  if (!hint || !soundEnabled() || !('AudioContext' in window || 'webkitAudioContext' in window)) return;
  let ctx: AudioContext | undefined;
  let finished = false;
  const stop = () => {
    finished = true;
    hint.hidden = true;
    ctx?.removeEventListener('statechange', start);
    loader.removeEventListener('touchend', activate);
    loader.removeEventListener('click', activate);
    document.removeEventListener('visibilitychange', activate);
  };
  const start = () => {
    if (finished || document.hidden || ctx?.state !== 'running') return;
    stop();
    play('intro');
  };
  const activate = (event?: Event) => {
    if (finished || document.hidden) return;
    if (event?.type === 'touchend' || event?.type === 'click') onTap();
    const current = prepareSound();
    if (current !== ctx) {
      ctx?.removeEventListener('statechange', start);
      ctx = current;
      ctx?.addEventListener('statechange', start);
    }
    hint.hidden = ctx?.state === 'running';
    start();
  };
  loader.addEventListener('touchend', activate, {passive:true});
  loader.addEventListener('click', activate);
  document.addEventListener('visibilitychange', activate);
  activate();
  return stop;
}

async function showFormaOpening() {
  const loader = document.getElementById('ld');
  if (!loader) return;
  const delay = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const ready = waitForWorkspace();
  loader.classList.add('opening');
  let tappedAt = 0;
  const stopListening = playOpeningSound(loader, () => { tappedAt ||= performance.now(); });
  const needsTap = loader.querySelector('#ldh:not([hidden])');
  await Promise.all([ready, delay(reduced && !needsTap ? 160 : 1850)]);
  // Even a tap near the end of the animation gets a chance to start audio.
  if (tappedAt) {
    const remaining = 900 - (performance.now() - tappedAt);
    if (remaining > 0) await delay(remaining);
  }
  stopListening?.();
  document.dispatchEvent(new Event('forma-opening-done'));
  loader.classList.add('out');
  await delay(reduced ? 0 : 480);
  loader.remove();
}

installSoundRecovery();
void showFormaOpening();
