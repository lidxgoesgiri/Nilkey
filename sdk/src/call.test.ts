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
    [
      { type: 'scvBytes', value: wasmHash },
      { type: 'scvAddress', value: account },
    ],
  ],
  [
    'an upgrade that takes a hash only',
    calls.upgradeHashOnly(app, wasmHash),
    'upgrade',
    [{ type: 'scvBytes', value: wasmHash }],
  ],
  [
    'a publication in the Stellar Registry',
    calls.registryPublish(app, 'my-contract', account, wasmHash, '1.2.0'),
    'publish_hash',
    [
      { type: 'scvString', value: 'my-contract' },
      { type: 'scvAddress', value: account },
      { type: 'scvBytes', value: wasmHash },
      { type: 'scvString', value: '1.2.0' },
    ],
  ],
  [
    'a deployment by the Stellar Registry, with the account as the admin',
    calls.registryDeploy(app, 'my-contract', account, '1.2.0'),
    'deploy',
    [
      { type: 'scvString', value: 'my-contract' },
      { type: 'scvString', value: '1.2.0' },
      { type: 'scvString', value: 'my-contract' },
      { type: 'scvAddress', value: account },
      { type: 'scvVec', value: [account] },
      { type: 'scvVoid', value: null },
    ],
  ],
])('builds %s', (_, call, name, args) => {
  expect(call).toMatchObject({ contract: app, function: name });
  expect(call.args.map((arg) => ({ type: arg.type, value: scValToNative(arg) }))).toEqual(
    args.map(({ type, value }) => ({
      type,
      value: value instanceof Uint8Array ? new Uint8Array(value) : value,
    })),
  );
});
