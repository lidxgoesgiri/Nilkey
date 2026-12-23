import { readFileSync } from 'node:fs';
import {
  Account,
  Address,
  Asset,
  hash,
  Networks,
  Operation,
  type Transaction,
  TransactionBuilder,
  xdr,
} from '@stellar/stellar-sdk';
import { expect, test } from 'vitest';
import { feePayer } from './fake-node.ts';
import { inspectRelease, inspectToken, type ReleaseRecord } from './inspect.ts';

const readJson = (name: string) =>
  JSON.parse(readFileSync(new URL(`../../testdata/${name}`, import.meta.url), 'utf8'));

// ---- Tokens: the contract and this code have to agree ----

interface Vector {
  name: string;
  /** The error of the contract, or null when it accepts the token. */
  code: number | null;
  hash: string;
  identity: string;
  ledger_time: number;
  token: string[];
}
const vectors = readJson('vectors.json');
const keysOf = (keys: { kid_hash: string; modulus: string }[]) =>
  keys.map(({ kid_hash, modulus }) => ({
    kidHash: Buffer.from(kid_hash, 'hex'),
    modulus: Buffer.from(modulus, 'hex'),
  }));

/** The check that covers an error of the verifier. */
function checkOf(code: number) {
  if (code <= 4007) return 'signature';
  if (code === 4009) return 'audience';
  return code <= 4018 ? 'identity' : 'time';
}
const failedChecks = (checks: Record<string, boolean>) =>
  Object.entries(checks).flatMap(([check, passed]) => (passed ? [] : [check]));

// The other vectors have an input that no transaction of an accepted release can contain.
const readable = vectors.verify.filter(({ code }: Vector) => code === null || code >= 4005);
test.each<Vector>(readable)('agrees with the verifier about $name', async (vector) => {
  const { checks } = await inspectToken({
    token: vector.token.join('.'),
    identity: Buffer.from(vector.identity, 'hex'),
    hash: Buffer.from(vector.hash, 'hex'),
    closedAt: vector.ledger_time,
    issuerKeys: keysOf(vectors.issuer_keys),
  });
  const expected = vector.code === null ? [] : [checkOf(vector.code)];
  // This one changes the repository in a signed token, so it breaks two rules.
  if (vector.name === 'claims_edited_after_signing') expected.push('identity');
  expect(failedChecks(checks)).toEqual(expected);
});

// ---- A release that a workflow run signed on testnet ----

const recorded = readJson('releases/github.json');
const release: ReleaseRecord = {
  passphrase: Networks.TESTNET,
  envelope: recorded.envelope,
  event: {
    topic: recorded.event.topic.map((topic: string) => xdr.ScVal.fromXdr(topic, 'base64')),
    value: xdr.ScVal.fromXdr(recorded.event.value, 'base64'),
  },
  closedAt: recorded.closed_at,
  issuerKeys: keysOf(recorded.issuer_keys),
};
const allPassed = { signature: true, audience: true, identity: true, time: true, call: true };

test('confirms a release from what the network recorded', async () => {
  const { account, ruleId, call, keyId, claims, checks } = await inspectRelease(release);
  expect(checks).toEqual(allPassed);
  expect({ account, ruleId, contract: call.contract, function: call.function }).toEqual({
    account: 'CDWOFXNJ6DEAUDXI6XLGR3GIU2RBRSCNQO24AWTI5G5ZJ36ZWGQCOT4C',
    ruleId: 1,
    contract: 'CCE2UYBYBM55TGEUNFTQIZCUHMM42X6JE7BK3VABCA5JNCONEZ3XILKT',
    function: 'upgrade',
  });
  expect(call.args.map((arg) => arg.type)).toEqual(['scvBytes', 'scvAddress']);
  expect(keyId).toBe('38826b17-6a30-5f9b-b169-8beb8202f723');
  expect(claims).toMatchObject({ run_id: '51296768141', repository: 'lidxgoesgiri/Nilkey' });
});

test('confirms a release through a Perch account', async () => {
  const { envelope, closed_at, issuer_keys } = readJson('releases/perch.json');
  const { account, ruleId, checks } = await inspectRelease({
    passphrase: Networks.TESTNET,
    envelope,
    closedAt: closed_at,
    issuerKeys: keysOf(issuer_keys),
  });
  expect(checks).toEqual(allPassed);
  expect({ account, ruleId }).toEqual({
    account: 'CB5SSH4LRUSU6DQR6AFRT6IVMSZOWE73JKSIR56XIXHOLFOWLHGSC3A5',
    ruleId: 1,
  });
});

const { operations } = TransactionBuilder.fromXdr(
  recorded.envelope,
  Networks.TESTNET,
) as Transaction;
const [upgrade] = operations;
if (upgrade?.type !== 'invokeHostFunction' || !upgrade.auth?.[0]) throw new Error('not a release');
const [entry] = upgrade.auth;
if (entry.credentials.type !== 'sorobanCredentialsAddressV2') throw new Error('not V2');
const credentials = entry.credentials.value;

/** A transaction of someone else, who calls their own contract with these authorizations. */
function sentByOthers(...auth: xdr.SorobanAuthorizationEntry[]) {
  const contract = 'CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC';
  const operation = Operation.invokeContractFunction({
    contract,
    function: 'relay',
    args: [],
    auth,
  });
  const source = new Account(feePayer.publicKey(), '1');
  return new TransactionBuilder(source, { fee: '100', networkPassphrase: Networks.TESTNET })
    .addOperation(operation)
    .setTimeout(0)
    .build();
}

const { sorobanCredentialsAddressV2, sorobanCredentialsAddressWithDelegates } =
  xdr.SorobanCredentials;

test('finds the authorization in a copy that someone else sent', async () => {
  const stranger = new xdr.SorobanAuthorizationEntry({
    credentials: sorobanCredentialsAddressV2(
      new xdr.SorobanAddressCredentials({
        ...credentials,
        address: new Address(feePayer.publicKey()).toScAddress(),
      }),
    ),
    rootInvocation: entry.rootInvocation,
  });
  // The network accepts the signature in this form too, because both forms have the same hash.
  const copy = new xdr.SorobanAuthorizationEntry({
    credentials: sorobanCredentialsAddressWithDelegates(
      new xdr.SorobanAddressCredentialsWithDelegates({
        addressCredentials: credentials,
        delegates: [],
      }),
    ),
    rootInvocation: entry.rootInvocation,
  });
  const inner = sentByOthers(stranger, copy);
  inner.sign(feePayer);
  const feeBump = TransactionBuilder.buildFeeBumpTransaction(
    feePayer,
    '200',
    inner,
    Networks.TESTNET,
  );
  const { checks } = await inspectRelease({ ...release, envelope: feeBump.toEnvelope() });
  expect(checks).toEqual(allPassed);
});

const invocation = (contract: string, args: xdr.ScVal[], subInvocations = 0) =>
  new xdr.SorobanAuthorizedInvocation({
    function: xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(
      new xdr.InvokeContractArgs({
        contractAddress: new Address(contract).toScAddress(),
        functionName: 'upgrade',
        args,
      }),
    ),
    subInvocations: Array.from({ length: subInvocations }, () => entry.rootInvocation),
  });
const changed = (
  change: Partial<ConstructorParameters<typeof xdr.SorobanAddressCredentials>[0]>,
  rootInvocation = entry.rootInvocation,
) => ({
  envelope: sentByOthers(
    new xdr.SorobanAuthorizationEntry({
      credentials: sorobanCredentialsAddressV2(
        new xdr.SorobanAddressCredentials({ ...credentials, ...change }),
      ),
      rootInvocation,
    }),
  ).toEnvelope(),
});
const target = 'CCE2UYBYBM55TGEUNFTQIZCUHMM42X6JE7BK3VABCA5JNCONEZ3XILKT';
const operator = new Address('CDWOFXNJ6DEAUDXI6XLGR3GIU2RBRSCNQO24AWTI5G5ZJ36ZWGQCOT4C').toScVal();
const otherWasm = xdr.ScVal.scvBytes(hash('another wasm'));

test.each<[string, Partial<ReleaseRecord>, string[]]>([
  ['another nonce', changed({ nonce: credentials.nonce + 1n }), ['audience']],
  ['a later expiry', changed({ signatureExpirationLedger: 9_999_999 }), ['audience']],
  ['another wasm', changed({}, invocation(target, [otherWasm, operator])), ['audience', 'call']],
  ['another network', { passphrase: Networks.PUBLIC }, ['audience']],
  ['keys that GitHub never had', { issuerKeys: keysOf(vectors.issuer_keys) }, ['signature']],
  ['a ledger after the token expired', { closedAt: recorded.closed_at + 600 }, ['time']],
])('notices %s', async (_, change, failed) => {
  const { checks } = await inspectRelease({ ...release, ...change });
  expect(failedChecks(checks)).toEqual(failed);
});

test('notices that an approval covers more than the call', async () => {
  const [wasm] = (await inspectRelease(release)).call.args;
  if (!wasm) throw new Error('no wasm');
  const envelope = changed({}, invocation(target, [wasm, operator], 1));
  const { checks } = await inspectRelease({ ...release, ...envelope });
  expect(failedChecks(checks)).toEqual(['audience', 'call']);
});

test('is not misled by authorizations that the network ignored', async () => {
  const { signature } = credentials;
  if (signature.type !== 'scvMap') throw new Error('not a payload');
  const [ids, signers] = signature.value ?? [];
  if (!ids || signers?.val.type !== 'scvMap' || !signers.val.value?.[0])
    throw new Error('no token');
  const { key } = signers.val.value[0];
  const signedWith = (token: string) =>
    xdr.ScVal.scvMap([
      ids,
      new xdr.ScMapEntry({
        key: signers.key,
        val: xdr.ScVal.scvMap([
          new xdr.ScMapEntry({ key, val: xdr.ScVal.scvBytes(Buffer.from(token)) }),
        ]),
      }),
    ]);
  const entries = [xdr.ScVal.scvVoid(), signedWith('no token'), signedWith('e30.e30.')].map(
    (signature) =>
      new xdr.SorobanAuthorizationEntry({
        credentials: sorobanCredentialsAddressV2(
          new xdr.SorobanAddressCredentials({ ...credentials, signature }),
        ),
        rootInvocation: entry.rootInvocation,
      }),
  );
  const envelope = sentByOthers(...entries, entry).toEnvelope();
  const { checks } = await inspectRelease({ ...release, envelope });
  expect(checks).toEqual(allPassed);
});

test('needs an authorization of the account', async () => {
  const envelope = sentByOthers().toEnvelope();
  await expect(inspectRelease({ ...release, envelope })).rejects.toThrow(/no authorization/);
});

// Nodes forget an event after a week. The transaction stays in the archives.
const { event: _, ...transaction } = release;

test('reads a release from the transaction alone', async () => {
  expect(await inspectRelease(transaction)).toEqual(await inspectRelease(release));
});

test('does not take a copied authorization for a release', async () => {
  const envelope = sentByOthers(entry).toEnvelope();
  const { checks } = await inspectRelease({ ...transaction, envelope });
  expect(failedChecks(checks)).toEqual(['call']);
});

test('finds no release in a transaction that only sends money', async () => {
  const payment = Operation.payment({
    ...{ destination: feePayer.publicKey(), asset: Asset.native(), amount: '1' },
  });
  const source = new Account(feePayer.publicKey(), '1');
  const envelope = new TransactionBuilder(source, {
    fee: '100',
    networkPassphrase: Networks.TESTNET,
  })
    .addOperation(payment)
    .setTimeout(0)
    .build()
    .toEnvelope();
  await expect(inspectRelease({ ...transaction, envelope })).rejects.toThrow(/no authorization/);
});
