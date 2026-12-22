import {
  Address,
  buildAuthorizationEntryPreimage,
  hash,
  inspectAuthEntry,
  Keypair,
  Networks,
  scValToNative,
  xdr,
} from '@stellar/stellar-sdk';
import { expect, test, vi } from 'vitest';
import type { ContractCall } from './call.ts';
import {
  address,
  against,
  count,
  type FakeNode,
  feePayer,
  rule,
  sentTransactions,
  simulated,
} from './fake-node.ts';
import { type EntrySigner, keypairSigner, ownerCall } from './owner.ts';

const PASSPHRASE = Networks.TESTNET;
const account = 'CAD2WHJPTYKGGQUCXUM4J2SAJXAO6VHGOKK6IXOZKMBQN2YDCZ4Z27XY';
const keypair = (seed: number) => Keypair.fromRawEd25519Seed(Buffer.alloc(32, seed));
const owner = keypair(1);
const revoke: ContractCall = {
  contract: account,
  function: 'remove_context_rule',
  args: [xdr.ScVal.scvU32(1)],
};

const { scvBytes, scvMap, scvSymbol, scvU32, scvVec, scvVoid } = xdr.ScVal;
const delegated = (id: string) => scvVec([scvSymbol('Delegated'), address(id)]);
const struct = (fields: Record<string, xdr.ScVal>) =>
  scvMap(
    Object.entries(fields).map(([key, val]) => new xdr.ScMapEntry({ key: scvSymbol(key), val })),
  );
const invocation = (contract: string, functionName: string, args: xdr.ScVal[]) =>
  new xdr.SorobanAuthorizedInvocation({
    function: xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(
      new xdr.InvokeContractArgs({
        contractAddress: new Address(contract).toScAddress(),
        functionName,
        args,
      }),
    ),
    subInvocations: [],
  });
const revocation = invocation(revoke.contract, revoke.function, revoke.args);
const newOwner = keypair(9);
const handover: ContractCall = {
  contract: account,
  function: 'set_owner',
  args: [address(newOwner.publicKey())],
};
const takeover = invocation(handover.contract, handover.function, handover.args);
const askedOf = (id: string, rootInvocation = revocation, nonce = 5n) =>
  new xdr.SorobanAuthorizationEntry({
    credentials: xdr.SorobanCredentials.sorobanCredentialsAddressV2(
      new xdr.SorobanAddressCredentials({
        address: new Address(id).toScAddress(),
        nonce,
        signatureExpirationLedger: 0,
        signature: scvVoid(),
      }),
    ),
    rootInvocation,
  });

const healthy = {
  rule: (): unknown => simulated(rule(delegated(owner.publicKey()))),
  record: (): unknown => simulated(scvVoid(), [askedOf(account)]),
};
const run = (
  node: Partial<FakeNode> = {},
  signEntry: EntrySigner = keypairSigner(PASSPHRASE, owner),
  call = revoke,
) =>
  against({ ...healthy, ...node }, PASSPHRASE, (rpc) =>
    ownerCall({ rpc, passphrase: PASSPHRASE, account, call, signEntry, feePayer }),
  );

/** Signs for the owner and for the new one, each with their own key. */
const bothOwners = () =>
  vi.fn<EntrySigner>(async (entry, validUntilLedger) => {
    const signer = inspectAuthEntry(entry).address === newOwner.publicKey() ? newOwner : owner;
    return keypairSigner(PASSPHRASE, signer)(entry, validUntilLedger);
  });

/** The authorizations of the only transaction that was sent. */
function sentAuthorizations() {
  const [transaction, ...others] = sentTransactions();
  expect(others).toEqual([]);
  const [operation] = transaction?.operations ?? [];
  if (operation?.type !== 'invokeHostFunction') throw new Error('not a call');
  return (operation.auth ?? []).map((entry) => {
    const { signature, signatureExpirationLedger } = entry.credentials
      .value as xdr.SorobanAddressCredentials;
    const preimage = buildAuthorizationEntryPreimage(entry, signatureExpirationLedger, PASSPHRASE);
    const { address, invocation } = inspectAuthEntry(entry);
    return { address, invocation, signature, payload: hash(preimage.toXdr()) };
  });
}

type Authorization = ReturnType<typeof sentAuthorizations>[number];

function expectApproval(
  ofAccount: Authorization | undefined,
  ofOwner: Authorization | undefined,
  owner: Keypair,
  call: xdr.SorobanAuthorizedInvocation,
) {
  // The account learns that the owner approves this under rule 0.
  expect(ofAccount?.address).toBe(account);
  expect(ofAccount?.invocation.equals(call)).toBe(true);
  const signature = struct({
    context_rule_ids: scvVec([scvU32(0)]),
    signers: scvMap([
      new xdr.ScMapEntry({ key: delegated(owner.publicKey()), val: scvBytes(Buffer.alloc(0)) }),
    ]),
  });
  expect(ofAccount?.signature.toXdr('base64')).toBe(signature.toXdr('base64'));

  // It then asks the owner, who has signed exactly that question.
  const question = struct({
    account: address(account),
    context_rule_ids: scvVec([scvU32(0)]),
    signature_payload: scvBytes(ofAccount?.payload ?? new Uint8Array()),
  });
  expect(ofOwner?.address).toBe(owner.publicKey());
  expect(ofOwner?.invocation.equals(invocation(account, '__check_auth', [question]))).toBe(true);
  const [signed, ...more] = scValToNative(ofOwner?.signature ?? scvVoid());
  expect(more).toEqual([]);
  expect(Buffer.from(signed.public_key)).toEqual(Buffer.from(owner.rawPublicKey()));
  expect(owner.verify(ofOwner?.payload ?? new Uint8Array(), signed.signature)).toBe(true);
}

test('makes a call that the owner signs', async () => {
  const { receipt } = await run();
  expect(receipt).toMatchObject({ ledger: 1234, fee: 4_321_000n });

  const [ofAccount, ofOwner, ...others] = sentAuthorizations();
  expect(others).toEqual([]);
  expectApproval(ofAccount, ofOwner, owner, revocation);
});

test('hands the account over when the old and the new owner sign, in this order', async () => {
  const twice = [askedOf(account, takeover, 6n), askedOf(account, takeover, 7n)];
  await run({ record: () => simulated(scvVoid(), twice) }, bothOwners(), handover);

  const [first, ofOwner, second, ofNewOwner, ...others] = sentAuthorizations();
  expect(others).toEqual([]);
  expectApproval(first, ofOwner, owner, takeover);
  expectApproval(second, ofNewOwner, newOwner, takeover);
});

test('needs one approval for the `set_owner` of another contract', async () => {
  const contract = 'CBKYA6QL7S3MO2QD77JQKOGRT5BIWE3FL3GPUYTGQU6TRFRUTATT5QNU';
  const asked = askedOf(account, invocation(contract, handover.function, handover.args));
  const call = { ...handover, contract };
  const { error } = await run({ record: () => simulated(scvVoid(), [asked]) }, undefined, call);
  expect(error).toBeUndefined();
  expect(sentAuthorizations()).toHaveLength(2);
});

test('orders the signatures of an owner with several keys', async () => {
  const keys = [keypair(1), keypair(2), keypair(3), keypair(4)];
  await run({}, keypairSigner(PASSPHRASE, ...keys));

  const { signature, payload } = sentAuthorizations()[1] ?? {};
  const signatures: { public_key: Uint8Array; signature: Uint8Array }[] = scValToNative(
    signature ?? scvVoid(),
  );
  // The network refuses signatures that are not in the order of their keys.
  const hex = signatures.map(({ public_key }) => Buffer.from(public_key).toString('hex'));
  const given = keys.map((key) => Buffer.from(key.rawPublicKey()).toString('hex'));
  expect(given).not.toEqual([...given].sort());
  expect(hex).toEqual([...given].sort());
  for (const { public_key, signature } of signatures) {
    const key = keys.find((key) => Buffer.from(key.rawPublicKey()).equals(public_key));
    expect(key?.verify(payload ?? new Uint8Array(), signature)).toBe(true);
  }
});

test('asks everyone who has to approve the call', async () => {
  const signEntry = bothOwners();
  const both = [askedOf(newOwner.publicKey()), askedOf(account)];
  await run({ record: () => simulated(scvVoid(), both) }, signEntry);

  expect(signEntry).toHaveBeenCalledTimes(2);
  const signers = sentAuthorizations().map(({ address }) => address);
  expect(signers.sort()).toEqual([account, owner.publicKey(), newOwner.publicKey()].sort());
});

test('leaves the approval of the fee payer to the signature of the transaction', async () => {
  const ofFeePayer = new xdr.SorobanAuthorizationEntry({
    credentials: xdr.SorobanCredentials.sorobanCredentialsSourceAccount(),
    rootInvocation: revocation,
  });
  const signEntry = vi.fn(keypairSigner(PASSPHRASE, owner));
  await run({ record: () => simulated(scvVoid(), [askedOf(account), ofFeePayer]) }, signEntry);
  expect(signEntry).toHaveBeenCalledTimes(1);
  expect(count('send')).toBe(1);
});

test('signs nothing when the node asks for approval of something else', async () => {
  const nested = new xdr.SorobanAuthorizedInvocation({
    function: revocation.function,
    subInvocations: [takeover],
  });
  const ofAccount = askedOf(account, takeover);
  const unexpected: [ContractCall, xdr.SorobanAuthorizationEntry[]][] = [
    [revoke, []],
    [revoke, [askedOf(owner.publicKey())]],
    [revoke, [ofAccount]],
    [revoke, [askedOf(account, nested)]],
    [revoke, [askedOf(account), askedOf(owner.publicKey(), takeover)]],
    [revoke, [askedOf(account), askedOf(account)]],
    [handover, [ofAccount]],
    [handover, [ofAccount, ofAccount, ofAccount]],
  ];
  for (const [call, auth] of unexpected) {
    const signEntry = vi.fn(keypairSigner(PASSPHRASE, owner));
    const { error } = await run({ record: () => simulated(scvVoid(), auth) }, signEntry, call);
    expect(error).toMatchObject({ code: 'unexpected_authorization', stage: 'prepare' });
    expect(signEntry).not.toHaveBeenCalled();
  }
  expect(count('send')).toBe(0);
});

test('stops when rule 0 does not belong to one address', async () => {
  const workflow = scvVec([scvSymbol('External'), address(account), scvBytes(Buffer.alloc(135))]);
  const someone = delegated(owner.publicKey());
  for (const signers of [[], [workflow], [someone, delegated(feePayer.publicKey())]]) {
    const { error } = await run({ rule: () => simulated(rule(...signers)) });
    expect(error).toMatchObject({ code: 'rule_unsupported', stage: 'prepare' });
  }
});
