import assert from 'node:assert/strict';
import {once} from 'node:events';
import {createServer} from 'node:http';
import test from 'node:test';
import verify from '../api/offline-access';
import {offlineAccessDuration} from '../shared/offline-access';

test('the online access endpoint returns an uncached 35-day verification for the supplied challenge', async () => {
  const server = createServer((request, response) => void verify(request, response));
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  const url = `http://127.0.0.1:${address.port}/api/offline-access`;
  try {
    const nonce = '18aa8edf7b5ce3a753d0431a2f67be12';
    const before = Date.now();
    const response = await fetch(`${url}?nonce=${nonce}`);
    assert.equal(response.status, 200);
    assert.match(response.headers.get('cache-control') ?? '', /no-store/);
    assert.equal(response.headers.get('access-control-allow-origin'), '*');
    const verification = await response.json() as {nonce: string; checkedAt: number; expiresAt: number};
    assert.equal(verification.nonce, nonce);
    assert.ok(verification.checkedAt >= before && verification.checkedAt <= Date.now());
    assert.equal(verification.expiresAt - verification.checkedAt, offlineAccessDuration);
    assert.equal((await fetch(`${url}?nonce=invalid`)).status, 400);
    assert.equal((await fetch(url, {method: 'POST'})).status, 405);
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  }
});
