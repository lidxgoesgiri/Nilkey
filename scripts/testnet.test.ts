import { isDeepStrictEqual } from 'node:util';
import { calls, SHARED_WORKFLOW } from '@nilkey/sdk';
import {
  hash,
  inspectAuthEntry,
  Keypair,
  Networks,
  type Transaction,
  TransactionBuilder,
  xdr,
} from '@stellar/stellar-sdk';
import { expect, test } from 'vitest';
import { node, stubNetwork } from '../backend/src/testkit/network.ts';
import { event } from '../backend/src/testkit/releases.ts';
import deployment from '../contracts/deployments/testnet.json' with { type: 'json' };
import { account, diagnostic, finished } from '../sdk/src/node-answers.ts';
import recorded from '../testdata/releases/github.json' with { type: 'json' };
import {
  allowedPublications,
  allowedUpgrade,
  atNewestCommit,
  canSign,
  identityOf,
  newestRelease,
  REGISTRY,
  sendUnasked,
} from './testnet.ts';

/** The limits of a node that has these ledgers. It looks through 10,000 for each question. */
const [oldestLedger, latestLedger] = [1_000, 100_000];

test.each([
  ['the last of several', [99_998, 99_999], 99_999],
  ['one in the latest ledger', [100_000], 100_000],
  ['one that only the second question finds', [90_000], 90_000],
  ['one that the node is about to drop', [1_010], 1_010],
  ['none, when the node has dropped them', [], undefined],
])('finds %s', async (_, ledgers, found) => {
  stubNetwork({
    'soroban-testnet.stellar.org': node({
      getHealth: () => ({ status: 'healthy', oldestLedger, latestLedger }),
      getEvents: ({ startLedger, endLedger }: { startLedger: number; endLedger: number }) => {
        if (startLedger < oldestLedger) return new Error('startLedger must be within the range');
        const end = Math.min(endLedger, startLedger + 10_000);
        const events = ledgers
          .filter((ledger) => ledger >= startLedger && ledger < end)
          .map((ledger, count) => event(count, ledger));
        return { events, latestLedger, cursor: '' };
      },
    }),
  });
  const release = await newestRelease(deployment.contracts.demo_account.id);
  expect(release?.ledger).toBe(found);
});

test('makes the kind of upgrade that a rule allows', () => {
  const [account, target] = [
    deployment.contracts.demo_account.id,
    deployment.contracts.demo_app.id,
  ];
  const wasmHash = hash('the new wasm');
  const rule = (name: string, pinned = {}) => [{ function: name, pinned }];
  const upgrade = allowedUpgrade(rule('upgrade', { 1: '76f7a225' }), target, wasmHash, account);
  expect(upgrade).toEqual(calls.upgrade(target, wasmHash, account));
  const hashOnly = allowedUpgrade(rule('upgrade'), target, wasmHash, account);
  expect(hashOnly).toEqual(calls.upgradeHashOnly(target, wasmHash));
  const publish = () => allowedUpgrade(rule('publish_hash'), target, wasmHash, account);
  expect(publish).toThrow('allows no upgrade');
});

test('knows which keys the network accepts for an account', () => {
  const [person, second, other] = [1, 2, 3].map((n) =>
    Keypair.fromRawEd25519Seed(Buffer.alloc(32, n)),
  );
  if (!person || !second || !other) throw new Error('no keys');
  /** The network wants the middle threshold. */
  const accountWith = (own: number, middle: number, ofSecond: number) =>
    new xdr.AccountEntry({
      accountId: person.xdrPublicKey(),
      ...{ balance: 0n, seqNum: 0n, numSubEntries: 0, inflationDest: null, flags: 0 },
      ...{ homeDomain: '', thresholds: Buffer.from([own, 0, middle, 255]) },
      signers: [
        new xdr.Signer({
          key: xdr.SignerKey.signerKeyTypeEd25519(second.rawPublicKey()),
          weight: ofSecond,
        }),
      ],
      ext: xdr.AccountEntryExt.v0(),
    });
  const byDefault = accountWith(1, 0, 1);
  expect(canSign(byDefault, [person])).toBe(true);
  expect(canSign(byDefault, [second])).toBe(true);
  expect(canSign(byDefault, [])).toBe(false);
  expect(canSign(byDefault, [person, other])).toBe(false);

  const needsBoth = accountWith(1, 2, 1);
  expect(canSign(needsBoth, [person])).toBe(false);
  expect(canSign(needsBoth, [person, second])).toBe(true);

  const withAnotherKey = accountWith(0, 0, 1);
  expect(canSign(withAnotherKey, [person])).toBe(false);
  expect(canSign(withAnotherKey, [second])).toBe(true);
});

test('sends a call that no node would send', async () => {
  const demo = deployment.contracts.demo_account.id;
  const feePayer = Keypair.random();
  const parse = (envelope: string) =>
    TransactionBuilder.fromXdr(envelope, Networks.TESTNET) as Transaction;
  const authIn = ({ operations: [operation] }: Transaction) =>
    operation?.type === 'invokeHostFunction' ? (operation.auth ?? []) : [];
  const resourcesOf = ({ tx }: Transaction) =>
    (tx.ext.value as xdr.SorobanTransactionData).resources;
  const nonceIn = (transaction: Transaction) =>
    resourcesOf(transaction).footprint.readWrite.flatMap((key) =>
      key.type === 'contractData' && key.value.key.type === 'scvLedgerKeyNonce'
        ? [key.value.key.value.nonce]
        : [],
    );

  const last = parse(recorded.envelope);
  const [approval] = authIn(last);
  if (approval?.credentials.type !== 'sorobanCredentialsAddressV2') throw new Error('no approval');
  const credentials = xdr.SorobanCredentials.sorobanCredentialsAddressV2(
    new xdr.SorobanAddressCredentials({ ...approval.credentials.value, nonce: 7n }),
  );
  const entry = new xdr.SorobanAuthorizationEntry({ ...approval, credentials });

  let sent = '';
  const time = { latestLedger, latestLedgerCloseTime: `${Math.floor(Date.now() / 1000)}` };
  stubNetwork({
    'soroban-testnet.stellar.org': node({
      getHealth: () => ({ status: 'healthy', oldestLedger, latestLedger }),
      getEvents: () => ({ events: [event(1, 99_999)], latestLedger, cursor: '' }),
      getLedgerEntries: () => account(feePayer),
      sendTransaction: ({ transaction }: { transaction: string }) => {
        sent = transaction;
        return { status: 'PENDING', ...time };
      },
      getTransaction: ({ hash }: { hash: string }) =>
        hash === event(1).txHash
          ? finished('SUCCESS', recorded.envelope)
          : {
              ...{ ...finished('FAILED', sent), ...time },
              diagnosticEventsXdr: [diagnostic(xdr.ScError.sceContract(4013))],
            },
    }),
  });

  const call = { contract: deployment.contracts.demo_app.id, function: 'upgrade', args: [] };
  const refused = sendUnasked(call, entry, feePayer);
  await expect(refused).rejects.toMatchObject({ code: 'submit_failed', contractError: 4013 });

  const transaction = parse(sent);
  expect(transaction.source).toBe(feePayer.publicKey());
  expect(authIn(transaction).map((one) => inspectAuthEntry(one).nonce)).toEqual([7n]);
  expect(inspectAuthEntry(entry).address).toBe(demo);
  // Everything that the last release read, and the nonce of this approval instead of the old one
  expect(nonceIn(transaction)).toEqual([7n]);
  const { footprint, ...limits } = resourcesOf(transaction);
  const { footprint: before, ...sameLimits } = resourcesOf(last);
  expect(limits).toEqual(sameLimits);
  expect(footprint.readOnly).toEqual(before.readOnly);
  expect(footprint.readWrite).toHaveLength(before.readWrite.length);
});

test('lets a workflow publish every wasm, but only under one name and for one account', () => {
  const { demo_account, arena_account } = deployment.contracts;
  const [allowed] = allowedPublications('my-contract', demo_account.id);
  /** Compares arguments in the way of the policy. */
  const allows = (name: string, author: string, wasm: string, version: string) => {
    const call = calls.registryPublish(REGISTRY, name, author, hash(wasm), version);
    const pinned = [...(allowed?.pinned ?? [])];
    const found = pinned.map(([index]) => [index, hash(call.args[index]?.toXdr() ?? '')]);
    expect(allowed?.function).toBe(call.function);
    return isDeepStrictEqual(found, pinned);
  };
  expect(allows('my-contract', demo_account.id, 'a wasm', '1.0.0')).toBe(true);
  expect(allows('my-contract', demo_account.id, 'another wasm', '1.0.1')).toBe(true);
  expect(allows('another-contract', demo_account.id, 'a wasm', '1.0.0')).toBe(false);
  expect(allows('my-contract', arena_account.id, 'a wasm', '1.0.0')).toBe(false);
});

test('moves only a rule for the shared workflow to its newest commit', () => {
  const workflow = {
    ...{ repository: 'lidxgoesgiri/Nilkey', repository_id: '1', repository_owner_id: '2' },
    ...{ environment: 'production', file: 'release.yml', ref: 'refs/heads/main' },
  };
  const newest = identityOf(workflow, SHARED_WORKFLOW.workflowCommit);
  expect(atNewestCommit(identityOf(workflow, 'ab'.repeat(20)))).toBe(newest);
  const own = { ...workflow, repository: 'octo/token' };
  expect(() => atNewestCommit(identityOf(own))).toThrow(/not trust the shared workflow/);
});
