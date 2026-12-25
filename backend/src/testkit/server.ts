import { onTestFinished } from 'vitest';
import { connectNode } from '../platform/chain.ts';
import { createServer, type Services } from '../server.ts';
import { NODE_URL } from './network.ts';

/** The server as it runs in production, but with a node that exists only in the test. */
export function testServer(services: Partial<Services> = {}) {
  const app = createServer({ node: connectNode(NODE_URL), ...services });
  onTestFinished(() => app.close());
  return app;
}
