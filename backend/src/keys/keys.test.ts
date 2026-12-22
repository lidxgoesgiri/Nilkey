import { hash, nativeToScVal, type xdr } from '@stellar/stellar-sdk';
import { expect, test } from 'vitest';
import deployment from '../../../contracts/deployments/testnet.json' with { type: 'json' };
import { contracts, node, stubNetwork } from '../testkit/network.ts';
import { testServer } from '../testkit/server.ts';

const { verifier } = deployment.contracts;
const modulus = (byte: number) => Buffer.alloc(256, 0x81 + 2 * byte);
const hex = (bytes: Uint8Array) => Buffer.from(bytes).toString('hex');

/** GitHub publishes the first keys, and the contract trusts the second ones. */
function stubKeys(
  published: Record<string, Buffer>,
  trusted: Record<string, Buffer>,
  pending?: { keys: Record<string, Buffer>; activates_at: number },
) {
  const onChain = (keys: Record<string, Buffer>) =>
    Object.entries(keys).map(([kid, modulus]) => ({ kid_hash: hash(kid), modulus }));
  const keySet = {
    generation: 3,
    keys: onChain(trusted),
    pending_keys: pending ? onChain(pending.keys) : null,
    activates_at: pending ? BigInt(pending.activates_at) : null,
  };
  const type: Record<string, [string, string?]> = {
    generation: ['symbol', 'u32'],
    activates_at: ['symbol', 'u64'],
  };
  stubNetwork({
    'node.test': node({
      simulateTransaction: contracts({
        [`${verifier.id}.key_set`]: (): xdr.ScVal => nativeToScVal(keySet, { type } as object),
      }),
    }),
    'token.actions.githubusercontent.com': () => ({
      keys: Object.entries(published).map(([kid, n]) => ({
        kid,
        kty: 'RSA',
        e: 'AQAB',
        n: n.toString('base64url'),
      })),
    }),
  });
}

const key = (kid: string, at: { github?: boolean; chain?: boolean }) => ({
  key_id: at.github ? kid : null,
  kid_hash: hex(hash(kid)),
  at_github: at.github ?? false,
  on_chain: at.chain ?? false,
});
const byHash = (a: { kid_hash: string }, b: { kid_hash: string }) =>
  a.kid_hash < b.kid_hash ? -1 : 1;

test('finds the keys of GitHub in the contract', async () => {
  const keys = { a: modulus(1), b: modulus(2) };
  stubKeys(keys, keys);
  const response = await testServer().inject('/api/v1/issuer-keys');
  expect(response.statusCode).toBe(200);
  const both = { github: true, chain: true };
  expect(response.json()).toEqual({
    status: 'in_sync',
    generation: 3,
    activates_at: null,
    keys: [key('a', both), key('b', both)].sort(byHash),
    checked_at: expect.any(String),
  });
});

test('notices that GitHub has another key than the contract', async () => {
  stubKeys({ a: modulus(1), b: modulus(2) }, { a: modulus(1), c: modulus(3) });
  const { status, keys } = (await testServer().inject('/api/v1/issuer-keys')).json();
  expect(status).toBe('rotation_needed');
  expect(keys).toEqual(
    [
      key('a', { github: true, chain: true }),
      key('b', { github: true }),
      key('c', { chain: true }),
    ].sort(byHash),
  );
});

test('tells when the new keys become active', async () => {
  const published = { a: modulus(1), b: modulus(2) };
  stubKeys(published, { a: modulus(1) }, { keys: published, activates_at: 1_798_000_600 });
  const response = await testServer().inject('/api/v1/issuer-keys');
  expect(response.json()).toMatchObject({
    status: 'rotation_pending',
    activates_at: '2026-12-23T04:36:40.000Z',
  });
});
