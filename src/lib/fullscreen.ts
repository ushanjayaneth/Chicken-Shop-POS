type FullscreenDocument = Document & {
  webkitFullscreenEnabled?: boolean;
  webkitFullscreenElement?: Element | null;
  webkitExitFullscreen?: () => void | Promise<void>;
};

type FullscreenElement = HTMLElement & {
  webkitRequestFullscreen?: () => void | Promise<void>;
};

export function isFullscreenSupported(): boolean {
  if (typeof document === 'undefined') return false;
  const doc: FullscreenDocument = document;
  const root: FullscreenElement = doc.documentElement;
  return Boolean(
    (doc.fullscreenEnabled && typeof root.requestFullscreen === 'function' && typeof doc.exitFullscreen === 'function') ||
    (doc.webkitFullscreenEnabled && root.webkitRequestFullscreen && doc.webkitExitFullscreen),
  );
}

export function isFullscreen(): boolean {
  const doc: FullscreenDocument = document;
  return Boolean(doc.fullscreenElement || doc.webkitFullscreenElement);
}

export function subscribeFullscreen(listener: () => void): () => void {
  document.addEventListener('fullscreenchange', listener);
  document.addEventListener('webkitfullscreenchange', listener);
  return () => {
    document.removeEventListener('fullscreenchange', listener);
    document.removeEventListener('webkitfullscreenchange', listener);
  };
}

export async function toggleFullscreen(): Promise<void> {
  const doc: FullscreenDocument = document;
  const root: FullscreenElement = doc.documentElement;
  if (doc.fullscreenElement) await doc.exitFullscreen();
  else if (doc.webkitFullscreenElement && doc.webkitExitFullscreen) await doc.webkitExitFullscreen();
  else if (doc.fullscreenEnabled && typeof root.requestFullscreen === 'function') await root.requestFullscreen();
  else if (doc.webkitFullscreenEnabled && root.webkitRequestFullscreen) await root.webkitRequestFullscreen();
  else throw new Error('Full screen is unavailable.');
}
