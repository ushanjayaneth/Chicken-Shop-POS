import {Moon, Sun} from 'lucide-react';
import {useSyncExternalStore} from 'react';
import {demoStorageKey} from '../lib/demo-mode';

const preferenceKey = demoStorageKey('chicken-shop-theme');
const themeChanged = 'shop-theme-changed';
type ShopTheme = 'light' | 'dark';

function readStoredTheme(): ShopTheme {
  try {return localStorage.getItem(preferenceKey) === 'light' ? 'light' : 'dark';}
  catch {return 'dark';}
}

function renderTheme(theme: ShopTheme) {
  document.documentElement.dataset.theme = theme;
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', theme === 'light' ? '#fcf2f2' : '#100c0e');
}

export function initializeShopTheme() {
  renderTheme(readStoredTheme());
}

function subscribe(onChange: () => void) {
  const fromStorage = (event: StorageEvent) => {
    if (event.key !== preferenceKey && event.key !== null) return;
    renderTheme(readStoredTheme());
    onChange();
  };
  window.addEventListener('storage', fromStorage);
  window.addEventListener(themeChanged, onChange);
  return () => {
    window.removeEventListener('storage', fromStorage);
    window.removeEventListener(themeChanged, onChange);
  };
}

function currentTheme() {
  return document.documentElement.dataset.theme === 'light' ? 'light' : 'dark';
}

export function ShopThemeToggle({iconOnly = false}: {iconOnly?: boolean}) {
  const theme = useSyncExternalStore(subscribe, currentTheme);
  const next = theme === 'light' ? 'dark' : 'light';
  const text = next === 'light' ? 'Light mode' : 'Dark mode';
  const Icon = next === 'light' ? Sun : Moon;
  return <button type="button" className={iconOnly ? 'icon-button shop-theme-toggle' : 'button button-ghost shop-theme-toggle'}
    aria-label={`Switch to ${next} mode`} title={`Switch to ${next} mode`} onClick={() => {
      renderTheme(next);
      try {localStorage.setItem(preferenceKey, next);} catch {/* The theme is still available for this session. */}
      window.dispatchEvent(new Event(themeChanged));
    }}>
    <Icon size={17} aria-hidden="true" />
    {!iconOnly && text}
  </button>;
}
