import { readContract } from '@nilkey/sdk';
import { Networks, type rpc } from '@stellar/stellar-sdk';
import deployment from '../../../contracts/deployments/testnet.json' with { type: 'json' };

export { deployment };
export const PASSPHRASE = Networks.TESTNET;

const EXPLORER = 'https://stellar.expert/explorer/testnet';
export const contractUrl = (contract: string) => `${EXPLORER}/contract/${contract}`;
export const transactionUrl = (txHash: string) => `${EXPLORER}/tx/${txHash}`;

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
