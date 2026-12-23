import { randomUUID } from 'node:crypto';
import cors from '@fastify/cors';
import rateLimit from '@fastify/rate-limit';
import swagger from '@fastify/swagger';
import Fastify, { type FastifyServerOptions } from 'fastify';
import manifest from '../package.json' with { type: 'json' };
import { attackRoutes } from './attacks/routes.ts';
import { keyRoutes } from './keys/routes.ts';
import { liveRoutes } from './live/routes.ts';
import { answerWithProblem, Problem, ProblemSchema } from './platform/problems.ts';
import { formats } from './platform/schemas.ts';
import type { Services } from './platform/services.ts';
import { releaseRoutes } from './releases/routes.ts';
import { createCatchUp } from './releases/sync.ts';
import { setupRoutes } from './setup/routes.ts';
import { statusRoutes } from './status/routes.ts';

export type { Services };

/** The start of api/openapi.yaml. The routes add the rest. */
const openapi = {
  openapi: '3.1.0',
  info: {
    title: 'Nilkey API',
    version: manifest.version,
    description:
      'Releases of Stellar contracts that a GitHub workflow run signed itself. The API reads the ' +
      'network, checks every release again and shows what the contracts refuse. Nobody needs an ' +
      'account. Every answer has an `X-Request-Id`. An answer 429 says in `Retry-After` how many ' +
      'seconds to wait.',
    license: { name: 'MIT', identifier: 'MIT' },
  },
  servers: [{ url: 'https://nilkey-api.vercel.app' }],
  security: [],
};

export function createServer(services: Services, options: FastifyServerOptions = {}) {
  const app = Fastify({
    ...options,
    bodyLimit: 16 * 1024,
    requestIdHeader: false,
    genReqId: () => randomUUID(),
    ajv: { customOptions: { formats } },
  });
  app.addSchema(ProblemSchema);
  app.setErrorHandler(answerWithProblem);
  app.setNotFoundHandler(() => {
    throw new Problem('not-found');
  });
  app.addHook('onRequest', async (request, reply) => {
    reply.headers({ 'x-request-id': request.id, 'x-content-type-options': 'nosniff' });
  });

  // Some clients announce JSON for every POST, also when they send nothing.
  const parseJson = app.getDefaultJsonParser('error', 'error');
  app.addContentTypeParser('application/json', { parseAs: 'string' }, (request, body, done) =>
    body ? parseJson(request, `${body}`, done) : done(null, undefined),
  );

  app.register(cors, { exposedHeaders: ['Location', 'Retry-After', 'X-Request-Id'] });
  app.register(rateLimit, {
    max: 120,
    errorResponseBuilder: (_, { after }) => new Problem('rate-limited', `Try again in ${after}`),
  });
  app.register(swagger, {
    openapi,
    refResolver: { buildLocalReference: ({ $id }) => `${$id}` },
  });
  app.get('/', { schema: { hide: true } }, (_, reply) => reply.redirect('/api/v1/openapi.json'));
  const catchUp = createCatchUp(services, app.log);
  app.register(
    async (api) => {
      api.register(statusRoutes, services);
      api.register(attackRoutes, services);
      api.register(keyRoutes, services);
      api.register(releaseRoutes, { ...services, catchUp });
      api.register(liveRoutes, { ...services, catchUp });
      api.register(setupRoutes, services);
      api.get('/openapi.json', { schema: { hide: true } }, async () => app.swagger());
    },
    { prefix: '/api/v1' },
  );
  return app;
}
