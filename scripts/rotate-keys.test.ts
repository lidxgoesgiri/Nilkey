import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import vectors from '../testdata/vectors.json' with { type: 'json' };

/** The script inside the workflow, as the runner gets it. */
const workflow = readFileSync(
  new URL('../.github/workflows/rotate-keys.yml', import.meta.url),
  'utf8',
);
const [, indented = ''] = workflow.split(/^ {8}run: \|\n/m);
const script = indented.replaceAll(/^ {10}/gm, '');

/** Stands in for GitHub: publishes `JWKS`, and answers a token request with its own address. */
const github = `globalThis.fetch = async (url, { headers }) => {
  console.error('request');
  if (url === 'https://token.actions.githubusercontent.com/.well-known/jwks') {
    return Response.json(JSON.parse(process.env.JWKS));
  }
  if (headers.authorization !== 'Bearer request-secret') return new Response('', { status: 401 });
  return Response.json({ value: url });
};`;

let directory: string;
beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), 'rotate-keys-'));
});
afterEach(() => rmSync(directory, { recursive: true }));

const { verifier, proposals } = vectors.key_sets;
const inputs = { NETWORK: 'testnet', VERIFIER: verifier, GENERATION: '1' };

function run(jwks: unknown[], change: Partial<typeof inputs> = {}) {
  const file = join(directory, 'script');
  const output = join(directory, 'output');
  writeFileSync(file, script);
  writeFileSync(output, '');
  const { status, stderr } = spawnSync(
    process.execPath,
    ['--import', `data:text/javascript,${encodeURIComponent(github)}`, file],
    {
      encoding: 'utf8',
      env: {
        ...inputs,
        ...change,
        JWKS: JSON.stringify({ keys: jwks }),
        GITHUB_OUTPUT: output,
        ACTIONS_ID_TOKEN_REQUEST_URL: 'https://runner.test/token?api-version=2.0',
        ACTIONS_ID_TOKEN_REQUEST_TOKEN: 'request-secret',
      },
    },
  );
  const lines = readFileSync(output, 'utf8').split('\n').filter(Boolean);
  const outputs = Object.fromEntries(lines.map((line) => line.split(/=(.*)/s)));
  return { status, stderr, requests: stderr.split('request\n').length - 1, outputs };
}

type Key = (typeof proposals)[number]['keys'][number];
const jwk = ({ kid, modulus }: Key) => ({
  kty: 'RSA',
  alg: 'RS256',
  use: 'sig',
  kid,
  n: Buffer.from(modulus, 'hex').toString('base64url'),
  e: 'AQAB',
});
const proposal = (name: string) => {
  const found = proposals.find((candidate) => candidate.name === name);
  if (!found) throw new Error(`no proposal ${name}`);
  return found;
};
const audienceOf = ({ token }: (typeof proposals)[number]) =>
  JSON.parse(Buffer.from(token[1] ?? '', 'base64url').toString()).aud;

describe('rotate-keys.yml', () => {
  it.each(['next', 'after_next', 'sixteen_keys'])(
    'requests the token that the contract expects for %s',
    (name) => {
      const expected = proposal(name);
      const published = expected.keys.map(jwk).reverse();
      const { status, stderr, outputs } = run(published, { GENERATION: `${expected.generation}` });

      expect(status, stderr).toBe(0);
      const requested = new URL(Buffer.from(outputs.token, 'hex').toString());
      expect(requested.searchParams.get('audience')).toBe(audienceOf(expected));
      expect(JSON.parse(outputs.keys)).toEqual(
        expected.keys.map(({ kid_hash, modulus }) => ({ kid_hash, modulus })),
      );
    },
  );

  it('leaves out every key that the contract cannot use', () => {
    const [main, other] = proposal('next').keys as [Key, Key];
    const others = [
      { kty: 'EC', crv: 'P-256', kid: 'curve', x: 'AA', y: 'AA' },
      { ...jwk(other), kty: 'oct' },
      { ...jwk(other), e: 'Aw' },
      { ...jwk(other), kid: undefined },
      { ...jwk(other), n: undefined },
      jwk({ ...other, modulus: other.modulus.repeat(2) }),
      jwk({ ...other, modulus: `7f${other.modulus.slice(2)}` }),
      jwk({ ...other, modulus: `${other.modulus.slice(0, -1)}0` }),
    ];
    const { status, stderr, outputs } = run([...others, jwk(main), jwk(main)]);

    expect(status, stderr).toBe(0);
    expect(JSON.parse(outputs.keys)).toEqual([{ kid_hash: main.kid_hash, modulus: main.modulus }]);
  });

  it('requests no token for a set that the contract refuses', () => {
    const published = [...proposal('sixteen_keys').keys, ...proposal('after_next').keys].map(jwk);
    for (const keys of [[], published]) {
      expect(run(keys)).toMatchObject({ status: 1, requests: 1, outputs: {} });
    }
  });

  it.each<Partial<typeof inputs>>([
    { NETWORK: '' },
    { NETWORK: 'futurenet' },
    { NETWORK: 'constructor' },
    { VERIFIER: verifier.toLowerCase() },
    { VERIFIER: `${verifier}\n` },
    { VERIFIER: verifier.slice(1) },
    { VERIFIER: '$(id)' },
    { GENERATION: '' },
    { GENERATION: '-1' },
    { GENERATION: '1e3' },
    { GENERATION: '4294967296' },
    { GENERATION: 'a[$(id)]' },
  ])('refuses %j before it makes a request', (change) => {
    expect(run([], change)).toMatchObject({ status: 1, requests: 0, outputs: {} });
  });
});
