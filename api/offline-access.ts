import type {IncomingMessage, ServerResponse} from 'node:http';
import {offlineAccessVerification} from '../shared/offline-access.js';
import {serveWebHandler} from '../server/http-function.js';

const headers = {'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-store, max-age=0'};

export default function verify(request: IncomingMessage, response: ServerResponse) {
  return serveWebHandler(async incoming => {
    if (incoming.method !== 'GET') return new Response(null, {status: 405, headers: {...headers, Allow: 'GET'}});
    const nonce = new URL(incoming.url).searchParams.get('nonce');
    if (!nonce || !/^[a-f0-9]{32}$/.test(nonce)) return new Response(null, {status: 400, headers});
    return Response.json(offlineAccessVerification(nonce), {headers});
  }, request, response);
}
