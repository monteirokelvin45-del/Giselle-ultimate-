import test, { after, afterEach, before } from 'node:test';
import assert from 'node:assert/strict';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { requestJson } from '../src/api-client.js';

const server = setupServer();
const endpoint = 'https://giselle.test/api/v1/chat/completions';

before(() => server.listen({ onUnhandledRequest: 'error' }));
afterEach(() => server.resetHandlers());
after(() => server.close());

test('sends JSON and bearer auth through the real fetch boundary', async () => {
  let received;
  server.use(http.post(endpoint, async ({ request }) => {
    received = {
      authorization: request.headers.get('authorization'),
      contentType: request.headers.get('content-type'),
      body: await request.json(),
    };
    return HttpResponse.json({ choices: [{ message: { role: 'assistant', content: 'Resposta simulada.' } }] });
  }));

  const payload = { model: 'qwen-coder', messages: [{ role: 'user', content: 'Olá' }] };
  const result = await requestJson(endpoint, { method: 'POST', body: JSON.stringify(payload) }, 'test-session-token');

  assert.equal(received.authorization, 'Bearer test-session-token');
  assert.match(received.contentType, /application\/json/i);
  assert.deepEqual(received.body, payload);
  assert.equal(result.status, 200);
  assert.equal(result.data.choices[0].message.content, 'Resposta simulada.');
});

test('preserves the accepted 202 task response', async () => {
  server.use(http.post('https://giselle.test/api/v1/tasks', () => HttpResponse.json({ task_id: 'task-test' }, { status: 202 })));

  const result = await requestJson('https://giselle.test/api/v1/tasks', { method: 'POST', body: '{}' }, 'test-session-token');
  assert.equal(result.status, 202);
  assert.deepEqual(result.data, { task_id: 'task-test' });
});

test('throws typed errors with the server message for JSON and plain-text failures', async () => {
  server.use(
    http.post(endpoint, () => HttpResponse.json({ detail: { message: 'Gateway indisponível' } }, { status: 502 })),
    http.get('https://giselle.test/api/v1/browser/status', () => new HttpResponse('proxy offline', { status: 503, headers: { 'content-type': 'text/plain' } })),
  );

  await assert.rejects(requestJson(endpoint, { method: 'POST', body: '{}' }), (error) => {
    assert.equal(error.status, 502);
    assert.equal(error.message, 'Gateway indisponível');
    return true;
  });
  await assert.rejects(requestJson('https://giselle.test/api/v1/browser/status'), (error) => {
    assert.equal(error.status, 503);
    assert.equal(error.message, 'proxy offline');
    return true;
  });
});
