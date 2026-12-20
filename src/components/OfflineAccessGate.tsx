import {LockKeyhole, RefreshCw} from 'lucide-react';
import {type ReactNode, useSyncExternalStore} from 'react';
import {getOfflineAccess, subscribeOfflineAccess, verifyOfflineAccess} from '../lib/offline-access';

export function OfflineAccessGate({children}: {children: ReactNode}) {
  const {locked, checking, online} = useSyncExternalStore(subscribeOfflineAccess, getOfflineAccess);
  if (!locked) return children;

  return <main className="offline-access-screen" aria-labelledby="offline-access-title">
    <section className="offline-access-card">
      <LockKeyhole size={26} aria-hidden="true" />
      <h1 id="offline-access-title">Workspace locked</h1>
      <p>This workspace needs an online check at least once every 35 days. Connect to the internet to unlock.</p>
      <p className="offline-access-status" role="status">{checking ? 'Checking connection…' : online ? 'Online verification required' : 'Offline'}</p>
      <button type="button" className="offline-access-retry" onClick={() => void verifyOfflineAccess()} disabled={checking}>
        <RefreshCw size={16} aria-hidden="true" /> Check connection
      </button>
    </section>
  </main>;
}
