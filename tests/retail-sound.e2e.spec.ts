import {expect, test} from '@playwright/test';

test.use({viewport:{width:390,height:844},isMobile:true,hasTouch:true});

declare global {
  interface Window {
    soundProbe: {tones:number; interrupt:()=>void};
    openingPeak: number;
  }
}

// Windows WebKit lacks Web Audio. Simulate the iOS policy and lifecycle here,
// then measure real audio separately on browsers with Web Audio support.
function monitorAudio(blocked: boolean) {
  let state = blocked ? 'suspended' : 'running';
  let tapped = false;
  window.addEventListener('touchend',()=>{tapped=true;},true);
  window.addEventListener('click',()=>{tapped=true;},true);
  const probe = window.soundProbe = {tones:0,interrupt:()=>{state='interrupted';}};
  const param={setValueAtTime(){},exponentialRampToValueAtTime(){}};
  const node=()=>({frequency:param,gain:param,Q:{},connect(){},start(){},stop(){}});
  window.AudioContext = class extends EventTarget {
    get state() {return state;}
    currentTime=0;
    sampleRate=44100;
    createGain=node;
    createDynamicsCompressor=node;
    createBiquadFilter=node;
    createBufferSource=node;
    createBuffer() {return {getChannelData:()=>new Float32Array(44100)};}
    createOscillator() {probe.tones++;return node();}
    async close() {}
    async resume() {
      if (!tapped) throw new DOMException('Tap required','NotAllowedError');
      await new Promise(done=>setTimeout(done,300));
      state='running';
      this.dispatchEvent(new Event('statechange'));
    }
  } as unknown as typeof AudioContext;
}

for (const url of ['/?demo=1','/coconut.html?demo=1']) {
  test('Forma plays once after a tap and recovers slow interrupted audio on '+url,async({page})=>{
    await page.addInitScript(monitorAudio,true);
    await page.goto(url,{waitUntil:'domcontentloaded'});
    const hint=page.locator('#ldh');
    await expect(hint).toBeVisible();
    await expect(hint).toHaveCSS('opacity','1');
    const tones=()=>page.evaluate(()=>window.soundProbe.tones);
    expect(await tones()).toBe(0);
    await hint.tap();
    await expect.poll(tones).toBeGreaterThan(0);
    const intro=await tones();
    await expect(page.locator('#ld')).toHaveCount(0);
    expect(await tones()).toBe(intro);
    await page.evaluate(()=>window.soundProbe.interrupt());
    await page.getByRole('button',{name:'Add product',exact:true}).tap();
    await expect.poll(tones).toBeGreaterThan(intro);
  });
}

test('Forma starts automatically where permitted and respects muted preferences',async({page})=>{
  await page.addInitScript(monitorAudio,false);
  await page.goto('/coconut.html?demo=1');
  await expect(page.locator('#ld')).toHaveCount(0);
  await expect.poll(()=>page.evaluate(()=>window.soundProbe.tones)).toBeGreaterThan(0);
  await page.evaluate(()=>document.getElementById('sb')!.click());
  await expect(page.locator('#sb')).toHaveAttribute('aria-pressed','false');
  await page.reload();
  await expect(page.locator('#ld')).toHaveCount(0);
  expect(await page.evaluate(()=>window.soundProbe.tones)).toBe(0);
  await page.evaluate(()=>document.getElementById('sb')!.click());
  await expect.poll(()=>page.evaluate(()=>window.soundProbe.tones)).toBeGreaterThan(0);
});

test('the opening produces a non-silent signal at the audio output',async({page})=>{
  test.skip(!await page.evaluate(()=>!!window.AudioContext),'Native Web Audio is unavailable on this platform');
  await page.addInitScript(()=>{
    window.openingPeak = 0;
    const create = AudioContext.prototype.createDynamicsCompressor;
    AudioContext.prototype.createDynamicsCompressor = function() {
      const compressor = create.call(this);
      const analyser = this.createAnalyser();
      compressor.connect(analyser);
      const samples = new Float32Array(analyser.fftSize);
      const measure = () => {
        analyser.getFloatTimeDomainData(samples);
        window.openingPeak = Math.max(window.openingPeak, ...samples);
        if (window.openingPeak < 0.001 && document.getElementById('ld')) requestAnimationFrame(measure);
      };
      requestAnimationFrame(measure);
      return compressor;
    };
  });
  await page.goto('/coconut.html?demo=1',{waitUntil:'domcontentloaded'});
  if (await page.locator('#ldh').isVisible()) await page.touchscreen.tap(170,340);
  await expect.poll(()=>page.evaluate(()=>window.openingPeak)).toBeGreaterThan(0.001);
});
