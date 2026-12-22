import { hash, scValToNative } from '@stellar/stellar-sdk';
import { expect, test } from 'vitest';
import { calls } from './call.ts';

const app = 'CBKYA6QL7S3MO2QD77JQKOGRT5BIWE3FL3GPUYTGQU6TRFRUTATT5QNU';
const account = 'CAD2WHJPTYKGGQUCXUM4J2SAJXAO6VHGOKK6IXOZKMBQN2YDCZ4Z27XY';
const wasmHash = hash('a contract');

test.each([
  [
    'an upgrade that names its operator',
    calls.upgrade(app, wasmHash, account),
    'upgrade',
    [wasmHash, account],
  ],
  [
    'an upgrade that takes a hash only',
    calls.upgradeHashOnly(app, wasmHash),
    'upgrade',
    [wasmHash],
  ],
])('builds %s', (_, call, name, args) => {
  expect(call).toMatchObject({ contract: app, function: name });
  expect(call.args.map(scValToNative)).toEqual(
    args.map((arg) => (typeof arg === 'string' ? arg : new Uint8Array(arg))),
  );
});
