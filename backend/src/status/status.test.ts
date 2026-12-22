import { xdr } from '@stellar/stellar-sdk';
import { afterEach, expect, test, vi } from 'vitest';
import deployment from '../../../contracts/deployments/testnet.json' with { type: 'json' };
import { address, instance } from '../../../sdk/src/node-answers.ts';
import { contracts, node, stubNetwork } from '../testkit/network.ts';
import { testServer } from '../testkit/server.ts';

const { scvString, scvSymbol, scvMap, scvU32 } = xdr.ScVal;
const { demo_app, demo_account } = deployment.contracts;

afterEach(() => vi.unstubAllEnvs());

test('reports the version, the commit and what is not set up', async () => {
  vi.stubEnv('VERCEL_GIT_COMMIT_SHA', '3abd169f0475c1b8dbe8d03a54d68746a03108c5');
  const response = await testServer().inject('/api/v1/health');
  expect(response.statusCode).toBe(200);
  expect(response.json()).toEqual({
    status: 'ok',
    version: '0.1.0',
    commit: '3abd169f0475c1b8dbe8d03a54d68746a03108c5',
    database: 'not_configured',
    live_releases_enabled: false,
    sync: null,
  });
});

test('reports no commit when Vercel does not know it', async () => {
  vi.stubEnv('VERCEL_GIT_COMMIT_SHA', '');
  const response = await testServer().inject('/api/v1/health');
  expect(response.json()).toMatchObject({ commit: null });
});

test('tells where the contracts are and which workflow may release', async () => {
  const response = await testServer().inject('/api/v1/network');
  expect(response.statusCode).toBe(200);
  const { contracts, demo_rule, ...rest } = response.json();
  expect(rest).toEqual({ network: 'testnet', source_commit: deployment.source_commit });
  expect(Object.keys(contracts)).toEqual(Object.keys(deployment.contracts));
  expect(contracts.verifier).toEqual({
    id: deployment.contracts.verifier.id,
    wasm_hash: deployment.contracts.verifier.wasm_hash,
    url: `https://stellar.expert/explorer/testnet/contract/${deployment.contracts.verifier.id}`,
  });
  // Releases replace the code of these two.
  expect(contracts.demo_app.wasm_hash).toBeNull();
  expect(contracts.arena_app.wasm_hash).toBeNull();
  expect(demo_rule).toEqual({
    id: 1,
    functions: ['upgrade'],
    identity: deployment.rules.demo_account.identity,
    workflow: deployment.rules.demo_account.workflow,
  });
});

const field = (name: string, value: string) =>
  new xdr.ScMapEntry({ key: scvSymbol(name), val: scvString(value) });

const nodeWithDemo = node({
  getLedgerEntries: () => instance(demo_app.id, Buffer.alloc(32, 9)),
  simulateTransaction: contracts({
    [`${demo_app.id}.admin`]: () => address(demo_account.id),
    [`${demo_app.id}.pings`]: () => scvU32(42),
    [`${demo_app.id}.release`]: () => scvMap([field('commit', 'b1'), field('run_id', '7')]),
  }),
});

test('reads the demo contract from the network', async () => {
  stubNetwork({ 'node.test': nodeWithDemo });
  const response = await testServer().inject('/api/v1/demo-contract');
  expect(response.statusCode).toBe(200);
  expect(response.json()).toEqual({
    contract_id: demo_app.id,
    admin: demo_account.id,
    wasm_hash: '09'.repeat(32),
    release: { run_id: '7', commit: 'b1' },
    pings: 42,
    ledger: 6_400_000,
  });
});

test('says that the network does not answer, and asks it again the next time', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout'] });
  stubNetwork({ 'node.test': () => new Response('down', { status: 503 }) });
  const app = testServer();
  const pending = app.inject('/api/v1/demo-contract');
  await vi.runAllTimersAsync();
  vi.useRealTimers();
  const response = await pending;
  expect(response.statusCode).toBe(502);
  expect(response.json()).toMatchObject({ type: '/problems/upstream-failed' });

  stubNetwork({ 'node.test': nodeWithDemo });
  expect((await app.inject('/api/v1/demo-contract')).statusCode).toBe(200);
});
