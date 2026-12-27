import { Contract, hash, type Keypair, Operation, type rpc, xdr } from '@stellar/stellar-sdk';
import type { NilkeyError } from './errors.ts';
import { ask, payWith, type TransactionReceipt } from './node.ts';
import { readContract } from './read.ts';

/** The hash of the wasm that a contract runs. It is `undefined` when there is no such contract. */
export async function installedWasm(
  node: rpc.Server,
  contract: string,
): Promise<Uint8Array | undefined> {
  const key = new Contract(contract).getFootprint();
  const { entries } = await ask(() => node.getLedgerEntries(key), 'prepare');
  const data = entries[0]?.val;
  const instance = data?.type === 'contractData' ? data.value.val : undefined;
  const executable =
    instance?.type === 'scvContractInstance' ? instance.value.executable : undefined;
  return executable?.type === 'contractExecutableWasm' ? executable.value.toBytes() : undefined;
}

/** The code with which the Stellar Registry says that nobody has published under a name. */
const NO_SUCH_WASM_PUBLISHED = 1;

/** The hash of the newest wasm that the Stellar Registry has under a name, if it has one. */
export async function publishedWasm(input: {
  rpc: rpc.Server;
  passphrase: string;
  registry: string;
  name: string;
}): Promise<Uint8Array | undefined> {
  const { registry, name, ...network } = input;
  const args = [xdr.ScVal.scvString(name), xdr.ScVal.scvVoid()];
  try {
    const call = { contract: registry, function: 'fetch_hash', args };
    return (await readContract({ ...network, call })).value as Uint8Array;
  } catch (error) {
    if ((error as NilkeyError).contractError === NO_SUCH_WASM_PUBLISHED) return undefined;
    throw error;
  }
}

/** The newest version that the Stellar Registry has under a name, with the hash of its wasm. */
export async function newestVersion(input: {
  rpc: rpc.Server;
  passphrase: string;
  registry: string;
  name: string;
}): Promise<{ version: string; wasmHash: Uint8Array }> {
  const { registry, name, ...network } = input;
  const args = [xdr.ScVal.scvString(name), xdr.ScVal.scvVoid()];
  // One answer has both, so nobody can publish something else in between.
  const call = { contract: registry, function: 'xcc_hash_and_version', args };
  const { value } = await readContract({ ...network, call });
  const [version, wasmHash] = value as [string, Uint8Array];
  return { version, wasmHash };
}

export interface UploadInput {
  rpc: rpc.Server;
  passphrase: string;
  wasm: Uint8Array;
  feePayer: Keypair;
}

/** Puts a wasm on the network. It returns `undefined` when the network has it already. */
export async function uploadWasm(input: UploadInput): Promise<TransactionReceipt | undefined> {
  const { rpc: node, passphrase, wasm, feePayer } = input;
  const key = xdr.LedgerKey.contractCode(new xdr.LedgerKeyContractCode({ hash: hash(wasm) }));
  const { entries, latestLedger } = await ask(() => node.getLedgerEntries(key), 'prepare');
  if ((entries[0]?.liveUntilLedgerSeq ?? 0) > latestLedger) return undefined;

  const network = await payWith(node, passphrase, feePayer);
  return network.send(Operation.uploadContractWasm({ wasm }));
}
