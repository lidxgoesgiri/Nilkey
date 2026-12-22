import { Networks, xdr } from '@stellar/stellar-sdk';
import { expect, test } from 'vitest';
import vectors from '../../testdata/vectors.json' with { type: 'json' };
import { against, count, type FakeNode, refused, simulated } from './fake-node.ts';
import { readContract } from './read.ts';

const contract = vectors.release.verifier;
const run = (record: FakeNode['record']) =>
  against({ record }, Networks.TESTNET, (rpc) =>
    readContract({
      rpc,
      passphrase: Networks.TESTNET,
      call: { contract, function: 'pings', args: [] },
    }),
  );

test('returns the answer of a contract as a plain value', async () => {
  const { receipt } = await run(() => ({
    ...simulated(xdr.ScVal.scvU32(42)),
    latestLedger: 777,
  }));
  expect(receipt).toEqual({ value: 42, ledger: 777 });
  // It works without an account, because nothing is sent.
  expect([count('account'), count('send')]).toEqual([0, 0]);
});

test('tells why the contract does not answer', async () => {
  const { error } = await run(() => refused(xdr.ScError.sceContract(3000)));
  expect(error).toMatchObject({ code: 'refused', stage: 'prepare', contractError: 3000 });
});
