import { rpc } from '@stellar/stellar-sdk';
import { connect } from './platform/database.ts';
import { createServer } from './server.ts';

const { PORT = '3000', RPC_URL = 'https://soroban-testnet.stellar.org', VERCEL } = process.env;
const { DATABASE_URL, GITHUB_PAT } = process.env;

const server = createServer(
  {
    node: new rpc.Server(RPC_URL, { timeout: 5_000 }),
    sql: DATABASE_URL ? connect(DATABASE_URL) : undefined,
    githubToken: GITHUB_PAT,
  },
  // Vercel overwrites the forwarding headers, so there a client cannot make up its address.
  { logger: true, trustProxy: Boolean(VERCEL) },
);
// Not awaited, because on Vercel this module would then never finish loading.
server.listen({ port: Number(PORT), host: '0.0.0.0' });
