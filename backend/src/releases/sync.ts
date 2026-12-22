import { setTimeout } from 'node:timers/promises';
import { inspectRelease } from '@nilkey/sdk';
import { Address, type rpc, scValToNative, xdr } from '@stellar/stellar-sdk';
import type { FastifyBaseLogger } from 'fastify';
import {
  ask,
  type ChainKey,
  deployment,
  hex,
  PASSPHRASE,
  transactionUrl,
} from '../platform/chain.ts';
import { required, type Sql } from '../platform/database.ts';
import type { Services } from '../platform/services.ts';
import { cached } from '../platform/wait.ts';
import type { Release, ReleaseRecord } from './schemas.ts';

const { policy, demo_account, arena_account, verifier, lab_verifier } = deployment.contracts;

/** For each page a node looks through 10,000 ledgers, and it keeps 120,960. */
const PAGES = 15;
/** How many releases a page can have. Vercel can stop us at any time, so none may take long. */
const LIMIT = 10;
/** The node drops its oldest ledgers while we ask for them. */
const MARGIN = 10;

const symbol = xdr.ScVal.scvSymbol('release_authorized');
/** Anyone can make the policy report a release of their own account, so only ours are asked for. */
const filters: rpc.Api.EventFilter[] = [
  {
    type: 'contract',
    contractIds: [policy.id],
    topics: [demo_account, arena_account].map(({ id }) => [
      symbol.toXdr('base64'),
      new Address(id).toScVal().toXdr('base64'),
      '*',
    ]),
  },
];

interface SyncState {
  cursor: string;
  synced_at: Date;
  missed_ledgers: number;
}

/** How far the network was read. */
export async function readSyncState(sql: Sql) {
  const [state] = await sql<SyncState[]>`
    SELECT cursor, synced_at, missed_ledgers FROM sync_state WHERE policy = ${policy.id}`;
  if (!state) return { cursor: null, synced_at: null, missed_ledgers: 0, last_ledger: null };
  return { ...state, last_ledger: ledgerOf(state.cursor) };
}

/** The ledger is in the upper half of the number with which a cursor begins. */
const ledgerOf = (cursor: string) => Number(BigInt(cursor.split('-')[0] ?? 0) >> 32n);

export type CatchUp = () => Promise<boolean>;

/**
 * Makes a function that reads the newest releases, for everyone who asks at the same time. It tells
 * whether it has them all, but nobody waits long for it.
 */
export function createCatchUp({ node, sql }: Services, log: FastifyBaseLogger): CatchUp {
  const sync = cached(10_000, () => syncReleases(node, required(sql), log));
  return () => {
    const synced = sync().catch((error) => {
      log.error(error, 'sync_failed');
      return false;
    });
    return Promise.race([synced, setTimeout(4_000, false, { ref: false })]);
  };
}

/**
 * Stores the releases since the last call, and tells whether that was all of them. It saves its
 * position after every page, so when it fails or gets cut off, the next call goes on from there.
 */
async function syncReleases(node: rpc.Server, sql: Sql, log: FastifyBaseLogger) {
  const { oldestLedger } = await node.getHealth();
  for (let page = 0; page < PAGES; page++) {
    const { cursor, last_ledger } = await readSyncState(sql);
    const next = last_ledger === null ? policy.ledger : last_ledger + 1;
    const isGone = next < oldestLedger;
    const startLedger = isGone ? oldestLedger + MARGIN : next;
    const from = cursor && !isGone ? { cursor } : { startLedger };
    const request = { ...from, filters, limit: LIMIT };
    const { events, latestLedger, ...end } = await node.getEvents(request);

    const rows = events.length ? await readReleases(node, events, log) : [];
    if (rows.length) await sql`INSERT INTO releases ${sql(rows)} ON CONFLICT DO NOTHING`;
    // Another server may have done the same by now. The next page starts where that one is.
    await sql`
      INSERT INTO sync_state AS state (policy, cursor, synced_at, missed_ledgers)
      VALUES (${policy.id}, ${end.cursor}, now(), ${startLedger - next})
      ON CONFLICT (policy) DO UPDATE SET cursor = excluded.cursor, synced_at = now(),
        missed_ledgers = state.missed_ledgers + excluded.missed_ledgers
      WHERE state.cursor = ${cursor}`;
    if (ledgerOf(end.cursor) >= latestLedger) return true;
  }
  return false;
}

async function readReleases(
  node: rpc.Server,
  events: rpc.Api.EventResponse[],
  log: FastifyBaseLogger,
) {
  // The second verifier never changes its keys, so it still has those of older tokens.
  const sets = await Promise.all(
    [verifier, lab_verifier].map(({ id }) => ask<{ keys: ChainKey[] }>(node, id, 'key_set')),
  );
  const keys = new Map(
    sets.flatMap(({ value }) => value.keys).map((key) => [hex(key.modulus), key] as const),
  );

  const rows = events.map(async (event) => {
    const transaction = await node.getTransaction(event.txHash);
    if (transaction.status !== 'SUCCESS') throw new Error(`Cannot find ${event.txHash}`);
    try {
      return [await readRelease(event, transaction.envelopeXdr, [...keys.values()])];
    } catch (error) {
      log.error({ err: error, event: event.id }, 'release_unreadable');
      return [];
    }
  });
  return (await Promise.all(rows)).flat();
}

async function readRelease(
  event: rpc.Api.EventResponse,
  envelope: xdr.TransactionEnvelope,
  keys: ChainKey[],
) {
  const closedAt = Date.parse(event.ledgerClosedAt) / 1000;
  const issuerKeys = keys.map((key) => ({ kidHash: key.kid_hash, modulus: key.modulus }));
  const { account, ruleId, call, claims, keyId, checks } = await inspectRelease({
    ...{ passphrase: PASSPHRASE, envelope, event, closedAt, issuerKeys },
  });

  const results = Object.entries(checks) as [Release['checks'][number]['id'], boolean][];
  const repository = `https://github.com/${claims.repository}`;
  const details: Release = {
    id: event.id,
    tx_hash: event.txHash,
    ledger: event.ledger,
    closed_at: timeOf(closedAt),
    account,
    rule_id: ruleId,
    call: { ...call, args: call.args.map(describeArgument) },
    source: {
      repository: claims.repository,
      repository_id: claims.repository_id,
      ref: claims.ref,
      commit: claims.sha,
      workflow: claims.job_workflow_ref.split('@')[0] ?? '',
      environment: claims.environment,
      event: claims.event_name,
      run_id: claims.run_id,
      run_attempt: Number(claims.run_attempt),
      actor: claims.actor,
    },
    token: { key_id: keyId, issued_at: timeOf(claims.iat), expires_at: timeOf(claims.exp) },
    checks: results.map(([id, passed]) => ({ id, passed })),
    verified: results.every(([, passed]) => passed),
    links: {
      transaction: transactionUrl(event.txHash),
      run: `${repository}/actions/runs/${claims.run_id}`,
      commit: `${repository}/commit/${claims.sha}`,
    },
  };
  const record: ReleaseRecord = {
    network_passphrase: PASSPHRASE,
    envelope: envelope.toXdr('base64'),
    closed_at: closedAt,
    event: {
      topic: event.topic.map((part) => part.toXdr('base64')),
      value: event.value.toXdr('base64'),
    },
    issuer_keys: keys.map((key) => ({ kid_hash: hex(key.kid_hash), modulus: hex(key.modulus) })),
  };
  const { id, tx_hash, source } = details;
  return { id, account, tx_hash, run_id: source.run_id, details, record };
}

const timeOf = (seconds: number) => new Date(seconds * 1000).toISOString();

function describeArgument(argument: xdr.ScVal): Release['call']['args'][number] {
  if (argument.type === 'scvBytes') return { type: 'bytes', value: hex(scValToNative(argument)) };
  if (argument.type === 'scvAddress') return { type: 'address', value: scValToNative(argument) };
  return { type: 'xdr', value: argument.toXdr('base64') };
}
