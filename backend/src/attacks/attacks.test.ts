import { expect, test } from 'vitest';
import deployment from '../../../contracts/deployments/testnet.json' with { type: 'json' };
import { inspectToken } from '../../../sdk/src/inspect.ts';
import recorded from '../../../testdata/releases/github.json' with { type: 'json' };
import { contracts, node, stubNetwork } from '../testkit/network.ts';
import { testServer } from '../testkit/server.ts';
import { scenarios } from './scenarios.ts';

const { verifier, lab_verifier } = deployment.contracts;
const issuerKeys = recorded.issuer_keys.map(({ kid_hash, modulus }) => ({
  kidHash: Buffer.from(kid_hash, 'hex'),
  modulus: Buffer.from(modulus, 'hex'),
}));

/** Lets the verifiers answer every token with these codes, and counts the questions. */
function stubVerifiers(codes: { verifier: number; lab?: number }) {
  const asked: string[] = [];
  const answer = (name: string, code: number) => (hash: { toXdr(): Uint8Array }) => {
    asked.push(name);
    expect(hash.toXdr().length).toBe(40);
    return code;
  };
  stubNetwork({
    'node.test': node({
      simulateTransaction: contracts({
        [`${verifier.id}.verify`]: answer('verifier', codes.verifier),
        [`${lab_verifier.id}.verify`]: answer('lab_verifier', codes.lab ?? 0),
      }),
    }),
  });
  return asked;
}

const run = (id: string, app = testServer()) =>
  app.inject({ method: 'POST', url: `/api/v1/attacks/${id}/runs` });

test('lists the scenarios with the error that has to stop each one', async () => {
  const response = await testServer().inject('/api/v1/attacks');
  expect(response.statusCode).toBe(200);
  const { items } = response.json();
  expect(items.map((item: { id: string }) => item.id)).toEqual(scenarios.map(({ id }) => id));
  expect(items).toContainEqual({
    id: 'other-workflow',
    title: 'Another workflow',
    description: expect.any(String),
    token_source: 'github',
    origin_run_url: 'https://github.com/lidxgoesgiri/Nilkey/actions/runs/51001629575',
    expected: { code: 4013, name: 'WorkflowMismatch' },
  });
});

/** Which of our own checks, in the order of the contract, has to notice each error first. */
const noticedBy = (code: number) => {
  if (code <= 4007) return 'signature';
  if (code === 4009) return 'audience';
  return code < 4019 ? 'identity' : 'time';
};

test.each(scenarios)('$id breaks the rule that it names', async ({ attempt, code }) => {
  const closedAt = Date.now() / 1000;
  const { checks } = await inspectToken({ ...(await attempt()), closedAt, issuerKeys });
  const broken = Object.entries(checks).find(([, passed]) => !passed);
  expect(broken?.[0]).toBe(noticedBy(code));
});

test('runs a scenario on the contract', async () => {
  const asked = stubVerifiers({ verifier: 4013 });
  const response = await run('other-workflow');
  expect(response.statusCode).toBe(200);
  expect(response.json()).toEqual({
    attack_id: 'other-workflow',
    outcome: 'rejected',
    error: {
      code: 4013,
      name: 'WorkflowMismatch',
      message: 'Another workflow file asked for the token, or another version of it.',
    },
    matches_expected: true,
    verifier: verifier.id,
    ledger: 6_400_000,
    ran_at: expect.stringMatching(/^\d{4}-\d\d-\d\dT[\d:.]+Z$/),
    input: {
      hash: expect.stringMatching(/^[0-9a-f]{64}$/),
      identity: deployment.rules.demo_account.identity,
      token: {
        header: expect.objectContaining({ alg: 'RS256' }),
        claims: expect.objectContaining({ repository: 'lidxgoesgiri/Nilkey' }),
        signature: expect.stringMatching(/^[\w-]{342}$/),
      },
    },
  });
  expect(asked).toEqual(['verifier']);
});

test('asks the contract with fixed keys once GitHub has dropped the key', async () => {
  const asked = stubVerifiers({ verifier: 4006, lab: 4013 });
  const response = await run('other-workflow');
  expect(response.json()).toMatchObject({ matches_expected: true, verifier: lab_verifier.id });
  expect(asked).toEqual(['verifier', 'lab_verifier']);
});

test('believes an unknown key when that is what the scenario is about', async () => {
  const asked = stubVerifiers({ verifier: 4006, lab: 4013 });
  const response = await run('unknown-key');
  expect(response.json()).toMatchObject({ matches_expected: true, verifier: verifier.id });
  expect(asked).toEqual(['verifier']);
});

test('admits when a contract gives another answer than expected', async () => {
  stubVerifiers({ verifier: 4012 });
  const response = await run('other-workflow');
  expect(response.statusCode).toBe(200);
  expect(response.json()).toMatchObject({ outcome: 'rejected', matches_expected: false });
});

test('asks the contract once for people who run the same scenario together', async () => {
  const asked = stubVerifiers({ verifier: 4007 });
  const app = testServer();
  const answers = await Promise.all([run('forged-signature', app), run('forged-signature', app)]);
  expect(answers.map(({ statusCode }) => statusCode)).toEqual([200, 200]);
  expect(asked).toHaveLength(1);
});

test('accepts a request that announces JSON and sends nothing', async () => {
  stubVerifiers({ verifier: 4007 });
  const response = await testServer().inject({
    method: 'POST',
    url: '/api/v1/attacks/forged-signature/runs',
    headers: { 'content-type': 'application/json' },
  });
  expect(response.statusCode).toBe(200);
});

test('knows no other scenarios', async () => {
  const response = await run('guess-the-password');
  expect(response.statusCode).toBe(404);
  expect(response.json()).toMatchObject({ type: '/problems/not-found' });
});
