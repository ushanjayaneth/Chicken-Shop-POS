import {assertMediaPayload,mediaIdFromReference,type MediaRecord} from '../../shared/media';
import {cloudRequest} from './cloud-sync';
import {getCloudOfflineReplica} from './cloud-offline';
import {timeoutSignal} from './browser-compat';

const loading = new Map<string,Promise<MediaRecord | null>>();
let active = 0;
const waiters: Array<() => void> = [];

// Keep large catalogues from starting dozens of parallel downloads on a phone.
async function load(source:string,id:string) {
  const replica = getCloudOfflineReplica(source);
  const existing = await replica.db.records.get(['media',id]);
  if (existing) return existing.value as MediaRecord;
  if (!navigator.onLine) return null;
  if (active >= 3) await new Promise<void>(resolve => waiters.push(resolve));
  else active++;
  try {
    if (!navigator.onLine || !await replica.session()) return null;
    const {media} = await cloudRequest<{media:MediaRecord}>(
      'media&sourceId='+encodeURIComponent(source)+'&id='+encodeURIComponent(id),undefined,
      {signal:timeoutSignal(20000),cache:'no-store'},
    );
    if (media.id !== id) throw new Error('Product photo mismatch.');
    assertMediaPayload(media);
    try {
      await replica.cacheMedia(media);
    } catch (error) {
      // A full browser cache must not hide a valid online photo.
      if ((error as {name?:string}).name !== 'QuotaExceededError') throw error;
    }
    return media;
  } finally {
    const next = waiters.shift();
    if (next) next();
    else active--;
  }
}

export function cloudPhoto(source:string,id:string) {
  const key = source+':'+id;
  let task = loading.get(key);
  if (!task) {
    task = load(source,id).finally(() => loading.delete(key));
    loading.set(key,task);
  }
  return task;
}

// Fetch missing photos even when their products are on another category page.
// Photo failure is independent of billing and never blocks a snapshot refresh.
export async function cacheProductPhotos(source:string, menu: {image:string}[]) {
  if (typeof window === 'undefined' || !navigator.onLine) return;
  const ids = new Set(menu.map(item => mediaIdFromReference(item.image || '')).filter((id):id is string => !!id));
  if (!ids.size) return;
  const table = getCloudOfflineReplica(source).db.records;
  for (const key of await table.where('kind').equals('media').primaryKeys()) ids.delete(key[1]);
  for (const id of ids) {
    if (!navigator.onLine) return;
    await cloudPhoto(source,id).catch(() => null);
  }
}
