import {Maximize, Minimize} from 'lucide-react';
import {useSyncExternalStore} from 'react';
import {isFullscreen, subscribeFullscreen, toggleFullscreen} from '../lib/fullscreen';

export function FullscreenToggle({onError}: {onError: () => void}) {
  const fullscreen = useSyncExternalStore(subscribeFullscreen, isFullscreen, () => false);

  const label = fullscreen ? 'Exit full screen' : 'Enter full screen';
  const Icon = fullscreen ? Minimize : Maximize;
  return <button type="button" className="icon-button fullscreen-toggle" aria-label={label} title={label}
    onClick={() => void toggleFullscreen().catch(onError)}>
    <Icon size={17} aria-hidden="true" />
  </button>;
}
