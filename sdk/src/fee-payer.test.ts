import { Networks } from '@stellar/stellar-sdk';
import { expect, test } from 'vitest';
import { against, allAnswers, count, type FakeNode, nothing } from './fake-node.ts';
import { testnetFeePayer } from './fee-payer.ts';

const make = (account: FakeNode['account'], friendbot: (url: string) => Response) =>
  against({ account }, Networks.TESTNET, testnetFeePayer, (url) => friendbot(url.href));

test('waits until the network knows the fee payer', async () => {
  const requests: string[] = [];
  const { receipt } = await make(
    () => (count('account') < 3 ? nothing() : allAnswers({}).account()),
    (url) => {
      requests.push(url);
      if (requests.length === 1) throw new TypeError('fetch failed');
      return new Response('the account exists', { status: 400 });
    },
  );
  const request = `https://friendbot.stellar.org/?addr=${receipt?.publicKey()}`;
  expect(requests).toEqual([request, request, request]);
});

test('gives up when friendbot funds nobody', async () => {
  const { error } = await make(nothing, () => new Response('busy', { status: 502 }));
  expect(error).toMatchObject({ code: 'fee_payer_unfunded', stage: 'prepare' });
  expect(error.message).toContain('Friendbot');
  expect(count('account')).toBe(5);
});
