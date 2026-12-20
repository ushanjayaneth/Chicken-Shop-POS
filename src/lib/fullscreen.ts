type FullscreenDocument = Document & {
  webkitFullscreenEnabled?: boolean;
  webkitFullscreenElement?: Element | null;
  webkitExitFullscreen?: () => void | Promise<void>;
};

type FullscreenElement = HTMLElement & {
  webkitRequestFullscreen?: () => void | Promise<void>;
};

const fittedFullscreenChange = 'pos:fitted-fullscreen-change';

export function isFullscreen(): boolean {
  const doc: FullscreenDocument = document;
  return Boolean(doc.fullscreenElement || doc.webkitFullscreenElement || doc.documentElement.dataset.fullscreen === 'fitted');
}

export function subscribeFullscreen(listener: () => void): () => void {
  document.addEventListener('fullscreenchange', listener);
  document.addEventListener('webkitfullscreenchange', listener);
  document.addEventListener(fittedFullscreenChange, listener);
  return () => {
    document.removeEventListener('fullscreenchange', listener);
    document.removeEventListener('webkitfullscreenchange', listener);
    document.removeEventListener(fittedFullscreenChange, listener);
  };
}

export async function toggleFullscreen(): Promise<void> {
  const doc: FullscreenDocument = document;
  const root: FullscreenElement = doc.documentElement;
  if (doc.fullscreenElement) return doc.exitFullscreen();
  if (doc.webkitFullscreenElement && doc.webkitExitFullscreen) return doc.webkitExitFullscreen();
  if (root.dataset.fullscreen === 'fitted') {
    delete root.dataset.fullscreen;
  } else {
    try {
      if (doc.fullscreenEnabled && typeof root.requestFullscreen === 'function') {
        return await root.requestFullscreen();
      }
      if (doc.webkitFullscreenEnabled && root.webkitRequestFullscreen && doc.webkitExitFullscreen) {
        return await root.webkitRequestFullscreen();
      }
    } catch {
      // The browser can also reject native fullscreen in an embedded view.
    }
    root.dataset.fullscreen = 'fitted';
  }
  doc.dispatchEvent(new Event(fittedFullscreenChange));
}
