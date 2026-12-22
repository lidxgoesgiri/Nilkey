import { readFileSync } from 'node:fs';
import { xdr } from '@stellar/stellar-sdk';
import { expect, test, vi } from 'vitest';
import { authorizeRelease } from './authorize.ts';

// The contract tests accept these authorizations.
const { release } = JSON.parse(
  readFileSync(new URL('../../testdata/vectors.json', import.meta.url), 'utf8'),
);

test.each<{ credentials: string; unsigned: string; token: string[]; signed: string }>(
  release.authorizations,
)('signs $credentials credentials with the token of a run', async ({ unsigned, token, signed }) => {
  const getToken = vi.fn(async () => token.join('.'));

  const { entry } = await authorizeRelease(
    xdr.SorobanAuthorizationEntry.fromXdr(unsigned, 'hex'),
    {
      account: release.account,
      ruleId: release.rule_id,
      verifier: release.verifier,
      identity: Buffer.from(release.identity, 'hex'),
      getToken,
    },
    release.expiration_ledger,
    release.network_passphrase,
  );

  expect(entry.toXdr('hex')).toBe(signed);
  const { aud } = JSON.parse(Buffer.from(token[1] ?? '', 'base64url').toString());
  expect(getToken.mock.calls).toEqual([[aud]]);
});
