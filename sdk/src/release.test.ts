import { readFileSync } from 'node:fs';
import {
  Address,
  hash,
  Keypair,
  rpc,
  SorobanDataBuilder,
  type Transaction,
  TransactionBuilder,
  xdr,
} from '@stellar/stellar-sdk';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { NilkeyError } from './errors.ts';
import { release } from './release.ts';

// The contract tests accept this authorization.
const { release: vector } = JSON.parse(
  readFileSync(new URL('../../testdata/vectors.json', import.meta.url), 'utf8'),
);
const { unsigned, token, signed } = vector.authorizations[1];

const NOW = 1_798_000_000;
const RESOURCE_FEE = 5_000_000;
const INSTRUCTIONS = 33_000_000;
const feePayer = Keypair.fromRawEd25519Seed(Buffer.alloc(32, 7));
const identity = Buffer.from(vector.identity, 'hex');
const jwt = token.join('.');
const call = {
  contract: vector.target,
  function: 'upgrade',
  args: [
    xdr.ScVal.scvBytes(hash(Buffer.from(vector.wasm, 'hex'))),
    new Address(vector.account).toScVal(),
  ],
};

const { scvSymbol, scvVec, scvBytes, scvError, scvMap } = xdr.ScVal;
const address = (id: string) => new Address(id).toScVal();
const workflow = scvVec([scvSymbol('External'), address(vector.verifier), scvBytes(identity)]);
const rule = (...signers: xdr.ScVal[]) =>
  scvMap([new xdr.ScMapEntry({ key: scvSymbol('signers'), val: scvVec(signers) })]);
const authorization = () => xdr.SorobanAuthorizationEntry.fromXdr(unsigned, 'hex');

// ---- A node, as seen on the wire ----

const simulated = (retval: xdr.ScVal, auth: xdr.SorobanAuthorizationEntry[] = []) => ({
  latestLedger: 0,
  transactionData: new SorobanDataBuilder()
    .setResources(INSTRUCTIONS, 0, 0)
    .setResourceFee(RESOURCE_FEE)
    .build()
    .toXdr('base64'),
  minResourceFee: `${RESOURCE_FEE}`,
  results: [{ auth: auth.map((entry) => entry.toXdr('base64')), xdr: retval.toXdr('base64') }],
});

const refused = (...errors: xdr.ScError[]) => ({
  latestLedger: 0,
  error: 'HostError: Error(Auth, InvalidAction)\n\nEvent log (newest first):\n   0: ...',
  events: errors.map((error) => {
    const topics = [scvSymbol('error'), scvError(error)];
    const event = new xdr.ContractEvent({
      ext: xdr.ExtensionPoint.v0(),
      contractId: null,
      type: xdr.ContractEventType.diagnostic,
      body: xdr.ContractEventBody.v0(
        new xdr.ContractEventV0({ topics, data: xdr.ScVal.scvVoid() }),
      ),
    });
    return new xdr.DiagnosticEvent({ inSuccessfulContractCall: false, event }).toXdr('base64');
  }),
});

const ledgerTime = () => ({ latestLedger: 0, latestLedgerCloseTime: `${seconds()}` });
const missing = () => ({ status: 'NOT_FOUND', ...ledgerTime() });
const included = (status: 'SUCCESS' | 'FAILED') => {
  const result =
    status === 'SUCCESS'
      ? xdr.TransactionResultResult.txSuccess([])
      : xdr.TransactionResultResult.txFailed([]);
  return {
    status,
    ledger: 1234,
    ...ledgerTime(),
    envelopeXdr: sentTransactions()[0]?.toXdr(),
    resultXdr: new xdr.TransactionResult({
      feeCharged: 4_321_000n,
      result,
      ext: xdr.TransactionResultExt.v0(),
    }).toXdr('base64'),
    resultMetaXdr: xdr.TransactionMeta.v4(
      new xdr.TransactionMetaV4({
        ext: xdr.ExtensionPoint.v0(),
        txChangesBefore: [],
        operations: [],
        txChangesAfter: [],
        sorobanMeta: null,
        events: [],
        diagnosticEvents: [],
      }),
    ).toXdr('base64'),
  };
};

const healthy = {
  account: (): unknown => {
    const accountId = feePayer.xdrPublicKey();
    const entry = new xdr.AccountEntry({
      accountId,
      balance: 10_000_000_000n,
      seqNum: 41n,
      numSubEntries: 0,
      inflationDest: null,
      flags: 0,
      homeDomain: '',
      thresholds: Buffer.from([1, 0, 0, 0]),
      signers: [],
      ext: xdr.AccountEntryExt.v0(),
    });
    const key = xdr.LedgerKey.account(new xdr.LedgerKeyAccount({ accountId }));
    const data = xdr.LedgerEntryData.account(entry);
    return {
      latestLedger: 0,
      entries: [{ key: key.toXdr('base64'), xdr: data.toXdr('base64') }],
    };
  },
  rule: (): unknown => simulated(rule(workflow)),
  record: (): unknown => simulated(xdr.ScVal.scvVoid(), [authorization()]),
  enforce: (): unknown => simulated(xdr.ScVal.scvVoid()),
  send: (): unknown => ({ status: 'PENDING', ...ledgerTime() }),
  find: (): unknown => included('SUCCESS'),
};
type Node = typeof healthy;

const seconds = () => Math.floor(Date.now() / 1000);
let requests: { method: keyof Node; transaction?: Transaction }[] = [];
const count = (method: keyof Node) => requests.filter((r) => r.method === method).length;
const sentTransactions = () =>
  requests.flatMap((r) => (r.method === 'send' && r.transaction ? [r.transaction] : []));

/** Which of the answers above a request gets. */
function describe(method: string, transaction?: Transaction): keyof Node {
  if (method === 'getLedgerEntries') return 'account';
  if (method === 'sendTransaction') return 'send';
  if (method === 'getTransaction') return 'find';
  const [operation] = transaction?.operations ?? [];
  if (operation?.type !== 'invokeHostFunction') throw new Error(`unexpected ${method}`);
  const invocation = operation.func.value as xdr.InvokeContractArgs;
  if (`${invocation.functionName}` === 'get_context_rule') return 'rule';
  return operation.auth?.length ? 'enforce' : 'record';
}

/** Runs a release until it ends, however long it waits. */
async function run(node: Partial<Node> = {}, getToken = async (_audience: string) => jwt) {
  vi.stubGlobal('fetch', async (_url: string, init: { body: string }) => {
    const { method, params } = JSON.parse(init.body);
    const transaction =
      params.transaction &&
      (TransactionBuilder.fromXdr(params.transaction, vector.network_passphrase) as Transaction);
    const request = { method: describe(method, transaction), transaction };
    requests.push(request);
    return Response.json({ result: { ...healthy, ...node }[request.method]() });
  });
  const outcome = release({
    rpc: new rpc.Server('https://node.test'),
    passphrase: vector.network_passphrase,
    account: vector.account,
    ruleId: vector.rule_id,
    call,
    feePayer,
    getToken,
  }).then(
    (receipt) => ({ receipt, error: undefined }),
    (error) => ({ receipt: undefined, error }),
  );
  await vi.runAllTimersAsync();
  return outcome;
}

beforeEach(() => {
  requests = [];
  vi.useFakeTimers({ now: NOW * 1000 });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

// ---- Tests ----

test('releases a contract with one token', async () => {
  const getToken = vi.fn(async () => jwt);
  const { receipt } = await run({}, getToken);

  const { aud } = JSON.parse(Buffer.from(token[1], 'base64url').toString());
  expect(getToken.mock.calls).toEqual([[aud]]);

  const [transaction, ...others] = sentTransactions();
  expect(others).toEqual([]);
  const [operation] = transaction?.operations ?? [];
  if (!transaction || operation?.type !== 'invokeHostFunction') throw new Error('not a call');
  expect(operation.auth?.map((entry) => entry.toXdr('hex'))).toEqual([signed]);
  expect(transaction.fee).toBe(`${100_000 + RESOURCE_FEE}`);
  expect(transaction.timeBounds?.maxTime).toBe(`${NOW + 120}`);
  const signature = transaction.signatures[0]?.signature;
  expect(signature && feePayer.verify(transaction.hash(), signature.toBytes())).toBe(true);

  expect(receipt).toEqual({
    txHash: Buffer.from(transaction.hash()).toString('hex'),
    ledger: 1234,
    fee: 4_321_000n,
    instructions: INSTRUCTIONS,
    identity: new Uint8Array(identity),
    audience: aud,
    digest: new Uint8Array(Buffer.from(aud.slice(-64), 'hex')),
    token: jwt,
  });
});

test('stops before asking for a token when more than the release would be signed', async () => {
  const entry = authorization();
  const { credentials, rootInvocation } = entry;
  const nested = new xdr.SorobanAuthorizedInvocation({
    function: rootInvocation.function,
    subInvocations: [rootInvocation],
  });
  const other = new xdr.SorobanAuthorizedInvocation({
    function: xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(
      new xdr.InvokeContractArgs({
        contractAddress: new Address(vector.target).toScAddress(),
        functionName: 'set_admin',
        args: call.args,
      }),
    ),
    subInvocations: [],
  });
  const withInvocation = (root: xdr.SorobanAuthorizedInvocation) =>
    new xdr.SorobanAuthorizationEntry({ credentials, rootInvocation: root });
  const ofTheFeePayer = new xdr.SorobanAuthorizationEntry({
    credentials: xdr.SorobanCredentials.sorobanCredentialsSourceAccount(),
    rootInvocation,
  });

  const unexpected = [
    [],
    [entry, entry],
    [withInvocation(nested)],
    [withInvocation(other)],
    [ofTheFeePayer],
  ];
  for (const auth of unexpected) {
    const getToken = vi.fn(async () => jwt);
    const { error } = await run({ record: () => simulated(xdr.ScVal.scvVoid(), auth) }, getToken);
    expect(error).toBeInstanceOf(NilkeyError);
    expect(error).toMatchObject({ code: 'unexpected_authorization', stage: 'prepare' });
    expect(getToken).not.toHaveBeenCalled();
  }
  expect(count('send')).toBe(0);
});

test('stops before asking for a token when the rule cannot be used', async () => {
  const getToken = vi.fn(async () => jwt);
  const revoked = refused(xdr.ScError.sceContract(3000));
  expect((await run({ rule: () => revoked }, getToken)).error).toMatchObject({
    code: 'refused_onchain',
    stage: 'prepare',
    contractError: 3000,
  });

  const delegated = scvVec([scvSymbol('Delegated'), address(vector.account)]);
  for (const signers of [[], [delegated], [workflow, delegated]]) {
    const { error } = await run({ rule: () => simulated(rule(...signers)) }, getToken);
    expect(error).toMatchObject({ code: 'rule_unsupported', stage: 'prepare' });
  }
  expect(getToken).not.toHaveBeenCalled();
});

test('names the fee payer when it has no account', async () => {
  const { error } = await run({ account: () => ({ latestLedger: 0, entries: [] }) });
  expect(error).toMatchObject({ code: 'fee_payer_unfunded', stage: 'prepare' });
  expect(error.message).toContain(feePayer.publicKey());
});

test('tells that GitHub gave no token', async () => {
  const { error } = await run({}, async () => {
    throw new Error('id-token permission is missing');
  });
  expect(error).toMatchObject({ code: 'token_unavailable', stage: 'token' });
  expect(error.message).toContain('id-token permission is missing');
  expect(count('send')).toBe(0);
});

test('reports the code of the contract that refuses the token', async () => {
  const { sceContract, sceAuth } = xdr.ScError;
  const invalidAction = xdr.ScErrorCode.scecInvalidAction;
  // A contract may recover from an earlier error, so the last code is the reason.
  const errors = [sceContract(7), sceContract(4017), sceAuth(invalidAction)];
  const { error } = await run({ enforce: () => refused(...errors) });
  expect(error).toMatchObject({
    code: 'refused_onchain',
    stage: 'authorize',
    contractError: 4017,
    attempt: { token: jwt, identity: new Uint8Array(identity) },
  });
  expect(count('send')).toBe(0);
});

test('shows the message of the host when no contract gave a code', async () => {
  const { error } = await run({ enforce: () => refused() });
  expect(error).toMatchObject({ code: 'refused_onchain', contractError: undefined });
  expect(error.message).toBe('HostError: Error(Auth, InvalidAction)');
});

test('waits for a transaction that enters a late ledger', async () => {
  const { receipt } = await run({
    find: () => (seconds() < NOW + 110 ? missing() : included('SUCCESS')),
  });
  expect(receipt).toMatchObject({ ledger: 1234 });
  expect(sentTransactions()).toHaveLength(1);
});

test('reports a transaction that expired or failed', async () => {
  const expired = await run({ find: missing });
  expect(expired.error).toMatchObject({ code: 'submit_failed', stage: 'submit' });
  expect(expired.error.message).toContain('expired');
  expect(seconds()).toBeLessThan(NOW + 130);

  const failed = await run({ find: () => included('FAILED') });
  expect(failed.error).toMatchObject({
    code: 'submit_failed',
    txHash: expect.stringMatching(/^[0-9a-f]{64}$/),
    attempt: { token: jwt },
  });
});

const rejected = () => ({
  status: 'ERROR',
  errorResultXdr: new xdr.TransactionResult({
    feeCharged: 100n,
    result: xdr.TransactionResultResult.txBadSeq(),
    ext: xdr.TransactionResultExt.v0(),
  }).toXdr('base64'),
});

test('sends again while the node is busy', async () => {
  const busy = () => ({ status: 'TRY_AGAIN_LATER', ...ledgerTime() });
  const send = () => (count('send') < 3 ? busy() : healthy.send());
  const find = () => (count('send') < 3 ? missing() : included('SUCCESS'));
  expect((await run({ send, find })).receipt).toMatchObject({ ledger: 1234 });
  expect(new Set(sentTransactions().map((tx) => tx.toXdr())).size).toBe(1);
});

test('tells why the network rejects a transaction', async () => {
  const { error } = await run({ send: rejected, find: missing });
  expect(error).toMatchObject({ code: 'submit_failed', stage: 'submit' });
  expect(error.message).toContain('txBadSeq');
  expect(count('send')).toBe(1);
});

test('finds a transaction that was sent although the answer got lost', async () => {
  const send = () => {
    if (count('send') === 1) throw new TypeError('socket hang up');
    return rejected();
  };
  expect((await run({ send })).receipt).toMatchObject({ ledger: 1234 });
});

test('does not guess the result when the node stops answering', async () => {
  const down = () => {
    throw new TypeError('fetch failed');
  };
  expect((await run({ find: down })).error).toMatchObject({
    code: 'confirm_timeout',
    stage: 'submit',
    txHash: expect.stringMatching(/^[0-9a-f]{64}$/),
  });
  expect(seconds()).toBeGreaterThan(NOW + 120);

  const { error } = await run({ record: down });
  expect(error).toMatchObject({ code: 'rpc_unavailable', stage: 'prepare' });
  expect(error.message).toContain('fetch failed');
});

test('survives a node that fails now and then', async () => {
  let turn = 0;
  const flaky =
    <T>(answer: () => T) =>
    () => {
      if (turn++ % 2 === 0) throw new TypeError('fetch failed');
      return answer();
    };
  const node = Object.fromEntries(
    Object.entries(healthy).map(([method, answer]) => [method, flaky(answer)]),
  );
  expect((await run(node)).receipt).toMatchObject({ ledger: 1234 });
});
