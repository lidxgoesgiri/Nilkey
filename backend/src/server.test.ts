import { expect, test } from 'vitest';
import { testServer } from './testkit/server.ts';

const problem = 'application/problem+json; charset=utf-8';

test('answers an unknown address with a problem', async () => {
  const response = await testServer().inject('/api/v1/nothing');
  expect(response.statusCode).toBe(404);
  expect(response.headers['content-type']).toBe(problem);
  expect(response.json()).toEqual({
    type: '/problems/not-found',
    title: 'There is nothing at this address',
    status: 404,
    request_id: response.headers['x-request-id'],
  });
});

test('leads from its first address to the description of the API', async () => {
  const app = testServer();
  const { statusCode, headers } = await app.inject('/');
  expect(statusCode).toBe(302);
  expect((await app.inject(`${headers.location}`)).json()).toMatchObject({ openapi: '3.1.0' });
});

test('says which part of a request is wrong', async () => {
  const app = testServer();
  const body = { type: 'object', required: ['name'], properties: { name: { type: 'string' } } };
  app.post('/test', { schema: { body } }, async () => 'ok');

  const response = await app.inject({ method: 'POST', url: '/test', payload: {} });
  expect(response.statusCode).toBe(400);
  expect(response.json()).toMatchObject({
    type: '/problems/invalid-request',
    errors: [{ field: 'body', problem: "must have required property 'name'" }],
  });
});

test.each([
  ['a body that is not JSON', 'application/json', '{', 400, 'invalid-request'],
  ['another content type', 'text/csv', 'a,b', 415, 'unsupported-media-type'],
  ['a large body', 'application/json', `"${'a'.repeat(20_000)}"`, 413, 'payload-too-large'],
])('refuses %s', async (_, type, payload, status, kind) => {
  const app = testServer();
  app.post('/test', async () => 'ok');
  const headers = { 'content-type': type };
  const response = await app.inject({ method: 'POST', url: '/test', headers, payload });
  expect(response.statusCode).toBe(status);
  expect(response.json()).toMatchObject({ type: `/problems/${kind}`, status });
});

test('does not show what went wrong inside', async () => {
  const app = testServer();
  app.get('/test', async () => {
    throw new Error('the password is 1234');
  });
  const response = await app.inject('/test');
  expect(response.statusCode).toBe(500);
  expect(response.json()).toMatchObject({ type: '/problems/internal' });
  expect(response.body).not.toContain('1234');
});

test('lets every website read the answers', async () => {
  const headers = { origin: 'https://example.com' };
  const response = await testServer().inject({ url: '/api/v1/health', headers });
  expect(response.headers).toMatchObject({
    'access-control-allow-origin': '*',
    'access-control-expose-headers': 'Location, Retry-After, X-Request-Id',
    'x-content-type-options': 'nosniff',
  });
});

test('limits how often one address can ask', async () => {
  const app = testServer();
  const ask = () => app.inject('/api/v1/network');
  for (let count = 0; count < 120; count++) expect((await ask()).statusCode).toBe(200);

  const response = await ask();
  expect(response.statusCode).toBe(429);
  expect(response.json()).toMatchObject({ type: '/problems/rate-limited' });
  expect(Number(response.headers['retry-after'])).toBeGreaterThan(0);
});
