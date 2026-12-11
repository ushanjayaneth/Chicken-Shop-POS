const readyScreen = '#root .login-page, #root .app, #root .boot-error, #ccLogin:not([hidden]), #ccWorkspace:not([hidden])';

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

async function showFormaOpening() {
  const loader = document.getElementById('ld');
  const logo = loader?.querySelector<HTMLImageElement>('.forma-base');
  if (!loader || !logo) return;
  const delay = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const ready = waitForWorkspace();
  await Promise.race([logo.decode().catch(() => {}), delay(240)]);
  loader.classList.add('opening');
  await Promise.all([ready, delay(reduced ? 160 : 1780)]);
  document.dispatchEvent(new Event('forma-opening-done'));
  loader.classList.add('out');
  await delay(reduced ? 0 : 420);
  loader.remove();
}

void showFormaOpening();
