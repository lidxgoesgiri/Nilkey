import type { FastifyInstance } from 'fastify';
import manifest from '../../package.json' with { type: 'json' };

export async function statusRoutes(app: FastifyInstance) {
  app.get('/health', async () => ({
    status: 'ok',
    version: manifest.version,
    commit: process.env.VERCEL_GIT_COMMIT_SHA || null,
  }));
}
