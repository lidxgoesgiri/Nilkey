import { FeeBumpTransaction, hash, Networks, xdr } from '@stellar/stellar-sdk';
import { expect, test } from 'vitest';
import {
  against,
  code,
  count,
  type FakeNode,
  feePayer,
  instance,
  NOW,
  nothing,
  refused,
  sentTransactions,
  simulated,
} from './fake-node.ts';
import { installedWasm, publishedWasm, uploadWasm } from './wasm.ts';

const contract = 'CBKYA6QL7S3MO2QD77JQKOGRT5BIWE3FL3GPUYTGQU6TRFRUTATT5QNU';
const wasm = Buffer.from('0061736d01000000', 'hex');
const read = (answer: () => unknown) =>
  against({ instance: answer }, Networks.TESTNET, (rpc) => installedWasm(rpc, contract));
const upload = (answer: () => unknown, more: Partial<FakeNode> = {}) =>
  against({ code: answer, ...more }, Networks.TESTNET, (rpc) =>
    uploadWasm({ rpc, passphrase: Networks.TESTNET, wasm, feePayer }),
  );

test('reads which wasm a contract runs', async () => {
  const { receipt } = await read(() => instance(contract, hash(wasm)));
  expect(receipt).toEqual(new Uint8Array(hash(wasm)));
  expect((await read(nothing)).receipt).toBeUndefined();
});

test('reads which wasm the Registry has under a name', async () => {
  const newest = (answer?: () => unknown) =>
    against(answer ? { published: answer } : {}, Networks.TESTNET, (rpc) =>
      publishedWasm({ rpc, passphrase: Networks.TESTNET, registry: contract, name: 'my-contract' }),
    );
  const { receipt } = await newest(() => simulated(xdr.ScVal.scvBytes(hash(wasm))));
  expect(receipt).toEqual(new Uint8Array(hash(wasm)));
  expect(await newest()).toEqual({ receipt: undefined, error: undefined });

  const { error } = await newest(() => refused(xdr.ScError.sceContract(9)));
  expect(error).toMatchObject({ code: 'refused', contractError: 9 });
});

test('uploads a wasm that the network does not have', async () => {
  const { receipt } = await upload(nothing);
  expect(receipt).toMatchObject({ ledger: 1234 });
  const [operation] = sentTransactions()[0]?.operations ?? [];
  if (operation?.type !== 'invokeHostFunction') throw new Error('not an upload');
  expect(operation.func.value).toEqual(new Uint8Array(wasm));
});

test('uploads nothing twice, unless the network has let it expire', async () => {
  expect(await upload(() => code(wasm))).toEqual({ receipt: undefined, error: undefined });
  expect(count('send')).toBe(0);
  await upload(() => ({ ...code(wasm, 99), latestLedger: 100 }));
  expect(count('send')).toBe(1);
});

test('pays with a fee bump when the fee does not fit into a transaction', async () => {
  const fee = 2 ** 32 - 1;
  const priced = (resourceFee: number) => ({
    upload: () => simulated(xdr.ScVal.scvVoid(), [], resourceFee),
  });
  await upload(nothing, priced(fee - 100_000));
  expect(sentTransactions()[0]).not.toBeInstanceOf(FeeBumpTransaction);

  const { receipt } = await upload(nothing, priced(fee - 99_999));
  const bump = sentTransactions()[1];
  if (!(bump instanceof FeeBumpTransaction)) throw new Error('not a fee bump');
  expect(bump.fee).toBe(`${fee - 99_999 + 2 * 100_000}`);
  expect(bump.feeSource).toBe(feePayer.publicKey());
  expect(receipt?.txHash).toBe(Buffer.from(bump.hash()).toString('hex'));

  const { innerTransaction } = bump;
  const { ext } = innerTransaction.toEnvelope().value.tx;
  expect(ext.type === 'sorobanData' && ext.value.resourceFee).toBe(BigInt(fee - 99_999));
  expect(innerTransaction.operations[0]?.type).toBe('invokeHostFunction');
  expect(innerTransaction.timeBounds?.maxTime).toBe(`${NOW + 120}`);
  for (const { signatures, hash } of [
    { signatures: bump.signatures, hash: bump.hash() },
    { signatures: innerTransaction.signatures, hash: innerTransaction.hash() },
  ]) {
    const [signature] = signatures;
    expect(signature && feePayer.verify(hash, signature.signature.toBytes())).toBe(true);
  }
});
