import { Contract, hash, type Keypair, Operation, type rpc, xdr } from '@stellar/stellar-sdk';
import { ask, payWith, type TransactionReceipt } from './node.ts';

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
