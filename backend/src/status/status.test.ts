import Fastify from 'fastify';
import { afterEach, expect, test, vi } from 'vitest';
import { api } from '../api.ts';

afterEach(() => vi.unstubAllEnvs());

async function health() {
  const app = Fastify();
  app.register(api, { prefix: '/api/v1' });
  const response = await app.inject('/api/v1/health');
  expect(response.statusCode).toBe(200);
  return response.json();
}

test('reports the version and the commit it runs', async () => {
  vi.stubEnv('VERCEL_GIT_COMMIT_SHA', '3abd169f0475c1b8dbe8d03a54d68746a03108c5');
  expect(await health()).toEqual({
    status: 'ok',
    version: '0.1.0',
    commit: '3abd169f0475c1b8dbe8d03a54d68746a03108c5',
  });
});

test('reports no commit when Vercel does not know it', async () => {
  vi.stubEnv('VERCEL_GIT_COMMIT_SHA', '');
  expect(await health()).toMatchObject({ commit: null });
});
