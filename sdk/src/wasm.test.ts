import { hash, Networks } from '@stellar/stellar-sdk';
import { expect, test } from 'vitest';
import {
  against,
  code,
  count,
  feePayer,
  instance,
  nothing,
  sentTransactions,
} from './fake-node.ts';
import { installedWasm, uploadWasm } from './wasm.ts';

const contract = 'CBKYA6QL7S3MO2QD77JQKOGRT5BIWE3FL3GPUYTGQU6TRFRUTATT5QNU';
const wasm = Buffer.from('0061736d01000000', 'hex');
const read = (answer: () => unknown) =>
  against({ instance: answer }, Networks.TESTNET, (rpc) => installedWasm(rpc, contract));
const upload = (answer: () => unknown) =>
  against({ code: answer }, Networks.TESTNET, (rpc) =>
    uploadWasm({ rpc, passphrase: Networks.TESTNET, wasm, feePayer }),
  );

test('reads which wasm a contract runs', async () => {
  const { receipt } = await read(() => instance(contract, hash(wasm)));
  expect(receipt).toEqual(new Uint8Array(hash(wasm)));
  expect((await read(nothing)).receipt).toBeUndefined();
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
