import { setTimeout } from 'node:timers/promises';
import { Address, type rpc, xdr } from '@stellar/stellar-sdk';
import type { FastifyBaseLogger } from 'fastify';
import { type ChainKey, deployment, hex, PASSPHRASE } from '../platform/chain.ts';
import { required, type Sql } from '../platform/database.ts';
import type { Services } from '../platform/services.ts';
import { cached } from '../platform/wait.ts';
import { inspect, readIssuerKeys } from './inspect.ts';
import type { Release, ReleaseRecord } from './schemas.ts';

const { policy, demo_account, arena_account } = deployment.contracts;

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
  const keys = await readIssuerKeys(node);
  const rows = events.map(async (event) => {
    const transaction = await node.getTransaction(event.txHash);
    if (transaction.status !== 'SUCCESS') throw new Error(`Cannot find ${event.txHash}`);
    try {
      return [await readRelease(event, transaction.envelopeXdr, keys)];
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
  const { id, txHash, ledger } = event;
  const closedAt = Date.parse(event.ledgerClosedAt) / 1000;
  const inspected = await inspect({ txHash, ledger, closedAt, envelope, event }, keys);
  const details: Release = { id, ...inspected };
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
  const { account, tx_hash, source } = details;
  return { id, account, tx_hash, run_id: source.run_id, details, record };
}
