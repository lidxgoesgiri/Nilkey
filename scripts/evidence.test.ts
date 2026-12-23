import { hash } from 'node:crypto';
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

test('the guide shows the grant that let a workflow into a Perch account', () => {
  const guide = readFileSync(new URL('../docs/install.md', import.meta.url), 'utf8');
  const [shown = ''] = guide.split('```json')[1]?.split('```') ?? [];
  const [upgrade, publication] = ['perch-release.json', 'perch-publish.json'].map((wanted) =>
    files.find(({ name }) => name === wanted),
  );
  const grant = shown
    .replace('C... your contract', `${upgrade?.contract}`)
    .replace('the hex of the identity', `${upgrade?.identity}`)
    .replace('my-contract', `${publication?.registry_name}`);
  // The account keeps this hash of the document: `grant(1)` shows it.
  expect(hash('sha256', JSON.stringify(JSON.parse(grant)))).toBe(
    '4a589baf974d731740f187735e3eff515ab67fb7e5f862a6ab3b50580780bd0e',
  );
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
