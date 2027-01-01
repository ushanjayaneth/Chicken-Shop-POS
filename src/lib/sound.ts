// Interface sounds, synthesised with Web Audio: no files to download and they
// work offline. Sound is optional and must never block or break an action.
import {demoStorageKey} from './demo-mode';

const priority = {
  tap: 0, nav: 1, open: 1, close: 1, add: 2, remove: 2, success: 2, print: 2,
  cash: 3, error: 3, warn: 3, intro: 3,
} as const;
export type SoundName = keyof typeof priority;

const key = demoStorageKey('pol-snd');
const preferenceEvent = 'pos-sound';
let context: AudioContext | undefined;
let output: AudioNode | undefined;
let noiseBuffer: AudioBuffer | undefined;
let lastAt = -Infinity;
let lastPriority = 0;
let enabledInMemory: boolean | undefined;
let waiting: {name: SoundName; at: number} | undefined;

export function soundEnabled() {
  if (enabledInMemory !== undefined) return enabledInMemory;
  try { return localStorage.getItem(key) !== '0'; } catch { return true; }
}

export function setSoundEnabled(on: boolean) {
  try {
    localStorage.setItem(key, on ? '1' : '0');
    enabledInMemory = undefined;
  } catch { enabledInMemory = on; }
  if (!on) {
    waiting = undefined;
    lastAt = -Infinity;
    const previous = context;
    context = undefined;
    output = undefined;
    noiseBuffer = undefined;
    if (previous) void previous.close().catch(() => {});
  }
  window.dispatchEvent(new Event(preferenceEvent));
  if (on) play('success');
}

export function subscribeToSound(changed: () => void) {
  const storageChanged = (event: StorageEvent) => {
    if (event.key === key || event.key === null) changed();
  };
  window.addEventListener(preferenceEvent, changed);
  window.addEventListener('storage', storageChanged);
  return () => {
    window.removeEventListener(preferenceEvent, changed);
    window.removeEventListener('storage', storageChanged);
  };
}

function flushSound(ctx: AudioContext) {
  if (ctx !== context || ctx.state !== 'running' || !waiting) return;
  const requested = waiting;
  waiting = undefined;
  if (performance.now() - requested.at < 1500) play(requested.name);
}

function audio() {
  if (!context || context.state === 'closed') {
    const Context = window.AudioContext ?? (window as Window & {webkitAudioContext?: typeof AudioContext}).webkitAudioContext;
    if (!Context) return;
    const ctx = new Context();
    const master = ctx.createGain();
    const limiter = ctx.createDynamicsCompressor();
    master.gain.value = .9;
    master.connect(limiter);
    limiter.connect(ctx.destination);
    ctx.addEventListener('statechange', () => flushSound(ctx));
    context = ctx;
    noiseBuffer = undefined;
    output = master;
  }
  return context;
}

/** Call resume synchronously in the gesture, including after an iOS interruption. */
export function prepareSound() {
  try {
    if (!soundEnabled() || document.hidden) return;
    const ctx = audio();
    if (ctx && ctx.state !== 'running') void ctx.resume().then(() => flushSound(ctx)).catch(() => {});
    return ctx;
  } catch { return undefined; }
}

/** The shared entry point runs once per document, on both POS screens. */
export function installSoundRecovery() {
  const restore = () => {
    if (document.hidden) waiting = undefined;
    else if (context && context.state !== 'running') prepareSound();
  };
  document.addEventListener('visibilitychange', restore);
  window.addEventListener('pageshow', restore);
  // A touchscreen tap may never produce a click, e.g. when a control is redrawn.
  document.addEventListener('touchend', restore, {capture:true, passive:true});
  document.addEventListener('keydown', restore, {capture:true, passive:true});
}

function envelope(ctx: AudioContext, start: number, length: number, volume: number, attack: number) {
  const gain = ctx.createGain();
  gain.gain.setValueAtTime(.0001, start);
  gain.gain.exponentialRampToValueAtTime(volume, start + attack);
  gain.gain.exponentialRampToValueAtTime(.0001, start + length);
  gain.connect(output!);
  return gain;
}

function tone(frequency: number, delay: number, length: number, volume: number,
  options: {to?: number; type?: OscillatorType; attack?: number} = {}) {
  const ctx = context!;
  const start = ctx.currentTime + delay;
  const source = ctx.createOscillator();
  source.type = options.type ?? 'sine';
  source.frequency.setValueAtTime(frequency, start);
  if (options.to) source.frequency.exponentialRampToValueAtTime(options.to, start + length);
  const gain = envelope(ctx, start, length, volume, options.attack ?? .005);
  source.connect(gain);
  source.onended = () => {source.disconnect(); gain.disconnect();};
  source.start(start);
  source.stop(start + length + .02);
}

/** A soft glassy note: the fundamental plus a quiet, faster-fading overtone. */
function bell(frequency: number, delay: number, length: number, volume: number) {
  tone(frequency, delay, length, volume);
  tone(frequency * 2.76, delay, length * .35, volume * .18);
}

function noise(delay: number, length: number, from: number, to: number, volume: number) {
  const ctx = context!;
  if (!noiseBuffer) {
    noiseBuffer = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
    const samples = noiseBuffer.getChannelData(0);
    for (let i = 0; i < samples.length; i++) samples[i] = Math.random() * 2 - 1;
  }
  const start = ctx.currentTime + delay;
  const source = ctx.createBufferSource();
  const filter = ctx.createBiquadFilter();
  source.buffer = noiseBuffer;
  filter.type = 'bandpass';
  filter.Q.value = 1.2;
  filter.frequency.setValueAtTime(from, start);
  filter.frequency.exponentialRampToValueAtTime(to, start + length);
  const gain = envelope(ctx, start, length, volume, length * .3);
  source.connect(filter);
  filter.connect(gain);
  source.onended = () => {source.disconnect(); filter.disconnect(); gain.disconnect();};
  source.start(start);
  source.stop(start + length);
}

const sounds: Record<SoundName, () => void> = {
  tap: () => {tone(1250, 0, .045, .05, {to: 640}); noise(0, .018, 3800, 2600, .025);},
  nav: () => {bell(587, 0, .12, .055); bell(880, .045, .18, .05);},
  add: () => {tone(380, 0, .09, .11, {to: 920}); bell(1319, .06, .22, .055);},
  remove: () => {tone(620, 0, .11, .09, {to: 260});},
  success: () => {bell(784, 0, .22, .08); bell(1175, .09, .36, .075);},
  cash: () => {
    noise(0, .05, 5200, 3000, .09);
    bell(1568, .04, .16, .08); bell(2093, .11, .5, .08);
    [1047, 1319, 1568].forEach((note, i) => bell(note, .22 + i * .045, .6, .055));
  },
  print: () => {[0, .07, .14].forEach(at => noise(at, .05, 2200, 1500, .07)); bell(1175, .22, .3, .06);},
  error: () => {tone(233, 0, .14, .1, {type: 'triangle'}); tone(175, .13, .24, .1, {type: 'triangle'});},
  warn: () => {[659, 523, 392].forEach((note, i) => bell(note, i * .11, .26, .08));},
  open: () => {noise(0, .2, 500, 2800, .035); tone(440, 0, .13, .035, {to: 700});},
  close: () => {noise(0, .16, 2400, 420, .028); tone(560, 0, .11, .028, {to: 330});},
  // Timed to the opening logo: one note per block, then a chord for the name.
  intro: () => {
    [523, 587, 659, 784, 880, 1047].forEach((note, i) => bell(note, .18 + i * .075, .3, .05));
    noise(.5, .45, 600, 4200, .025);
    [523, 784, 1047, 1319].forEach((note, i) => bell(note, .82 + i * .035, 1.1, .05));
  },
};

export function play(name: SoundName) {
  if (!soundEnabled() || document.hidden) return;
  const now = performance.now();
  const rank = priority[name];
  // One action makes one sound: the most meaningful one wins.
  if ((now - lastAt < 150 && rank < lastPriority) || (now - lastAt < 45 && rank === lastPriority)) return;
  try {
    const ctx = prepareSound();
    if (!ctx) return;
    if (ctx.state !== 'running') {
      // Coalesce events during slow device startup. Never replay a backlog.
      if (!waiting || now - waiting.at >= 150 || rank >= priority[waiting.name]) waiting = {name, at:now};
      return;
    }
    waiting = undefined;
    lastAt = now;
    lastPriority = rank;
    sounds[name]();
  } catch { /* Audio feedback is optional. */ }
}

/** Click feedback for every control, unless the action plays something better. */
export function installUiSounds() {
  const listener = (event: MouseEvent) => {
    if (!(event.target instanceof Element)) return;
    const control = event.target.closest('button:not(:disabled), a.button, a.nav-item, summary');
    if (!control || control.id === 'ldh' || control.classList.contains('sound-toggle')) return;
    // Resume within the user gesture for browsers with strict audio policies.
    prepareSound();
    const navigation = control.matches('.nav-item:not([aria-current="page"])');
    setTimeout(() => play(navigation ? 'nav' : 'tap'), 0);
  };
  document.addEventListener('click', listener, {capture: true, passive: true});
  return () => document.removeEventListener('click', listener, {capture: true});
}
