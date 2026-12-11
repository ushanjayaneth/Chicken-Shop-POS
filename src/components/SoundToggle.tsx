import {useSyncExternalStore} from 'react';
import {Volume2, VolumeX} from 'lucide-react';
import {setSoundEnabled, soundEnabled, subscribeToSound} from '../lib/sound';

export function SoundToggle() {
  const on = useSyncExternalStore(subscribeToSound, soundEnabled);
  return <button type="button" className="nav-item sound-toggle" aria-pressed={on} title="Sound effects" onClick={() => setSoundEnabled(!on)}>
    {on ? <Volume2 size={17}/> : <VolumeX size={17}/>}<span>{on ? 'Sounds on' : 'Sounds off'}</span>
  </button>;
}
