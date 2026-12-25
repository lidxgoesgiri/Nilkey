import { SHARED_WORKFLOW } from '@nilkey/sdk';
import { Address, Contract, hash, Keypair, xdr } from '@stellar/stellar-sdk';
import { expect, test, vi } from 'vitest';
import deployment from '../../../contracts/deployments/testnet.json' with { type: 'json' };
import { account, code, instance, nothing } from '../../../sdk/src/node-answers.ts';
import { ignoreNextRequest, node, stubNetwork } from '../testkit/network.ts';
import { testServer } from '../testkit/server.ts';

const TARGET = 'CDLLECEDOTZUMUEJ2QPJABF5CNLAVUAPWMROZPJCYSGS7GJIFTWVC2IB';
const OWNER = 'GAGDUF27DCWELP6JCWG47JGVBXPTFQXRBXLBT2AABZSIUIS2RGE5IK4W';
/** An owner that is a contract, such as the wallet of someone with a passkey. */
const WALLET = deployment.contracts.verifier.id;

const wanted = {
  repository: 'octo/token',
  workflow_file: 'release.yml',
  ref: { kind: 'branch', name: 'main' } as Record<string, string>,
  environment: 'production',
  cargo_package: 'token',
  target: TARGET,
  owner: OWNER,
};

const plan = (change: Record<string, unknown> = {}, app = testServer()) =>
  app.inject({
    method: 'POST',
    url: '/api/v1/setup-plans',
    payload: { ...wanted, ...change },
  });

/** What GitHub knows about a repository in which nothing is missing, by path. */
const repository: Record<string, unknown> = {
  '': { id: 77, full_name: 'Octo/Token', default_branch: 'main', owner: { id: 7 } },
  '/environments/production': { protection_rules: [{ type: 'required_reviewers' }] },
  '/branches/main': { protected: true },
  '/contents/Cargo.toml?ref=main': { type: 'file' },
};

type Functions = Record<string, Record<string, xdr.ScSpecTypeDef>>;
const address = xdr.ScSpecTypeDef.scSpecTypeAddress();
const wasmHash = xdr.ScSpecTypeDef.scSpecTypeBytesN(new xdr.ScSpecTypeBytesN({ n: 32 }));
const upgrade = { new_wasm_hash: wasmHash, operator: address };
const set_admin = { new_admin: address };

/** A wasm that says which functions it has, and nothing else. */
function wasmWith(functions: Functions) {
  const entries = Object.entries(functions).map(([name, types]) => {
    const inputs = Object.entries(types).map(
      ([name, type]) => new xdr.ScSpecFunctionInputV0({ doc: '', name, type }),
    );
    const spec = new xdr.ScSpecFunctionV0({ doc: '', name, inputs, outputs: [] });
    return xdr.ScSpecEntry.scSpecEntryFunctionV0(spec).toXdr();
  });
  const section = Buffer.concat([Buffer.from('\x0econtractspecv0'), ...entries]);
  const size = Buffer.from([(section.length % 128) + 128, section.length >> 7]);
  return Buffer.concat([Buffer.from('0061736d0100000000', 'hex'), size, section]);
}

interface World {
  /** Changes to what GitHub knows. */
  github?: Record<string, unknown>;
  /** The functions of the target. */
  functions?: Functions;
  /** Addresses that the network does not know. */
  missing?: string[];
}
function stubWorld({ github, functions = { upgrade, set_admin }, missing = [] }: World = {}) {
  const wasm = wasmWith(functions);
  const known = { ...repository, ...github };
  const requests: string[] = [];
  stubNetwork({
    'api.github.com': (_, { pathname, search }) => {
      requests.push(pathname);
      const path = decodeURIComponent(pathname).replace(/^\/repos\/[^/]+\/[^/]+/, '');
      return known[path + search] ?? new Response('', { status: 404 });
    },
    'node.test': node({
      getLedgerEntries: ({ keys = '' }) => {
        const key = xdr.LedgerKey.fromXdr(`${keys}`, 'base64');
        if (key.type === 'contractCode') return code(wasm);
        if (key.type === 'account') {
          return missing.includes(OWNER) ? nothing() : account(Keypair.fromPublicKey(OWNER));
        }
        const { contract } = key.value as xdr.LedgerKeyContractData;
        const id = `${Address.fromScAddress(contract)}`;
        return missing.includes(id) ? nothing() : instance(id, hash(wasm));
      },
    }),
  });
  return requests;
}

test('plans how a repository gets the right to release a contract', async () => {
  const { workflowPath, workflowCommit } = SHARED_WORKFLOW;
  stubWorld();
  const response = await plan();
  expect(response.statusCode).toBe(200);
  const { account, steps, workflow, identity, ...rest } = response.json();
  expect(rest).toEqual({
    network: 'testnet',
    rule_id: 1,
    upgrade_style: 'with_operator',
    warnings: [],
  });
  expect(identity).toEqual({
    hex: expect.stringMatching(
      new RegExp(`^010001000000000000004d0000000000000007[0-9a-f]{192}${workflowCommit}$`),
    ),
    fields: {
      repository: 'Octo/Token',
      repository_id: '77',
      repository_owner_id: '7',
      environment: 'production',
      workflow: workflowPath,
      workflow_commit: workflowCommit,
      ref: 'refs/heads/main',
    },
  });
  const { verifier, policy, demo_account } = deployment.contracts;
  const commands = steps.map(({ command }: { command: string | null }) => command);
  expect(commands).toHaveLength(4);
  expect(commands[0]).toContain(`--wasm-hash ${demo_account.wasm_hash}`);
  expect(commands[0]).toContain(`--verifier ${verifier.id}`);
  expect(commands[0]).toContain(`--policy ${policy.id}`);
  expect(commands[2]).toContain(`--new_admin ${account}`);
  expect(workflow.path).toBe('.github/workflows/release.yml');
  expect(workflow.yaml).toContain(`uses: ${workflowPath}@${workflowCommit}\n`);
});

test('trusts the workflow of a repository that builds in its own way', async () => {
  stubWorld();
  const { identity, workflow } = (await plan({ own_build: true })).json();
  expect(identity.hex).toMatch(/^010000.*0{40}$/);
  expect(identity.fields).toMatchObject({
    workflow: 'Octo/Token/.github/workflows/release.yml',
    workflow_commit: null,
  });
  expect(workflow.path).toBe('.github/workflows/release.yml');
  expect(workflow.yaml).toContain('stellar contract build --locked --package token');
});

test.each([
  [false, '`directory`'],
  [true, 'working-directory'],
])('says how to build in another folder, with own_build %s', async (own_build, setting) => {
  stubWorld({ github: { '/contents/Cargo.toml?ref=main': undefined } });
  const [warning] = (await plan({ own_build })).json().warnings;
  expect(warning.message).toContain(setting);
});

test('gives our own workflow the identity that is on the network', async () => {
  const { workflow, identity, target } = deployment.rules.demo_account;
  stubWorld({
    github: {
      '': {
        id: Number(workflow.repository_id),
        full_name: workflow.repository,
        default_branch: 'main',
        owner: { id: Number(workflow.repository_owner_id) },
      },
    },
  });
  const response = await plan({
    // GitHub ignores capitals, but the contract does not.
    repository: workflow.repository.toUpperCase(),
    workflow_file: workflow.file,
    own_build: true,
    environment: workflow.environment,
    target,
  });
  expect(response.json().identity.hex).toBe(identity);
});

test('lets every tag release when that is asked for', async () => {
  stubWorld();
  const { identity, workflow, warnings } = (await plan({ ref: { kind: 'any_tag' } })).json();
  expect(identity.hex).toMatch(/^010101/);
  expect(identity.fields.ref).toBeNull();
  expect(workflow.yaml).toContain('tags:');
  expect(warnings).toMatchObject([{ code: 'any_tag_allows_old_versions' }]);
});

test('works for a contract whose upgrade takes only the hash', async () => {
  stubWorld({ functions: { upgrade: { hash: wasmHash }, set_admin } });
  expect((await plan()).json().upgrade_style).toBe('hash_only');
});

test('works for an owner that is a contract, when somebody else sends the transaction', async () => {
  stubWorld();
  const response = await plan({ owner: WALLET, deployer: OWNER });
  expect(response.json()).toMatchObject({ warnings: [], steps: [{}, { command: null }, {}, {}] });

  const alone = await plan({ owner: WALLET });
  expect(alone.statusCode).toBe(400);
  expect(alone.json().errors).toMatchObject([{ field: 'body.deployer' }]);
});

const branch = (name: string) => ({ kind: 'branch', name });
const warnings: [code: string, world: World, change?: Record<string, unknown>][] = [
  ['environment_not_found', { github: { '/environments/production': undefined } }],
  ['environment_without_reviewers', { github: { '/environments/production': {} } }],
  ['branch_not_protected', { github: { '/branches/main': { protected: false } } }],
  ['branch_not_found', {}, { ref: branch('gone') }],
  [
    'branch_not_default',
    {
      github: {
        '/branches/v2/next': { protected: true },
        '/contents/Cargo.toml?ref=v2%2Fnext': {},
      },
    },
    { ref: branch('v2/next') },
  ],
  [
    'workflow_already_exists',
    { github: { '/contents/.github/workflows/release.yml?ref=main': {} } },
  ],
  ['cargo_toml_not_at_root', { github: { '/contents/Cargo.toml?ref=main': undefined } }],
  ['admin_transfer_manual', { functions: { upgrade } }],
  ['admin_transfer_manual', { functions: { upgrade, set_admin: { a: address, b: address } } }],
  ['admin_transfer_manual', { functions: { upgrade, set_admin: { a: wasmHash } } }],
  ['owner_not_found', { missing: [OWNER] }],
  ['owner_not_found', { missing: [WALLET] }, { owner: WALLET, deployer: OWNER }],
  // The branch says nothing about who can push a tag.
  [
    'any_tag_allows_old_versions',
    { github: { '/branches/main': { protected: false } } },
    { ref: { kind: 'any_tag' } },
  ],
];
test.each(warnings)('warns about %s', async (code, world, change) => {
  stubWorld(world);
  const response = await plan(change);
  expect(response.json().warnings).toEqual([{ code, message: expect.any(String) }]);
});

test('puts no text of a contract into a command', async () => {
  const set_admin = { 'x; rm -rf ~': address };
  stubWorld({ functions: { upgrade, set_admin } });
  const response = await plan();
  expect(response.body).not.toContain('rm -rf');
  expect(response.json().warnings).toMatchObject([{ code: 'admin_transfer_manual' }]);
});

test.each([
  [
    'a repository that is private or missing',
    'repository-unavailable',
    { github: { '': undefined } },
  ],
  ['a contract that does not exist', 'target-unsupported', { missing: [TARGET] }],
  ['a contract that cannot be upgraded', 'target-unsupported', { functions: { set_admin } }],
  [
    'a contract with another kind of upgrade',
    'target-unsupported',
    { functions: { upgrade: { operator: address, new_wasm_hash: wasmHash } } },
  ],
])('refuses %s', async (_, kind, world) => {
  stubWorld(world);
  const response = await plan();
  expect(response.statusCode).toBe(422);
  expect(response.json()).toMatchObject({ type: `/problems/${kind}`, detail: expect.any(String) });
});

test.each([
  ['repository', 'octo/token; echo'],
  ['repository', 'octo/..'],
  ['repository', 'token'],
  ['workflow_file', '../release.yml'],
  ['workflow_file', 'release.sh'],
  ['own_build', 'maybe'],
  ['ref', branch('main && echo')],
  ['ref', { kind: 'tag', name: 'v1' }],
  ['environment', 'pro duction'],
  ['cargo_package', '--help'],
  ['cargo_package', 'token$(id)'],
  ['target', OWNER],
  ['target', `${TARGET.slice(0, -1)}A`],
  ['owner', 'alice'],
  ['owner', TARGET],
  ['deployer', TARGET],
])('refuses a %s that is not one: %j', async (field, value) => {
  const requests = stubWorld();
  const response = await plan({ [field]: value });
  expect(response.statusCode).toBe(400);
  expect(response.json().type).toBe('/problems/invalid-request');
  expect(response.json().errors[0].field).toMatch(new RegExp(`^body\\.${field}`));
  expect(requests).toEqual([]);
});

test('says which service does not answer', async () => {
  stubNetwork({ 'api.github.com': () => new Response('', { status: 403 }) });
  const response = await plan();
  expect(response.statusCode).toBe(502);
  expect(response.json().detail).toBe('GitHub: it answered 403');
});

test('says that GitHub takes too long', async () => {
  const timeout = new DOMException('The operation was aborted due to timeout', 'TimeoutError');
  stubNetwork({ 'api.github.com': () => Promise.reject(timeout) });
  const response = await plan();
  expect(response.statusCode).toBe(504);
  expect(response.json()).toMatchObject({ type: '/problems/upstream-timeout' });
});

test('leaves the last requests of an hour to live releases', async () => {
  const stubLimit = () => {
    const headers = { 'x-ratelimit-remaining': '499' };
    return stubWorld({ github: { '': Response.json(repository[''], { headers }) } });
  };
  const requests = stubLimit();
  const response = await plan({}, testServer({ githubToken: 'test-token' }));
  expect(response.statusCode).toBe(502);
  expect(response.json().detail).toContain('live releases');
  expect(requests).toHaveLength(1);

  // Without a token there are no live releases, and GitHub allows only 60 requests.
  stubLimit();
  expect((await plan()).statusCode).toBe(200);
});

/** Lets something else answer when the server asks the node about this contract. */
function stubContract(id: string, answer: () => Promise<Response>) {
  const { fetch } = globalThis;
  const key = new Contract(id).getFootprint().toXdr('base64');
  globalThis.fetch = (input, init) =>
    `${init?.body}`.includes(key) ? answer() : fetch(input, init);
}

test.each([
  ['is down', () => Promise.reject(new TypeError('fetch failed')), 'fetch failed'],
  [
    'is busy',
    async () => Response.json({ jsonrpc: '2.0', id: 1, error: { code: -32603, message: 'busy' } }),
    'busy',
  ],
])('does not take a node that %s for a contract that is missing', async (_, answer, detail) => {
  for (const contract of [TARGET, WALLET]) {
    stubWorld();
    stubContract(contract, answer);
    const response = await plan({ owner: WALLET, deployer: OWNER });
    expect(response.statusCode).toBe(502);
    expect(response.json()).toMatchObject({
      type: '/problems/upstream-failed',
      detail: expect.stringContaining(detail),
    });
  }
});

test('asks the node again when it leaves a request without an answer', async () => {
  stubWorld();
  ignoreNextRequest();
  expect((await plan()).statusCode).toBe(200);
}, 10_000);

test('does not wait for a node that says nothing', async () => {
  stubWorld();
  const asked = Promise.withResolvers<void>();
  stubContract(TARGET, () => {
    asked.resolve();
    return new Promise(() => {});
  });
  vi.useFakeTimers({ toFake: ['setTimeout'] });
  const pending = plan();
  await asked.promise;
  await vi.advanceTimersByTimeAsync(8_000);
  vi.useRealTimers();
  expect((await pending).statusCode).toBe(504);
});
