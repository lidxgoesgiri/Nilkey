import { xdr } from '@stellar/stellar-sdk';
import deployment from '../../../contracts/deployments/testnet.json' with { type: 'json' };
import { finished } from '../../../sdk/src/node-answers.ts';
import recorded from '../../../testdata/releases/github.json' with { type: 'json' };
import { contracts, node } from './network.ts';

const { policy, verifier, lab_verifier } = deployment.contracts;
/** The node needs two pages for the ledgers since the deployment. */
const PAGE = 10_000;
export const LATEST = policy.ledger + 15_000;

const digits = (count: number, length: number) => `${count}`.padStart(length, '0');
export const eventId = (count: number) => recorded.event.id.slice(0, -2) + digits(count, 2);
export const txHash = (count: number) => digits(count, 64);

/** The recorded release, as if it had happened once for each number. */
export const event = (count: number, ledger = policy.ledger + count) => ({
  ...{ type: 'contract', ledger, contractId: policy.id },
  ledgerClosedAt: new Date(recorded.closed_at * 1000).toISOString(),
  id: eventId(count),
  txHash: txHash(count),
  ...{ transactionIndex: 1, operationIndex: 0, inSuccessfulContractCall: true },
  topic: recorded.event.topic,
  value: recorded.event.value,
});

const keySet = (keys: { kid_hash: string; modulus: string }[]) => {
  const { scvMap, scvSymbol, scvVec, scvBytes } = xdr.ScVal;
  const map = (fields: Record<string, xdr.ScVal>) =>
    scvMap(
      Object.entries(fields).map(([key, val]) => new xdr.ScMapEntry({ key: scvSymbol(key), val })),
    );
  const bytes = (hex: string) => scvBytes(Buffer.from(hex, 'hex'));
  const list = keys.map((key) =>
    map({ kid_hash: bytes(key.kid_hash), modulus: bytes(key.modulus) }),
  );
  return map({ keys: scvVec(list) });
};

export const cursorAt = (ledger: number) =>
  `${`${BigInt(ledger + 1) * 2n ** 32n - 1n}`.padStart(19, '0')}-4294967295`;

const ledgerOf = (cursor: string) => Number(BigInt(cursor.split('-')[0] ?? 0) >> 32n);

/** A node on which these releases happened. `requests` gets what it is asked for. */
export function nodeWith(
  events: ReturnType<typeof event>[],
  {
    oldestLedger = policy.ledger - 80_000,
    requests = [] as unknown[],
    /** Whether the node finds the transaction with this hash. */
    finds = (_hash: string): boolean => true,
  } = {},
) {
  const latestLedger = Math.max(LATEST, ...events.map(({ ledger }) => ledger));
  // The key of the recorded token is no longer in use, so only the fixed set has it.
  const [current, first] = [recorded.issuer_keys.slice(1), recorded.issuer_keys.slice(0, 1)];
  return node({
    getHealth: () => ({ status: 'healthy', latestLedger, oldestLedger }),
    getEvents: (params: {
      startLedger?: number;
      pagination?: { cursor?: string; limit?: number };
    }) => {
      requests.push(params);
      const { cursor, limit } = params.pagination ?? {};
      const first = cursor ? ledgerOf(cursor) : Number(params.startLedger);
      if (first < oldestLedger) return new Error('startLedger must be within the ledger range');
      const last = Math.min(first + PAGE, latestLedger);
      const found = events.filter(
        ({ ledger }) => ledger > first - (cursor ? 0 : 1) && ledger <= last,
      );
      // With as many events as it may send, a node stops at the last one.
      const sent = found.slice(0, limit);
      const end = sent.length === limit ? sent.at(-1)?.ledger : last;
      return { events: sent, latestLedger, cursor: cursorAt(end ?? last) };
    },
    getTransaction: ({ hash }: { hash: string }) =>
      finds(hash) ? finished('SUCCESS', recorded.envelope) : { status: 'NOT_FOUND' },
    simulateTransaction: contracts({
      [`${verifier.id}.key_set`]: () => keySet(current),
      [`${lab_verifier.id}.key_set`]: () => keySet(first),
    }),
  });
}
