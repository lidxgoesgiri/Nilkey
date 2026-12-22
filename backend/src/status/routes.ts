import type { FastifyPluginAsyncTypebox } from '@fastify/type-provider-typebox';
import { installedWasm } from '@nilkey/sdk';
import type { rpc } from '@stellar/stellar-sdk';
import { Type } from 'typebox';
import manifest from '../../package.json' with { type: 'json' };
import { ask, contractUrl, deployment, hex } from '../platform/chain.ts';
import { problems } from '../platform/problems.ts';
import { Address, CommitHash, Hash, Nullable, Time } from '../platform/schemas.ts';
import type { Services } from '../platform/services.ts';
import { cached, within } from '../platform/wait.ts';
import { readSyncState } from '../releases/sync.ts';

const Health = Type.Object({
  status: Type.Literal('ok'),
  version: Type.String(),
  commit: Nullable(CommitHash),
  database: Type.Enum(['ok', 'not_configured']),
  live_releases_enabled: Type.Boolean(),
  sync: Nullable(
    Type.Object({
      last_ledger: Nullable(Type.Integer()),
      synced_at: Nullable(Time),
      missed_ledgers: Type.Integer({ description: 'Ledgers that the node forgot too early' }),
    }),
    { description: 'How far the releases on the network were read' },
  ),
});

const contract = (description: string) =>
  Type.Object(
    {
      id: Address,
      wasm_hash: Nullable(Hash, { description: 'Null when releases replace the code' }),
      url: Type.String(),
    },
    { description },
  );

const Network = Type.Object({
  network: Type.Literal('testnet'),
  source_commit: CommitHash,
  contracts: Type.Object({
    verifier: contract("Checks tokens against GitHub's signing keys"),
    lab_verifier: contract('The same code with fixed keys, for recorded tokens'),
    rotation_verifier: contract('The same code, deployed without one of the keys'),
    policy: contract('Limits what a workflow may call'),
    demo_account: contract('Owns the demo contract and lets one workflow upgrade it'),
    arena_account: contract('Owns the arena contract, which the end-to-end test upgrades'),
    demo_app: contract('The contract that the demo workflow upgrades'),
    arena_app: contract('The contract that the end-to-end test upgrades'),
  }),
  demo_rule: Type.Object({
    id: Type.Integer(),
    functions: Type.Array(Type.String()),
    identity: Type.String({ description: 'The accepted workflow in the form of the rule' }),
    workflow: Type.Object({
      repository: Type.String(),
      repository_id: Type.String(),
      repository_owner_id: Type.String(),
      environment: Type.String(),
      file: Type.String(),
      ref: Type.String(),
    }),
  }),
});

const DemoContract = Type.Object({
  contract_id: Address,
  admin: Address,
  wasm_hash: Nullable(Hash),
  release: Type.Object(
    { run_id: Type.String(), commit: Type.String() },
    { description: 'What the running code says about itself' },
  ),
  pings: Type.Integer({ description: 'A counter that has to survive every upgrade' }),
  ledger: Type.Integer(),
});

const { contracts, rules, source_commit } = deployment;

const network = {
  network: 'testnet' as const,
  source_commit,
  contracts: Object.fromEntries(
    Object.entries(contracts).map(([name, { id, wasm_hash }]) => [
      name,
      { id, wasm_hash: name.endsWith('_app') ? null : wasm_hash, url: contractUrl(id) },
    ]),
  ) as Record<keyof typeof contracts, { id: string; wasm_hash: string | null; url: string }>,
  demo_rule: {
    id: rules.demo_account.id,
    functions: ['upgrade'],
    identity: rules.demo_account.identity,
    workflow: rules.demo_account.workflow,
  },
};

async function readDemoContract(node: rpc.Server) {
  const { id } = contracts.demo_app;
  const [wasm, admin, release, pings] = await Promise.all([
    installedWasm(node, id),
    ask<string>(node, id, 'admin'),
    ask<{ run_id: string; commit: string }>(node, id, 'release'),
    ask<number>(node, id, 'pings'),
  ]);
  return {
    contract_id: id,
    admin: admin.value,
    wasm_hash: wasm ? hex(wasm) : null,
    release: release.value,
    pings: pings.value,
    ledger: pings.ledger,
  };
}

export const statusRoutes: FastifyPluginAsyncTypebox<Services> = async (
  app,
  { node, sql, githubToken },
) => {
  const health = {
    operationId: 'getHealth',
    summary: 'Which parts of the server work',
    response: { 200: Health, ...problems('database-unavailable') },
  };
  app.get('/health', { schema: health }, async () => {
    const sync = sql ? await readSyncState(sql) : null;
    return {
      status: 'ok' as const,
      version: manifest.version,
      commit: process.env.VERCEL_GIT_COMMIT_SHA || null,
      database: sync ? ('ok' as const) : ('not_configured' as const),
      live_releases_enabled: Boolean(sql && githubToken),
      sync: sync && { ...sync, synced_at: sync.synced_at?.toISOString() ?? null },
    };
  });

  const about = {
    operationId: 'getNetwork',
    summary: 'Where the contracts are, and which workflow may release',
    response: { 200: Network, ...problems() },
  };
  app.get('/network', { schema: about }, async () => network);

  const demoContract = cached(5_000, () => within(8_000, readDemoContract(node)));
  const demo = {
    operationId: 'getDemoContract',
    summary: 'The contract that the demo releases, as it is now',
    response: { 200: DemoContract, ...problems('upstream-failed', 'upstream-timeout') },
  };
  app.get('/demo-contract', { schema: demo }, demoContract);
};
