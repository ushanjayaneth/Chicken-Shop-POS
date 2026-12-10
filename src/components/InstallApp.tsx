import {useState, useSyncExternalStore} from 'react';
import {Check, Download, Smartphone} from 'lucide-react';
import {Modal} from './ui';

import {installInstructions, isAppInstalled, requestAppInstall, subscribeToAppInstall} from '../lib/app-install';

export function InstallAppButton({className = 'button button-small'}: {className?: string} = {}) {
  const installed = useSyncExternalStore(subscribeToAppInstall, isAppInstalled);
  const [instructions, setInstructions] = useState(false);
  const [busy, setBusy] = useState(false);

  async function install() {
    setBusy(true);
    try {
      if (await requestAppInstall() === 'instructions') setInstructions(true);
    } finally {
      setBusy(false);
    }
  }

  if (installed) return null;
  return <>
    <button type="button" className={className} title="Install app" aria-label="Install app" disabled={busy} onClick={() => void install()}>
      <Download size={15} /><span>{busy ? 'Installing…' : 'Install app'}</span>
    </button>
    {instructions && <Modal title="Install app" subtitle={installInstructions()} onClose={() => setInstructions(false)}>
      <div className="form-actions"><button type="button" className="button button-primary" onClick={() => setInstructions(false)}>Done</button></div>
    </Modal>}
  </>;
}

export function AppInstallSettings() {
  const installed = useSyncExternalStore(subscribeToAppInstall, isAppInstalled);
  return <div className="storage-install">
    <Smartphone size={20} />
    <div>
      <strong>{installed ? 'App installed' : 'Install on this device'}</strong>
      <p>{installed ? 'Open Chicken House POS from your Home Screen or app list.' : 'Add Chicken House POS to your Home Screen or app list.'}</p>
    </div>
    {installed ? <Check size={18} className="storage-positive" /> : <InstallAppButton />}
  </div>;
}
