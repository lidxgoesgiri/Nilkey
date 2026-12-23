import { readdirSync, readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import type { Evidence } from '../action/src/evidence.ts';
import { inspectToken } from '../sdk/src/inspect.ts';
import recorded from '../testdata/releases/github.json' with { type: 'json' };

const folder = new URL('../evidence/', import.meta.url);
const page = readFileSync(new URL('README.md', folder), 'utf8');
/** As the workflow runs wrote them. */
const files = readdirSync(new URL('testnet/', folder)).map((name) => {
  const evidence: Evidence = JSON.parse(readFileSync(new URL(`testnet/${name}`, folder), 'utf8'));
  return { name, ...evidence };
});
const bytes = (hex = '') => Buffer.from(hex, 'hex');
const issuerKeys = recorded.issuer_keys.map(({ kid_hash, modulus }) => ({
  kidHash: bytes(kid_hash),
  modulus: bytes(modulus),
}));

test.each(files)('the page shows $name with its error and its transaction', ({ name, ...file }) => {
  const [row] = page.split('\n').filter((line) => line.includes(`(testnet/${name})`));
  expect(row).toContain(file.error?.contract_error ?? file.tx_hash ?? 'nonce already exists');
  expect(row).toContain(file.tx_hash ?? '');
});

const signed = files.flatMap(({ token, ...file }) => (token ? [{ ...file, token }] : []));
test.each(signed)('GitHub signed the token in $name, for the run on the page', async (file) => {
  const { header, payload, signature } = file.token;
  const { iat } = JSON.parse(Buffer.from(`${payload}`, 'base64url').toString());
  const { claims, checks } = await inspectToken({
    token: [header, payload, signature].join('.'),
    hash: bytes(file.digest),
    identity: bytes(file.identity),
    closedAt: iat,
    issuerKeys,
  });
  const code = file.error?.contract_error ?? 0;
  // The contracts see all of this too. What they refuse beyond it is in the message of the file.
  const isOfOthers = code >= 4010 && code <= 4018;
  expect(checks).toEqual({ signature: true, audience: true, identity: !isOfOthers, time: true });
  expect(page).toContain(`https://github.com/${claims.repository}/actions/runs/${claims.run_id}`);
});
