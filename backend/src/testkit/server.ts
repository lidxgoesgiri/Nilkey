import { rpc } from '@stellar/stellar-sdk';
import { onTestFinished } from 'vitest';
import { createServer, type Services } from '../server.ts';
import { NODE_URL } from './network.ts';

/** The server as it runs in production, but with a node that exists only in the test. */
export function testServer(services: Partial<Services> = {}) {
  const app = createServer({ node: new rpc.Server(NODE_URL), ...services });
  onTestFinished(() => app.close());
  return app;
}
