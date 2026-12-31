import {chickenShop} from '../shared/chicken-shop.js';
import {applyCoconutCommand, coconutSnapshot, publicSnapshot, validateCommand, type CoconutSnapshot} from '../shared/coconut/workspace.mjs';
import {readFirebase} from './firebase-rest.js';
import {createMonitorHandler, type MonitorOptions} from './monitor/handler.js';
import {coconutGeneration,coconutWorkspacePath} from '../shared/chicken-live-generation.js';
import {brandResponse, publicBrand} from './coconut-brand.js';

const settings = {shopName: chickenShop.name, currency: 'Rs.', address: chickenShop.address, phone: chickenShop.phone};

export function createCoconutHandler(options: MonitorOptions = {}) {
  const env = options.env ?? process.env;
  const auth = createMonitorHandler({
    store: options.store,
    cookieName: 'chicken-coconut',
    env: {
      FIREBASE_DATABASE_URL: env.FIREBASE_DATABASE_URL,
      FIREBASE_SERVICE_ACCOUNT_JSON: env.FIREBASE_SERVICE_ACCOUNT_JSON,
      CLOUD_TENANT_ID: 'chicken-coconut-auth',
      CLOUD_POS_PIN_HASH: env.COCONUT_POS_PIN_HASH,
      CLOUD_SESSION_SECRET: env.CLOUD_SESSION_SECRET,
    },
  });
  return async (request: Request) => {
    const url = new URL(request.url);
    const action = url.searchParams.get('action') ?? 'status';
    const reply = (value: unknown, status = 200) => Response.json(value, {
      status, headers: {'Cache-Control': 'no-store, private', 'X-Content-Type-Options': 'nosniff'},
    });
    try {
      if (request.method === 'GET' && ['manifest','logo','icon'].includes(action)) {
        return await brandResponse(action,env);
      }
      if (['status', 'pos-session', 'pos-login', 'pos-logout'].includes(action)) return auth(request);
      if (action !== 'snapshot' || !['GET', 'POST'].includes(request.method)) return reply({error:'Unknown coconut operation.'}, 404);
      const sessionUrl = new URL(url);
      sessionUrl.searchParams.set('action', 'pos-session');
      const session = await auth(new Request(sessionUrl, {headers: request.headers}));
      if (!session.ok) return session;
      if (!(await session.json()).authenticated) return reply({error:'Enter the Coconut PIN to sync this workspace.'}, 401);
      if (url.searchParams.get('generation') !== coconutGeneration) {
        return reply({error:'This Coconut workspace has been reset. Close this tab and reopen the app to continue.'},409);
      }
      const mutate = request.method === 'POST';
      if (mutate && request.headers.get('origin') !== url.origin) return reply({error:'Request origin is invalid.'},403);
      const command: unknown = mutate ? await request.json().catch(() => null) : null;
      if (mutate) {
        try { validateCommand(command); }
        catch (error) { return reply({error: (error as Error).message}, 400); }
      }
      for (let attempt = 0; attempt < 5; attempt++) {
        const response = await readFirebase(env, coconutWorkspacePath, {headers: {'X-Firebase-ETag':'true'}});
        if (!response.ok) throw new Error('Workspace read failed.');
        const stored = await response.json() as {json: string} | null;
        const snapshot: CoconutSnapshot = stored ? JSON.parse(stored.json) : {
          ...coconutSnapshot({}, settings), retail:{catalogInitialized:true},
        };
        if (!mutate) return reply(publicSnapshot(snapshot));
        validateCommand(command);
        const next = applyCoconutCommand(snapshot, command);
        if (next.replayed) return reply(publicSnapshot(snapshot));
        let branding;
        try { branding = publicBrand(next.snapshot); }
        catch { return reply({error:'Choose a valid workspace logo and app icon.'},400); }
        const etag = response.headers.get('etag');
        if (!etag) throw new Error('Missing workspace version.');
        const write = await readFirebase(env, coconutWorkspacePath, {
          method: 'PUT', headers: {'If-Match': etag}, body: JSON.stringify({json: JSON.stringify(next.snapshot),branding}),
        });
        if (write.status === 412) continue;
        if (!write.ok) throw new Error('Workspace write failed.');
        return reply(publicSnapshot(next.snapshot));
      }
      return reply({error:'Cloud is busy. This device will retry the saved entry.'}, 503);
    } catch (error) {
      if ((error as {code?: string}).code === 'SYNC_CONFLICT') return reply({error:(error as Error).message},409);
      return reply({error:'Coconut cloud storage is unavailable. Saved entries stay on this device.'},502);
    }
  };
}
