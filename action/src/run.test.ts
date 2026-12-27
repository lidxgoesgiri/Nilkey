import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Address, hash, Networks, xdr } from '@stellar/stellar-sdk';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { type ContractCall, calls, invocationOf } from '../../sdk/src/call.ts';
import {
  against,
  allAnswers,
  count,
  type FakeNode,
  feePayer,
  INSTRUCTIONS,
  included,
  instance,
  missing,
  NODE_URL,
  nothing,
  refused,
  rule,
  sentTransactions,
  simulated,
} from '../../sdk/src/fake-node.ts';
import {
  accepting,
  approval,
  approver,
  authorization,
  jwt,
  vector,
  workflow,
} from '../../sdk/src/fake-release.ts';
import { registryContract } from '../../sdk/src/setup.ts';
import { run } from './run.ts';

const wasm = Buffer.from(vector.wasm, 'hex');
const wasmHash = hash(wasm);
const wasmHex = Buffer.from(wasmHash).toString('hex');
const [header, payload, signature] = jwt.split('.');
const digest = JSON.parse(Buffer.from(payload ?? '', 'base64url').toString()).aud.slice(-64);

let folder: string;
let log: string[];
/** The requests that did not go to the node. */
let others: { url: URL; headers: Headers }[];
let tokenAnswer: () => Response;
beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), 'nilkey-'));
  writeFileSync(join(folder, 'contract.wasm'), wasm);
  log = [];
  others = [];
  tokenAnswer = () => Response.json({ value: jwt });
  vi.spyOn(console, 'log').mockImplementation((line) => log.push(line));
});
afterEach(() => {
  rmSync(folder, { recursive: true });
  vi.restoreAllMocks();
});

const read = (file: string) => readFileSync(join(folder, file), 'utf8');
const evidence = () => JSON.parse(read('nilkey-evidence.json'));

const inputs = {
  INPUT_NETWORK: 'testnet',
  INPUT_ACCOUNT: vector.account,
  'INPUT_RULE-ID': `${vector.rule_id}`,
  INPUT_CONTRACT: vector.target,
  INPUT_WASM: 'contract.wasm',
  'INPUT_WASM-SHA256': wasmHex,
  INPUT_CALL: 'upgrade',
  'INPUT_RPC-URL': NODE_URL,
  'INPUT_FEE-SECRET': '',
};
const oldWasm = () => instance(vector.target, hash('the old wasm'));
const newWasm = () => instance(vector.target, wasmHash);
/** The first transaction uploads the wasm, the second one is the release. */
const upgraded = () => (count('send') < 2 ? oldWasm() : newWasm());

async function start(env: Record<string, string> = {}, node: Partial<FakeNode> = {}) {
  const runner = {
    GITHUB_WORKSPACE: folder,
    GITHUB_OUTPUT: join(folder, 'output'),
    GITHUB_STEP_SUMMARY: join(folder, 'summary'),
    ACTIONS_ID_TOKEN_REQUEST_URL: 'https://token.test/?api-version=2.0',
    ACTIONS_ID_TOKEN_REQUEST_TOKEN: 'request-token',
  };
  const answers = { ...accepting, instance: upgraded, ...node };
  const { receipt, error } = await against(
    answers,
    Networks.TESTNET,
    () => run({ ...runner, ...inputs, ...env }),
    (url, init) => {
      others.push({ url, headers: new Headers(init?.headers) });
      return tokenAnswer();
    },
  );
  if (error) throw error;
  return receipt;
}
const requestsTo = (host: string) => others.filter(({ url }) => url.host === host);

test('releases a wasm and leaves the evidence', async () => {
  expect(await start()).toBe(true);

  const [, release] = sentTransactions();
  const txHash = Buffer.from(release?.hash() ?? '').toString('hex');
  expect(evidence()).toEqual({
    network: 'testnet',
    account: vector.account,
    rule_id: vector.rule_id,
    contract: vector.target,
    call: 'upgrade',
    wasm_hash: wasmHex,
    tx_hash: txHash,
    ledger: 1234,
    fee: '4321000',
    instructions: INSTRUCTIONS,
    digest,
    identity: vector.identity,
    token: { header, payload, signature },
  });
  expect(read('output').split('\n')).toEqual([
    'evidence-path=nilkey-evidence.json',
    `wasm-hash=${wasmHex}`,
    `digest=${digest}`,
    `tx-hash=${txHash}`,
    'ledger=1234',
    '',
  ]);
  expect(read('summary')).toContain(`https://stellar.expert/explorer/testnet/tx/${txHash}`);

  const [request, ...more] = requestsTo('token.test');
  expect(more).toEqual([]);
  expect(request?.url.searchParams.get('api-version')).toBe('2.0');
  expect(request?.url.searchParams.get('audience')).toBe(`nilkey:release:v1:${digest}`);
  expect(request?.headers.get('authorization')).toBe('Bearer request-token');
});

test('releases with the approval of a person when the rule wants one', async () => {
  const { approved, authorizations } = vector;
  tokenAnswer = () => Response.json({ value: authorizations[0].token.join('.') });
  const twoSigners = () => simulated(rule(workflow, approver));
  const env = { INPUT_APPROVAL: approval().toXdr('base64') };
  expect(await start(env, { rule: twoSigners })).toBe(true);

  const [, release] = sentTransactions();
  const [operation] = release?.operations ?? [];
  if (operation?.type !== 'invokeHostFunction') throw new Error('not a call');
  expect(operation.auth?.map((entry) => entry.toXdr('hex'))).toContain(approved.approval);
  expect(evidence()).toMatchObject({ ledger: 1234, approved_by: approved.approver });
  expect(read('summary')).toContain(`| this run and \`${approved.approver}\`, for rule 1 of`);
});

test('tells how to approve a release that nobody has approved', async () => {
  const unapproved = () => refused(xdr.ScError.sceContract(4105));
  expect(await start({}, { enforce: unapproved, instance: oldWasm })).toBe(false);
  expect(evidence().error.message).toContain('start a new run with their approval');
  const { payload } = evidence().token;
  const { repository, sha } = JSON.parse(Buffer.from(payload, 'base64url').toString());
  expect(read('summary')).toContain(`
npm run approve -- --account ${vector.account} --rule 1 --repository ${repository} --commit ${sha} --wasm-sha256 ${wasmHex}
`);
  // One repository can have several contracts, so the person compares this one too.
  expect(read('summary')).toContain(`for the contract \`${vector.target}\``);
});

test('waits for no answer longer than ten seconds, because a token lives for five minutes', async () => {
  const limit = vi.spyOn(AbortSignal, 'timeout');
  await start();
  const requests = vi.mocked(fetch).mock.calls;
  expect(requests.filter(([, init]) => !init?.signal)).toEqual([]);
  expect(limit.mock.calls).toEqual(requests.map(() => [10_000]));
});

test('keeps the token out of the log', async () => {
  await start();
  expect(log).toContain(`::add-mask::${jwt}`);
  const rest = log.filter((line) => !line.startsWith('::add-mask::')).join('\n');
  expect(rest).not.toContain(signature);
});

test('calls an upgrade function that takes only the hash', async () => {
  // The recorded authorization is for the other kind of upgrade, so this stops before the token.
  expect(await start({ INPUT_CALL: 'upgrade-hash-only' })).toBe(false);
  expect(evidence()).toMatchObject({
    call: 'upgrade-hash-only',
    error: { code: 'unexpected_authorization', stage: 'prepare' },
  });
  expect(requestsTo('token.test')).toEqual([]);
});

test.each([
  ['INPUT_NETWORK', 'futurenet', 'network'],
  ['INPUT_ACCOUNT', '', 'account'],
  ['INPUT_ACCOUNT', feePayer.publicKey(), 'account'],
  ['INPUT_RULE-ID', '0', 'rule-id'],
  ['INPUT_RULE-ID', '1.5', 'rule-id'],
  ['INPUT_CONTRACT', 'CABC', 'contract'],
  ['INPUT_WASM', 'missing.wasm', 'wasm'],
  ['INPUT_WASM-SHA256', '', 'wasm-sha256'],
  ['INPUT_WASM-SHA256', '00'.repeat(32), 'wasm-sha256'],
  ['INPUT_CALL', 'set_admin', 'call'],
  ['INPUT_RPC-URL', 'node', 'rpc-url'],
  ['INPUT_FEE-SECRET', 'SECRET', 'fee-secret'],
  ['INPUT_APPROVAL', 'yes', 'approval'],
])('stops when %s is "%s"', async (name, value, input) => {
  expect(await start({ [name]: value })).toBe(false);
  expect(evidence().error).toMatchObject({ code: 'invalid_input' });
  expect(evidence().error.message).toContain(`\`${input}\``);
  expect(log.join('\n')).toContain('::error');
  expect(others).toEqual([]);
  expect(count('instance')).toBe(0);
});

test('never shows a secret that it cannot read', async () => {
  await start({ 'INPUT_FEE-SECRET': 'SECRET' });
  expect([...log, read('summary'), read('nilkey-evidence.json')].join('\n')).not.toContain(
    'SECRET',
  );
});

test('needs a node and a fee payer on mainnet', async () => {
  await start({ INPUT_NETWORK: 'mainnet', 'INPUT_RPC-URL': '' });
  expect(evidence().error.message).toContain('`rpc-url`');
  await start({ INPUT_NETWORK: 'mainnet' });
  expect(evidence().error.message).toContain('`fee-secret`');
  expect(others).toEqual([]);
});

test('has nothing to do when the contract runs the wasm already', async () => {
  expect(await start({}, { instance: newWasm })).toBe(true);
  expect(others).toEqual([]);
  expect(count('send')).toBe(0);
  expect(read('output')).toContain(`wasm-hash=${wasmHex}`);
  expect(read('output')).not.toContain('tx-hash');
  expect(read('summary')).toContain('already runs');
});

test('explains a refusal, and keeps the token that was refused', async () => {
  const rerun = () => refused(xdr.ScError.sceContract(4017));
  expect(await start({}, { enforce: rerun, instance: oldWasm })).toBe(false);

  const message =
    'Refused by the contract: RerunNotAllowed (4017). This contract accepts only first attempts. ' +
    'Start a new run instead of re-running.';
  expect(log).toContain(`::error title=Not released::${message}`);
  expect(read('summary')).toContain(message);
  expect(evidence()).toMatchObject({
    digest,
    identity: vector.identity,
    token: { header, payload, signature },
    error: { code: 'refused', stage: 'authorize', contract_error: 4017, message },
  });
  expect(read('output')).toContain(`digest=${digest}`);
  expect(read('output')).not.toContain('tx-hash');
  // Nothing was sent, so there is no change to wait for.
  expect(count('instance')).toBe(1);
});

test('is content when someone else sent the authorization first', async () => {
  const failed = () => (count('send') < 2 ? included('SUCCESS') : included('FAILED'));
  expect(await start({}, { find: failed })).toBe(true);
  expect(evidence()).toMatchObject({ digest, token: { header, payload, signature } });
  expect(evidence()).not.toHaveProperty('error');
  expect(evidence()).not.toHaveProperty('tx_hash');
  expect(read('summary')).toContain('already runs');
});

test('tells what became of a transaction that did not make it', async () => {
  const late = () => (count('send') < 2 ? included('SUCCESS') : missing());
  expect(await start({}, { find: late, instance: oldWasm })).toBe(false);
  expect(evidence()).toMatchObject({
    tx_hash: expect.stringMatching(/^[0-9a-f]{64}$/),
    error: { code: 'submit_failed', stage: 'submit' },
  });
});

test('waits for a node that lags behind', async () => {
  const lagging = () => (count('instance') < 5 ? oldWasm() : newWasm());
  expect(await start({}, { instance: lagging })).toBe(true);
  expect(evidence()).toMatchObject({ ledger: 1234 });
});

test('fails when the contract accepts the call but keeps its wasm', async () => {
  expect(await start({}, { instance: oldWasm })).toBe(false);
  expect(evidence()).toMatchObject({ ledger: 1234, error: { code: 'state_mismatch' } });
});

test('keeps the reason when the node goes down after the release was sent', async () => {
  const isDown = () => count('send') === 2;
  const down = () => {
    throw new TypeError('fetch failed');
  };
  const answers = {
    find: () => (isDown() ? down() : included('SUCCESS')),
    instance: () => (isDown() ? down() : oldWasm()),
  };
  expect(await start({}, answers)).toBe(false);
  expect(evidence()).toMatchObject({
    tx_hash: expect.stringMatching(/^[0-9a-f]{64}$/),
    error: { code: 'confirm_timeout', stage: 'submit' },
  });
});

test('stops before it spends anything when there is no such contract', async () => {
  expect(await start({}, { instance: nothing })).toBe(false);
  expect(evidence().error.message).toContain(`testnet has no contract ${vector.target}`);
  expect(others).toEqual([]);
});

test('stops before it spends anything when the job may not ask for tokens', async () => {
  expect(await start({ ACTIONS_ID_TOKEN_REQUEST_URL: '' })).toBe(false);
  expect(evidence().error).toMatchObject({ code: 'token_unavailable', stage: 'prepare' });
  expect(evidence().error.message).toContain('id-token: write');
  expect(others).toEqual([]);
});

test('tells how GitHub refused to give a token', async () => {
  tokenAnswer = () => new Response('', { status: 503 });
  expect(await start()).toBe(false);
  expect(evidence().error).toMatchObject({ code: 'token_unavailable', stage: 'token' });
  expect(evidence().error.message).toContain('HTTP 503');
  expect(requestsTo('token.test')).toHaveLength(3);
});

test('pays with a new account on testnet', async () => {
  const late = () => (count('account') < 3 ? nothing() : allAnswers({}).account());
  expect(await start({}, { account: late })).toBe(true);
  expect(requestsTo('friendbot.stellar.org')).toHaveLength(3);
  expect(sentTransactions()[1]?.source).not.toBe(feePayer.publicKey());
});

test('pays with the account that it is given', async () => {
  expect(await start({ 'INPUT_FEE-SECRET': feePayer.secret() })).toBe(true);
  expect(requestsTo('friendbot.stellar.org')).toEqual([]);
  expect(sentTransactions()[1]?.source).toBe(feePayer.publicKey());
});

describe('in the Stellar Registry', () => {
  const publish = {
    INPUT_CALL: 'registry-publish',
    'INPUT_REGISTRY-NAME': 'my-contract',
    'INPUT_REGISTRY-VERSION': '1.2.0',
  };
  const { account, target } = vector;
  /** The answer of a node that wants an approval of this call. */
  const wantsApprovalOf = (call: ContractCall) => () => {
    const rootInvocation = invocationOf(call);
    const approval = new xdr.SorobanAuthorizationEntry({ ...authorization(), rootInvocation });
    return simulated(xdr.ScVal.scvVoid(), [approval]);
  };
  const record = wantsApprovalOf(
    calls.registryPublish(target, 'my-contract', account, wasmHash, '1.2.0'),
  );
  const version = (hash: Uint8Array) => simulated(xdr.ScVal.scvBytes(hash));
  const free = () => refused(xdr.ScError.sceContract(1));
  const evidence = () => JSON.parse(read('nilkey-publish-evidence.json'));

  test.each([
    ['claims a name that nobody has', free],
    ['adds a version to a name', () => version(hash('the old wasm'))],
  ])('%s', async (_, before) => {
    const published = () => (count('send') < 2 ? before() : version(wasmHash));
    expect(await start(publish, { record, published })).toBe(true);

    expect(evidence()).toMatchObject({
      contract: target,
      call: 'registry-publish',
      registry_name: 'my-contract',
      registry_version: '1.2.0',
      wasm_hash: wasmHex,
      ledger: 1234,
    });
    expect(evidence()).not.toHaveProperty('error');
    expect(read('output')).toContain('evidence-path=nilkey-publish-evidence.json\n');
    expect(read('summary')).toContain('### Published');
    expect(read('summary')).toContain('`my-contract` 1.2.0');
    expect(count('instance')).toBe(0);
  });

  test('has nothing to do when the newest version is this wasm', async () => {
    expect(await start(publish, { record, published: () => version(wasmHash) })).toBe(true);
    expect(others).toEqual([]);
    expect(count('send')).toBe(0);
    expect(read('summary')).toContain('The newest version of `my-contract` is already');
  });

  test('fails when the Registry takes the call but publishes nothing', async () => {
    expect(await start(publish, { record, published: free })).toBe(false);
    expect(evidence()).toMatchObject({ ledger: 1234, error: { code: 'state_mismatch' } });
  });

  test.each(['REGISTRY-NAME', 'REGISTRY-VERSION'])('needs %s', async (name) => {
    expect(await start({ ...publish, [`INPUT_${name}`]: '' })).toBe(false);
    expect(evidence().error).toMatchObject({ code: 'invalid_input' });
    expect(evidence().error.message).toContain(`\`${name.toLowerCase()}\``);
    expect(others).toEqual([]);
  });

  // Its codes mean something else than those of a contract that somebody upgrades.
  test.each([
    [3, 'Somebody else has this name'],
    [5, 'a contract with this name'],
    [8, 'higher'],
    [11, 'this wasm already'],
  ])('says what the Registry means by %i', async (code, reason) => {
    const refusal = () => refused(xdr.ScError.sceContract(code));
    expect(await start(publish, { published: free, record: refusal })).toBe(false);
    expect(evidence().error).toMatchObject({ code: 'refused', contract_error: code });
    expect(evidence().error.message).toContain(`error ${code}`);
    expect(evidence().error.message).toContain(reason);

    await start({}, { instance: () => instance(target, hash('old')), record: refusal });
    expect(JSON.parse(read('nilkey-evidence.json')).error.message).not.toContain(reason);
  });

  describe('deploys a contract', () => {
    const deploy = { INPUT_CALL: 'registry-deploy', 'INPUT_REGISTRY-NAME': 'my-contract' };
    /** An earlier run may have published the wasm, so the Registry tells the version. */
    const newest =
      (wasm = wasmHash) =>
      () =>
        simulated(xdr.ScVal.scvVec([xdr.ScVal.scvString('0.1.7'), xdr.ScVal.scvBytes(wasm)]));
    const record = wantsApprovalOf(calls.registryDeploy(target, 'my-contract', account, '0.1.7'));
    const node = { newest: newest(), record };
    const deployed = registryContract(Networks.TESTNET, target, 'my-contract');
    const evidence = () => JSON.parse(read('nilkey-evidence.json'));
    /** What the network has at the address before and after this run sends its call. */
    const at = (before: () => unknown, after: () => unknown) => () =>
      count('send') < 2 ? before() : after();
    const ours = () => instance(deployed, wasmHash);

    test('that runs the published wasm', async () => {
      expect(await start(deploy, { ...node, instance: at(nothing, ours) })).toBe(true);

      expect(evidence()).toMatchObject({
        contract: target,
        call: 'registry-deploy',
        registry_name: 'my-contract',
        registry_version: '0.1.7',
        new_contract: deployed,
        wasm_hash: wasmHex,
        ledger: 1234,
      });
      expect(evidence()).not.toHaveProperty('error');
      expect(read('output')).toContain('evidence-path=nilkey-evidence.json\n');
      expect(read('summary')).toContain('### Deployed');
      expect(read('summary')).toContain('`my-contract` 0.1.7');
      expect(read('summary')).toContain(`/contract/${deployed}`);
      expect(new Set(contractsRead())).toEqual(new Set([deployed]));
    });

    test('only from the wasm that this run has built', async () => {
      const foreign = newest(hash('of somebody else'));
      expect(await start(deploy, { ...node, newest: foreign, instance: nothing })).toBe(false);
      expect(evidence().error).toMatchObject({ code: 'invalid_input' });
      expect(evidence().error.message).toContain('newest version of my-contract');
      expect(evidence().error.message).toContain('another name');
      expect(others).toEqual([]);
      expect(count('send')).toBe(0);
    });

    // Its admin can be somebody else, who took the name first.
    test.each([
      ['another wasm', () => instance(deployed, hash('of somebody else'))],
      ['the same wasm', ours],
    ])('not where one with %s is already', async (_, before) => {
      expect(await start(deploy, { ...node, instance: before })).toBe(false);
      expect(evidence().error).toMatchObject({ code: 'invalid_input' });
      expect(evidence().error.message).toContain(deployed);
      expect(evidence().error.message).toContain('delete `first-version: true`');
      expect(evidence().error.message).toContain('another name');
      expect(others).toEqual([]);
      expect(count('send')).toBe(0);
    });

    test('only with its own transaction, because others can deploy the same wasm', async () => {
      const find = () => (count('send') < 2 ? included('SUCCESS') : included('FAILED'));
      expect(await start(deploy, { ...node, instance: at(nothing, ours), find })).toBe(false);
      expect(evidence()).toMatchObject({
        tx_hash: expect.stringMatching(/^[0-9a-f]{64}$/),
        error: { code: 'submit_failed', stage: 'submit' },
      });
    });

    test('and fails when the Registry takes the call but the address stays empty', async () => {
      expect(await start(deploy, { ...node, instance: nothing })).toBe(false);
      expect(evidence()).toMatchObject({ ledger: 1234, error: { code: 'state_mismatch' } });
    });

    test('only by its name', async () => {
      expect(await start({ ...deploy, 'INPUT_REGISTRY-NAME': '' })).toBe(false);
      expect(evidence().error.message).toContain('`registry-name`');
    });
  });
});

/** The contracts whose code the action looked at, in this order. */
const contractsRead = () =>
  vi.mocked(fetch).mock.calls.flatMap(([, init]) => {
    const [key] = init?.body ? (JSON.parse(`${init.body}`).params.keys ?? []) : [];
    const entry = key && xdr.LedgerKey.fromXdr(key, 'base64');
    return entry?.type === 'contractData' ? [`${Address.fromScAddress(entry.value.contract)}`] : [];
  });
