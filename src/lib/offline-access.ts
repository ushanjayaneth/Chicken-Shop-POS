import {randomId, timeoutSignal} from './browser-compat';
import {offlineAccessDuration} from '../../shared/offline-access';
import {demoMode} from './demo-mode';

type AccessRecord = {deadline: number; lastSeen: number};
type AccessState = {locked: boolean; checking: boolean; online: boolean};

const accessKey = 'retail-offline-access-v1';
const publicOrigin = 'https://rmc-pos.vercel.app';
const minute = 60_000;
const clockTolerance = 5 * minute;
const checkInterval = 15 * minute;
const allowed: AccessState = {locked: false, checking: false, online: true};
const invalidRecord: AccessRecord = {deadline: 0, lastSeen: 0};
const listeners = new Set<() => void>();
let record = demoMode ? invalidRecord : readRecord(true);
let state: AccessState = demoMode ? allowed : {locked: hasExpired(), checking: false, online: navigator.onLine};
let verification: Promise<boolean> | undefined;
let timer: number | undefined;
let lastAttempt = -Infinity;

function readRecord(allowFirstUse: boolean): AccessRecord {
  try {
    const saved = localStorage.getItem(accessKey);
    if (saved === null && allowFirstUse) {
      // Give existing installations one offline window when this policy first ships.
      const now = Date.now();
      const firstUse = {deadline: now + offlineAccessDuration, lastSeen: now};
      localStorage.setItem(accessKey, JSON.stringify(firstUse));
      return firstUse;
    }
    if (saved !== null) {
      const value: Partial<AccessRecord> | null = JSON.parse(saved);
      if (value && typeof value.deadline === 'number' && Number.isFinite(value.deadline) &&
          typeof value.lastSeen === 'number' && Number.isFinite(value.lastSeen)) {
        return {deadline: value.deadline, lastSeen: value.lastSeen};
      }
    }
  } catch {
    // Private browsing or strict privacy policies can throw on localStorage;
    // avoid locking out first boot in memory while background verification runs.
    if (allowFirstUse) {
      const now = Date.now();
      return {deadline: now + offlineAccessDuration, lastSeen: now};
    }
  }
  return invalidRecord;
}

function saveRecord(next: AccessRecord) {
  record = next;
  try { localStorage.setItem(accessKey, JSON.stringify(next)); } catch { /* Keep the verified session in memory. */ }
}

function hasExpired(now = Date.now()) {
  return now >= record.deadline || now + clockTolerance < record.lastSeen;
}

function update(next: AccessState) {
  if (state.locked === next.locked && state.checking === next.checking && state.online === next.online) return;
  state = next;
  listeners.forEach(listener => listener());
}

export function getOfflineAccess(): AccessState {
  return state;
}

export function offlineAccessAllowed(): boolean {
  if (demoMode) return true;
  const now = Date.now();
  const locked = hasExpired(now);
  if (locked && record.deadline !== 0) {
    saveRecord({deadline: 0, lastSeen: Math.max(now, record.lastSeen)});
  } else if (!locked && now - record.lastSeen >= minute) {
    saveRecord({...record, lastSeen: now});
  }
  update({...state, locked, online: navigator.onLine});
  return !locked;
}

async function checkEndpoint(origin: string, nonce: string): Promise<number> {
  const url = new URL('/api/offline-access', origin);
  url.searchParams.set('nonce', nonce);
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : undefined;
  const timeout = controller ? window.setTimeout(() => controller.abort(), 5000) : undefined;
  try {
    const response = await fetch(url, {cache: 'no-store', credentials: 'omit', ...(controller ? {signal: controller.signal} : {})});
    if (!response.ok) throw new Error('Verification endpoint unavailable');
    const {nonce: echoedNonce, checkedAt, expiresAt} = await response.json();
    if (echoedNonce !== nonce || !Number.isSafeInteger(checkedAt) || !Number.isSafeInteger(expiresAt) ||
        expiresAt - checkedAt !== offlineAccessDuration) {
      throw new Error('Invalid verification response');
    }
    return expiresAt - checkedAt;
  } finally {
    if (timeout !== undefined) window.clearTimeout(timeout);
  }
}

export function verifyOfflineAccess(): Promise<boolean> {
  if (demoMode) return Promise.resolve(true);
  offlineAccessAllowed();
  if (verification) return verification;
  if (!navigator.onLine) return Promise.resolve(false);
  lastAttempt = performance.now();
  update({...state, checking: true});
  verification = (async () => {
    try {
      const nonce = typeof globalThis.crypto?.getRandomValues === 'function'
        ? Array.from(crypto.getRandomValues(new Uint8Array(16)), byte => byte.toString(16).padStart(2, '0')).join('')
        : randomId().replace(/[^a-f0-9]/gi, '').padEnd(32, '0').slice(0, 32);
      const duration = await checkEndpoint(location.origin, nonce).catch(error => {
        if (location.origin === publicOrigin) throw error;
        return checkEndpoint(publicOrigin, nonce);
      });
      const now = Date.now();
      saveRecord({deadline: now + duration, lastSeen: now});
      return true;
    } catch {
      return false;
    } finally {
      verification = undefined;
      update({locked: hasExpired(), checking: false, online: navigator.onLine});
      if (listeners.size) schedule();
    }
  })();
  return verification;
}

function checkIfDue() {
  offlineAccessAllowed();
  if (performance.now() - lastAttempt >= (state.locked ? minute : checkInterval)) void verifyOfflineAccess();
  schedule();
}

function schedule() {
  window.clearTimeout(timer);
  const delay = state.locked ? minute : Math.min(minute, Math.max(1, record.deadline - Date.now()));
  timer = window.setTimeout(checkIfDue, delay);
}

function onOnline() {
  void verifyOfflineAccess();
}

function onStorage(event: StorageEvent) {
  if (event.key !== accessKey && event.key !== null) return;
  record = readRecord(false);
  checkIfDue();
}

export function subscribeOfflineAccess(listener: () => void): () => void {
  if (demoMode) return () => {};
  listeners.add(listener);
  if (listeners.size === 1) {
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', checkIfDue);
    window.addEventListener('focus', checkIfDue);
    window.addEventListener('pageshow', checkIfDue);
    window.addEventListener('storage', onStorage);
    document.addEventListener('visibilitychange', checkIfDue);
    checkIfDue();
  }
  return () => {
    listeners.delete(listener);
    if (listeners.size) return;
    window.removeEventListener('online', onOnline);
    window.removeEventListener('offline', checkIfDue);
    window.removeEventListener('focus', checkIfDue);
    window.removeEventListener('pageshow', checkIfDue);
    window.removeEventListener('storage', onStorage);
    document.removeEventListener('visibilitychange', checkIfDue);
    window.clearTimeout(timer);
  };
}
