import { Operation, rpc, scValToNative } from '@stellar/stellar-sdk';
import type { ContractCall } from './call.ts';
import { dryRun, refusal } from './node.ts';

export interface ReadInput {
  rpc: rpc.Server;
  passphrase: string;
  call: ContractCall;
}

/** Asks a contract something. It sends no transaction, so it needs no account. */
export async function readContract(input: ReadInput): Promise<{ value: unknown; ledger: number }> {
  const operation = Operation.invokeContractFunction(input.call);
  const answer = await dryRun(input.rpc, input.passphrase, operation);
  if (rpc.Api.isSimulationError(answer)) throw refusal(answer, 'prepare');
  const { result, latestLedger: ledger } = answer;
  return { value: result && scValToNative(result.retval), ledger };
}
