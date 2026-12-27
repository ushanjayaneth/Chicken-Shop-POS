import assert from 'node:assert/strict';
import test from 'node:test';
import { createAiHandler } from '../server/ai.js';

test('AI handler returns 503 when GEMINI_API_KEY is missing', async () => {
  const handler = createAiHandler({});
  const response = await handler(
    new Request('https://pos.test/api/ai', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ workspace: 'coconut', message: 'hello' }),
    }),
  );
  assert.equal(response.status, 503);
  const body = (await response.json()) as { error?: string };
  assert.match(body.error || '', /GEMINI_API_KEY/);
});

test('AI handler rejects invalid payloads with 400 and GET with 405', async () => {
  const handler = createAiHandler({ GEMINI_API_KEY: 'dummy-key' });
  const getResp = await handler(new Request('https://pos.test/api/ai', { method: 'GET' }));
  assert.equal(getResp.status, 405);

  const badResp = await handler(
    new Request('https://pos.test/api/ai', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ workspace: 'invalid', message: '' }),
    }),
  );
  assert.equal(badResp.status, 400);
});
