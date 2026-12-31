import Dexie from 'dexie';

// Only the retired workspace IDs are eligible. Never enumerate and clear the
// origin, run a cloud reset, or delete the currently configured database.
const retiredDatabases = [
  'retail-pos-cloud-shop-live-2',
  'chicken-house-coconut-live-2',
  'chicken-house-demo-shop-v2',
  'chicken-house-demo-coconut-v2',
  'chicken-house-demo-drafts-v2',
];
const completed = 'chicken-house:retired-v2-removed';

export async function retirePreviousStorage() {
  try {
    if (localStorage.getItem(completed) === '1') return;
    const names = await Dexie.getDatabaseNames();
    const stale = retiredDatabases.filter(name => names.includes(name));
    await Promise.all(stale.map(name => Dexie.delete(name)));
    if (names.includes('demo-mart-device')) {
      const drafts = new Dexie('demo-mart-device');
      try {
        await drafts.open();
        for (const key of ['snapshots','drafts']) {
          if (drafts.tables.some(t => t.name === key))
            await drafts.table(key).where('id').startsWith('cloud:shop-live-2:').delete();
        }
      } finally { drafts.close(); }
    }
    for (const key of Object.keys(localStorage)) {
      if (key.startsWith('chicken-demo:') || key === 'demo-mart-local-session:chicken-house-demo-shop-v2' ||
          key === 'retail-cloud-branch:shop-live-2' || key === 'retail-cloud-lock:shop-live-2') {
        localStorage.removeItem(key);
      }
    }
    localStorage.setItem(completed, '1');
  } catch {
    // The previous IDs remain isolated when storage access is restricted.
  }
}
