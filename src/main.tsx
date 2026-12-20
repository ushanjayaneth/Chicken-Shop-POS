import React from 'react';
import ReactDOM from 'react-dom/client';
import '@fontsource-variable/inter';
import App from './App';
import {OfflineAccessGate} from './components/OfflineAccessGate';
import {initializeShopTheme} from './components/ShopThemeToggle';
import {demoMode} from './lib/demo-mode';
import './styles/base.css';
import './styles/pos.css';
import './styles/management.css';
import './styles/responsive.css';
import './styles/retail.css';
import './styles/polish.css';
import './styles/shop-theme.css';
import './styles/offline-access.css';

// The retired live source can still exist in offline storage and old bookmarks.
// Keep that storage intact, but route the normal entry through the new PIN flow.
const staleSource = 'main-store';
const url = new URL(location.href);
if (!demoMode && url.searchParams.get('shared') === staleSource) {
  url.searchParams.delete('shared');
  history.replaceState(history.state, '', url);
}
try {
  if (!demoMode && localStorage.getItem('retail-cloud-preferred-source') === staleSource) {
    localStorage.removeItem('retail-cloud-preferred-source');
  }
} catch { /* Private browsing may disable storage. */ }

initializeShopTheme();
ReactDOM.createRoot(document.getElementById('root')!).render(<React.StrictMode><OfflineAccessGate><App/></OfflineAccessGate></React.StrictMode>);
