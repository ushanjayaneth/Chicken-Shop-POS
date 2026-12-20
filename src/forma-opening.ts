import {play, soundEnabled, soundReady} from './lib/sound';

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

async function playOpeningSound(loader: HTMLElement) {
  const hint = loader.querySelector<HTMLButtonElement>('#ldh');
  const audioAvailable = window.AudioContext || (window as Window & {webkitAudioContext?: typeof AudioContext}).webkitAudioContext;
  if (!hint || !audioAvailable || !soundEnabled()) return;
  const ready = navigator.userActivation?.hasBeenActive && await soundReady();
  if (loader.classList.contains('out') || !soundEnabled()) return;
  if (ready) {
    play('intro');
    return;
  }
  hint.hidden = false;
  const activate = () => {
    if (hint.hidden) return;
    hint.hidden = true;
    play('intro');
  };
  loader.addEventListener('click', activate, {once: true});
}

async function showFormaOpening() {
  const loader = document.getElementById('ld');
  if (!loader) return;
  const delay = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const ready = waitForWorkspace();
  loader.classList.add('opening');
  void playOpeningSound(loader);
  await Promise.all([ready, delay(reduced ? 160 : 1850)]);
  document.dispatchEvent(new Event('forma-opening-done'));
  loader.classList.add('out');
  await delay(reduced ? 0 : 480);
  loader.remove();
}

void showFormaOpening();
