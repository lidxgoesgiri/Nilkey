import Fastify from 'fastify';
import { api } from './api.ts';

const server = Fastify({ logger: true });
server.register(api, { prefix: '/api/v1' });
// Not awaited, because on Vercel this module would then never finish loading.
server.listen({ port: Number(process.env.PORT ?? 3000), host: '0.0.0.0' });
