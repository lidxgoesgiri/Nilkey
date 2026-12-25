import {
  Account,
  Asset,
  Keypair,
  Networks,
  Operation,
  TransactionBuilder,
} from '@stellar/stellar-sdk';
import { expect, test } from 'vitest';
import deployment from '../../../contracts/deployments/testnet.json' with { type: 'json' };
import recorded from '../../../testdata/releases/github.json' with { type: 'json' };
import { ignoreNextRequest, stubNetwork } from '../testkit/network.ts';
import { nodeWith, txHash } from '../testkit/releases.ts';
import { testServer } from '../testkit/server.ts';

const { demo_account, demo_app } = deployment.contracts;

/** The recorded release, as Horizon knows it. */
const transaction = {
  ...{ successful: true, ledger: 6_400_000, envelope_xdr: recorded.envelope },
  created_at: new Date(recorded.closed_at * 1000).toISOString(),
};

/** Asks the server about a transaction, when Horizon gives this answer. */
async function inspect(answer: unknown) {
  stubNetwork({
    'node.test': nodeWith([]),
    'horizon-testnet.stellar.org': (_, { pathname }) => {
      expect(pathname).toBe(`/transactions/${txHash(1)}`);
      return answer;
    },
  });
  return testServer().inject(`/api/v1/inspections/${txHash(1)}`);
}

test('checks a release again without a database', async () => {
  const response = await inspect(transaction);
  expect(response.statusCode).toBe(200);
  const release = response.json();
  expect(release).toMatchObject({
    ...{ tx_hash: txHash(1), ledger: 6_400_000, closed_at: '2026-12-23T09:23:03.000Z' },
    ...{ account: demo_account.id, rule_id: 1, verified: true },
    call: { contract: demo_app.id, function: 'upgrade' },
    source: { repository: 'lidxgoesgiri/Nilkey', run_id: '51296768141' },
  });
  // This is the number of an event, which nobody has read here.
  expect(release).not.toHaveProperty('id');
});

test('says which check a transaction fails', async () => {
  const release = (await inspect({ ...transaction, created_at: '2026-12-24T09:23:03Z' })).json();
  const failed = release.checks.filter(({ passed }: { passed: boolean }) => !passed);
  expect(failed).toEqual([{ id: 'time', passed: false }]);
  expect(release.verified).toBe(false);
});

const sender = Keypair.random().publicKey();
const payment = new TransactionBuilder(new Account(sender, '1'), {
  ...{ fee: '100', networkPassphrase: Networks.TESTNET },
})
  .addOperation(Operation.payment({ destination: sender, asset: Asset.native(), amount: '1' }))
  .setTimeout(0)
  .build()
  .toXdr();

test.each<[title: string, answer: unknown, status: number, detail: string]>([
  ['nothing', Response.json({}, { status: 404 }), 404, 'Testnet has no transaction with this hash'],
  ['a refused transaction', { ...transaction, successful: false }, 422, 'The network refused it'],
  [
    ...(['a payment', { ...transaction, envelope_xdr: payment }] as const),
    ...([422, 'The transaction has no authorization of a workflow'] as const),
  ],
  ['a failure', Response.json({}, { status: 503 }), 502, 'Horizon: it answered 503'],
])('reports it when Horizon has %s', async (_, answer, status, detail) => {
  const response = await inspect(answer);
  expect(response.statusCode).toBe(status);
  expect(response.json()).toMatchObject({ status, detail });
});

test('asks Horizon again when it leaves a request without an answer', async () => {
  const horizon = 'horizon-testnet.stellar.org';
  stubNetwork({ 'node.test': nodeWith([]), [horizon]: () => transaction });
  ignoreNextRequest(horizon);
  const response = await testServer().inject(`/api/v1/inspections/${txHash(1)}`);
  expect(response.statusCode).toBe(200);
}, 10_000);

test('takes only the hash of a transaction', async () => {
  const response = await testServer().inject('/api/v1/inspections/..%2Fledgers');
  expect(response.statusCode).toBe(400);
});
