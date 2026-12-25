import {
  Address,
  buildAuthorizationEntryPreimage,
  hash,
  type rpc,
  xdr,
} from '@stellar/stellar-sdk';
import { expect, test, vi } from 'vitest';
import { perchDigest, releaseAudience } from './digest.ts';
import { NilkeyError } from './errors.ts';
import {
  against,
  allAnswers,
  count,
  diagnostic,
  type FakeNode,
  feePayer,
  INSTRUCTIONS,
  included,
  ledgerTime,
  missing,
  NOW,
  RESOURCE_FEE,
  refused,
  rule,
  seconds,
  sentTransactions,
  simulated,
} from './fake-node.ts';
import {
  accepting,
  approval,
  approver,
  authorization,
  identity,
  jwt,
  vector,
  workflow,
} from './fake-release.ts';
import { type ReleaseInput, release } from './release.ts';

const { token, signed } = vector.authorizations[1];
const call = {
  contract: vector.target,
  function: 'upgrade',
  args: [
    xdr.ScVal.scvBytes(hash(Buffer.from(vector.wasm, 'hex'))),
    new Address(vector.account).toScVal(),
  ],
};

const { scvMap, scvString, scvSymbol, scvVec } = xdr.ScVal;

const run = (
  node: Partial<FakeNode> = {},
  getToken = async (_audience: string) => jwt,
  change: Partial<ReleaseInput> = {},
) =>
  against({ ...accepting, ...node }, vector.network_passphrase, (server: rpc.Server) =>
    release({
      rpc: server,
      passphrase: vector.network_passphrase,
      account: vector.account,
      ruleId: vector.rule_id,
      call,
      feePayer,
      getToken,
      ...change,
    }),
  );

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

test('sends the approval of a person along with the token of the run', async () => {
  const { approved, authorizations } = vector;
  const getToken = async () => authorizations[0].token.join('.');
  const twoSigners = () => simulated(rule(workflow, approver));
  await run({ rule: twoSigners }, getToken, { approval: approval() });

  const [operation] = sentTransactions()[0]?.operations ?? [];
  if (operation?.type !== 'invokeHostFunction') throw new Error('not a call');
  const sent = operation.auth?.map((entry) => entry.toXdr('hex'));
  expect(sent).toEqual([approved.signed, approved.approval]);
});

test('leaves it to the contract to refuse a release that nobody approved', async () => {
  const { error } = await run({
    rule: () => simulated(rule(workflow, approver)),
    enforce: () => refused(xdr.ScError.sceContract(4105)),
  });
  expect(error).toMatchObject({ code: 'refused', stage: 'authorize', contractError: 4105 });
  expect(count('send')).toBe(0);
});

test('stops before asking for a token when the approval is for another release', async () => {
  const getToken = vi.fn(async () => jwt);
  const { error } = await run({}, getToken, { approval: approval(), ruleId: 2 });
  expect(error).toMatchObject({ code: 'approval_mismatch', stage: 'prepare' });
  expect(getToken).not.toHaveBeenCalled();
});

/** What a Perch account tells about itself, as far as the SDK reads it. */
const signs = (digest: string) => () =>
  simulated(
    scvMap([new xdr.ScMapEntry({ key: scvSymbol('auth_digest'), val: scvString(digest) })]),
  );

test('signs what a Perch account asks for', async () => {
  const getToken = vi.fn(async () => jwt);
  await run({ capabilities: signs('addr_oz_v1') }, getToken);

  const preimage = buildAuthorizationEntryPreimage(authorization(), 60, vector.network_passphrase);
  const digest = perchDigest(vector.account, vector.rule_id, hash(preimage.toXdr()));
  expect(getToken.mock.calls).toEqual([[releaseAudience(digest)]]);
  expect(sentTransactions()).toHaveLength(1);
});

test('stops before asking for a token when it is not clear what the account wants signed', async () => {
  const getToken = vi.fn(async () => jwt);
  const { error } = await run({ capabilities: signs('addr_oz_v9') }, getToken);
  expect(error).toMatchObject({ code: 'account_unsupported', stage: 'prepare' });
  expect(error.message).toContain('addr_oz_v9');

  const down = () => {
    throw new TypeError('fetch failed');
  };
  const { error: outage } = await run({ capabilities: down }, getToken);
  expect(outage).toMatchObject({ code: 'rpc_unavailable', stage: 'prepare' });
  expect(getToken).not.toHaveBeenCalled();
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
    [entry, ofTheFeePayer],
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
    code: 'refused',
    stage: 'prepare',
    contractError: 3000,
  });

  for (const signers of [[], [approver], [workflow, workflow]]) {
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

test('asks GitHub again when it does not answer', async () => {
  const getToken = vi
    .fn(async () => jwt)
    .mockRejectedValueOnce(new Error('HTTP 503'))
    .mockRejectedValueOnce(new Error('HTTP 503'));
  expect((await run({}, getToken)).receipt).toMatchObject({ token: jwt });
  expect(getToken).toHaveBeenCalledTimes(3);
});

test('reports the code of the contract that refuses the token', async () => {
  const { sceContract, sceAuth } = xdr.ScError;
  const invalidAction = xdr.ScErrorCode.scecInvalidAction;
  // A contract may recover from an earlier error, so the last code is the reason.
  const errors = [sceContract(7), sceContract(4017), sceAuth(invalidAction)];
  const { error } = await run({ enforce: () => refused(...errors) });
  expect(error).toMatchObject({
    code: 'refused',
    stage: 'authorize',
    contractError: 4017,
    attempt: { token: jwt, identity: new Uint8Array(identity) },
  });
  expect(count('send')).toBe(0);
});

test('shows the message of the host when no contract gave a code', async () => {
  const { error } = await run({ enforce: () => refused() });
  expect(error).toMatchObject({ code: 'refused', contractError: undefined });
  expect(error.message).toBe('HostError: Error(Auth, InvalidAction)');
});

test('adds the first thing that went wrong to the message of the host', async () => {
  const { scvString, scvAddress } = xdr.ScVal;
  const { scecExistingValue, scecInvalidAction } = xdr.ScErrorCode;
  // As testnet reports an authorization that was used before.
  const used = scvVec([
    scvString('nonce already exists for address'),
    scvAddress(new Address(vector.account).toScAddress()),
  ]);
  const events = [
    diagnostic(xdr.ScError.sceAuth(scecExistingValue), used),
    diagnostic(
      xdr.ScError.sceAuth(scecInvalidAction),
      scvString('escalating error to VM trap from failed host function call: require_auth'),
    ),
  ];
  const { error } = await run({ enforce: () => ({ ...refused(), events }) });
  expect(error.message).toBe(
    'HostError: Error(Auth, InvalidAction): nonce already exists for address',
  );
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
  const send = () => (count('send') < 3 ? busy() : { status: 'PENDING', ...ledgerTime() });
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
    Object.entries(allAnswers(accepting)).map(([method, answer]) => [method, flaky(answer)]),
  );
  expect((await run(node)).receipt).toMatchObject({ ledger: 1234 });
});
