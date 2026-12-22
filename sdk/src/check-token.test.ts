import { readFileSync } from 'node:fs';
import { hash, xdr } from '@stellar/stellar-sdk';
import { expect, test } from 'vitest';
import { checkToken } from './check-token.ts';
import { against, count, type FakeNode, refused, simulated } from './fake-node.ts';

const { release: vector } = JSON.parse(
  readFileSync(new URL('../../testdata/vectors.json', import.meta.url), 'utf8'),
);
const identity = Buffer.from(vector.identity, 'hex');
const token = vector.authorizations[1].token.join('.');

const run = (record: FakeNode['record']) =>
  against({ record }, vector.network_passphrase, (rpc) =>
    checkToken({
      rpc,
      passphrase: vector.network_passphrase,
      verifier: vector.verifier,
      hash: hash('anything'),
      identity,
      token,
    }),
  );
const LEDGER = { latestLedger: 777 };

test('tells that the contract accepts a token', async () => {
  const accepted = { ...simulated(xdr.ScVal.scvBool(true)), ...LEDGER };
  const { receipt } = await run(() => accepted);
  expect(receipt).toEqual({ accepted: true, ledger: 777 });
  // It works without an account, because nothing is sent.
  expect([count('account'), count('send')]).toEqual([0, 0]);
});

test('tells why the contract refuses a token', async () => {
  const { receipt } = await run(() => ({ ...refused(xdr.ScError.sceContract(4010)), ...LEDGER }));
  expect(receipt).toEqual({ accepted: false, code: 4010, ledger: 777 });
});

test('does not take a failure for a refusal', async () => {
  const broken = await run(() => refused());
  expect(broken.error).toMatchObject({ code: 'refused_onchain', contractError: undefined });

  const down = await run(() => {
    throw new TypeError('fetch failed');
  });
  expect(down.error).toMatchObject({ code: 'rpc_unavailable' });
});
