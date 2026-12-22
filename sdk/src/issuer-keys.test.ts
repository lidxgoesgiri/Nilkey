import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import vectors from '../../testdata/vectors.json' with { type: 'json' };
import { fetchIssuerKeys } from './issuer-keys.ts';

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const keys = vectors.key_sets.proposals.find(({ name }) => name === 'sixteen_keys')?.keys ?? [];
const base64url = (hex: string) => Buffer.from(hex, 'hex').toString('base64url');
const published = keys.map(({ kid, modulus }) => ({
  kty: 'RSA',
  kid,
  n: base64url(modulus),
  e: 'AQAB',
}));

function issuerWith(jwks: unknown, status = 200) {
  const fetch = vi.fn(async () => Response.json(jwks, { status }));
  vi.stubGlobal('fetch', fetch);
  return fetch;
}

test('lists the keys as a verifier stores them', async () => {
  const fetch = issuerWith({ keys: published.toReversed() });
  const found = await fetchIssuerKeys();
  expect(fetch.mock.calls[0]?.at(0)).toBe(
    'https://token.actions.githubusercontent.com/.well-known/jwks',
  );
  expect(
    found.map(({ keyId, kidHash, modulus }) => ({
      kid: keyId,
      kid_hash: Buffer.from(kidHash).toString('hex'),
      modulus: Buffer.from(modulus).toString('hex'),
    })),
  ).toEqual(keys);
});

test.each([
  ['another algorithm', { kty: 'EC' }],
  ['another exponent', { e: 'Aw' }],
  ['a longer modulus', { n: base64url(`ff${keys[0]?.modulus}`) }],
  ['a modulus with a zero in front', { n: base64url(`7f${keys[0]?.modulus.slice(2)}`) }],
  ['an even modulus', { n: base64url(`${keys[0]?.modulus.slice(0, -2)}00`) }],
])('leaves out a key with %s', async (_, change) => {
  const [first, ...others] = published;
  issuerWith({ keys: [{ ...first, ...change }, ...others] });
  const found = await fetchIssuerKeys();
  expect(found.map(({ keyId }) => keyId)).toEqual(keys.slice(1).map(({ kid }) => kid));
});

test('asks again when GitHub does not answer', async () => {
  const fetch = issuerWith({ keys: published });
  fetch.mockRejectedValueOnce(new TypeError('fetch failed'));
  const found = fetchIssuerKeys();
  await vi.runAllTimersAsync();
  expect(await found).toHaveLength(keys.length);
});

test('does not take an error for an empty list', async () => {
  issuerWith({ keys: [] }, 503);
  const found = expect(fetchIssuerKeys()).rejects.toThrow('GitHub answered 503');
  await vi.runAllTimersAsync();
  await found;
});
