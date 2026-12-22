import type { FastifyInstance } from 'fastify';
import { statusRoutes } from './status/routes.ts';

/** Everything under `/api/v1`. */
export async function api(app: FastifyInstance) {
  app.register(statusRoutes);
}
