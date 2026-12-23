import { expect, test } from 'vitest';
import { node, stubNetwork } from '../backend/src/testkit/network.ts';
import { event } from '../backend/src/testkit/releases.ts';
import deployment from '../contracts/deployments/testnet.json' with { type: 'json' };
import { newestRelease } from './testnet.ts';

/** The limits of a node that has these ledgers. It looks through 10,000 for each question. */
const [oldestLedger, latestLedger] = [1_000, 100_000];

test.each([
  ['the last of several', [99_998, 99_999], 99_999],
  ['one in the latest ledger', [100_000], 100_000],
  ['one that only the second question finds', [90_000], 90_000],
  ['one that the node is about to drop', [1_010], 1_010],
  ['none, when the node has dropped them', [], undefined],
])('finds %s', async (_, ledgers, found) => {
  stubNetwork({
    'soroban-testnet.stellar.org': node({
      getHealth: () => ({ status: 'healthy', oldestLedger, latestLedger }),
      getEvents: ({ startLedger, endLedger }: { startLedger: number; endLedger: number }) => {
        if (startLedger < oldestLedger) return new Error('startLedger must be within the range');
        const end = Math.min(endLedger, startLedger + 10_000);
        const events = ledgers
          .filter((ledger) => ledger >= startLedger && ledger < end)
          .map((ledger, count) => event(count, ledger));
        return { events, latestLedger, cursor: '' };
      },
    }),
  });
  const release = await newestRelease(deployment.contracts.demo_account.id);
  expect(release?.ledger).toBe(found);
});
