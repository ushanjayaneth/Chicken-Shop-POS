import React from 'react';
import ReactDOM from 'react-dom/client';
import '@fontsource-variable/inter';
import App from './App';
import {OfflineAccessGate} from './components/OfflineAccessGate';
import {initializeShopTheme} from './components/ShopThemeToggle';
import {demoMode} from './lib/demo-mode';
import {retiredShopSources} from '../shared/chicken-live-generation';
import {retirePreviousStorage} from './lib/handover';
import './styles/base.css';
import './styles/pos.css';
import './styles/management.css';
import './styles/responsive.css';
import './styles/retail.css';
import './styles/polish.css';
import './styles/shop-theme.css';
import './styles/offline-access.css';

// Ignore old installed-app bookmarks even when the user opens them offline.
const url = new URL(location.href);
if (!demoMode && retiredShopSources.includes(url.searchParams.get('shared') ?? '')) {
  url.searchParams.delete('shared');
  history.replaceState(history.state, '', url);
}
try {
  if (!demoMode && retiredShopSources.includes(localStorage.getItem('retail-cloud-preferred-source') ?? '')) {
    localStorage.removeItem('retail-cloud-preferred-source');
  }
} catch { /* Private browsing may disable storage. */ }
void retirePreviousStorage();

initializeShopTheme();
ReactDOM.createRoot(document.getElementById('root')!).render(<React.StrictMode><OfflineAccessGate><App/></OfflineAccessGate></React.StrictMode>);
