import { readContract } from '@nilkey/sdk';
import { Networks, rpc } from '@stellar/stellar-sdk';
import deployment from '../../../contracts/deployments/testnet.json' with { type: 'json' };
import { fetchJson } from './http.ts';

export { deployment };
export const PASSPHRASE = Networks.TESTNET;

const EXPLORER = 'https://stellar.expert/explorer/testnet';
export const contractUrl = (contract: string) => `${EXPLORER}/contract/${contract}`;
export const transactionUrl = (txHash: string) => `${EXPLORER}/tx/${txHash}`;

/**
 * The node that the API reads from. Now and then a public node leaves a request without an answer,
 * but not the next one, so each request has two tries. This is safe, because the API only reads.
 */
export function connectNode(url: string): rpc.Server {
  const node = new rpc.Server(url, { timeout: 2_500 });
  const { httpClient } = node;
  const post = httpClient.post.bind(httpClient);
  httpClient.post = (...request) => post(...request).catch(() => post(...request));
  return node;
}

/** A transaction of testnet. Horizon keeps all of them, and an RPC node only those of a week. */
export const findTransaction = (txHash: string) =>
  fetchJson<{ successful: boolean; ledger: number; created_at: string; envelope_xdr: string }>(
    'Horizon',
    `https://horizon-testnet.stellar.org/transactions/${txHash}`,
  );

/** Asks a contract something that needs no arguments. */
export async function ask<T>(node: rpc.Server, contract: string, name: string) {
  const call = { contract, function: name, args: [] };
  const { value, ledger } = await readContract({ rpc: node, passphrase: PASSPHRASE, call });
  return { value: value as T, ledger };
}

/** A signing key of GitHub, as a verifier returns it. */
export interface ChainKey {
  kid_hash: Uint8Array;
  modulus: Uint8Array;
}

export const hex = (bytes: Uint8Array) => Buffer.from(bytes).toString('hex');
