import { Address, inspectAuthEntry, type rpc, xdr } from '@stellar/stellar-sdk';
import { NilkeyError } from './errors.ts';

/** One call of a contract. */
export interface ContractCall {
  contract: string;
  function: string;
  args: xdr.ScVal[];
}

/** An approval of this call, and of no call that it makes in turn. */
export const invocationOf = (call: ContractCall) =>
  new xdr.SorobanAuthorizedInvocation({
    function: xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(
      new xdr.InvokeContractArgs({
        contractAddress: new Address(call.contract).toScAddress(),
        functionName: call.function,
        args: call.args,
      }),
    ),
    subInvocations: [],
  });

type Entry = xdr.SorobanAuthorizationEntry;

/**
 * The authorizations that a call needs. The account has to approve a call once, or twice when it
 * gets a new owner. The node lists the authorizations, so it could slip in something else to sign:
 * none of them may cover more than the call.
 */
export function authorizationsFor(
  { result }: rpc.Api.SimulateTransactionSuccessResponse,
  account: string,
  call: ContractCall,
  approvals: 1 | 2 = 1,
): { ofAccount: [Entry, ...Entry[]]; ofOthers: Entry[] } {
  const expected = invocationOf(call);
  const entries = result?.auth ?? [];
  const isOfAccount = (entry: Entry) => inspectAuthEntry(entry).address === account;
  const [first, ...more] = entries.filter(isOfAccount);
  const isExact = entries.every((entry) => entry.rootInvocation.equals(expected));
  if (!first || 1 + more.length !== approvals || !isExact) {
    throw unexpectedAuthorization(`${call.function} must need ${account} to approve this call`);
  }
  return { ofAccount: [first, ...more], ofOthers: entries.filter((entry) => !isOfAccount(entry)) };
}

export const unexpectedAuthorization = (expectation: string) =>
  new NilkeyError('unexpected_authorization', 'prepare', `${expectation}, and nothing else`);

/** The calls that release a contract. */
export const calls = {
  /** `upgrade(new_wasm_hash, operator)`, as in OpenZeppelin's `Upgradeable`. */
  upgrade: (target: string, wasmHash: Uint8Array, account: string): ContractCall => ({
    contract: target,
    function: 'upgrade',
    args: [xdr.ScVal.scvBytes(wasmHash), new Address(account).toScVal()],
  }),
  /** `upgrade(new_wasm_hash)`. */
  upgradeHashOnly: (target: string, wasmHash: Uint8Array): ContractCall => ({
    contract: target,
    function: 'upgrade',
    args: [xdr.ScVal.scvBytes(wasmHash)],
  }),
  /** `publish_hash(wasm_name, author, wasm_hash, version)` of the Stellar Registry. */
  registryPublish: (
    registry: string,
    name: string,
    account: string,
    wasmHash: Uint8Array,
    version: string,
  ): ContractCall => ({
    contract: registry,
    function: 'publish_hash',
    args: [
      xdr.ScVal.scvString(name),
      new Address(account).toScVal(),
      xdr.ScVal.scvBytes(wasmHash),
      xdr.ScVal.scvString(version),
    ],
  }),
  /**
   * `deploy(wasm_name, version, contract_name, admin, init, deployer)` of the Stellar Registry. The
   * contract gets the name of its wasm, and its constructor gets the admin. There is no deployer,
   * because that one would have to approve a second call, and a workflow can approve only one.
   */
  registryDeploy: (
    registry: string,
    name: string,
    account: string,
    version: string,
  ): ContractCall => {
    const admin = new Address(account).toScVal();
    return {
      contract: registry,
      function: 'deploy',
      args: [
        xdr.ScVal.scvString(name),
        xdr.ScVal.scvString(version),
        xdr.ScVal.scvString(name),
        admin,
        xdr.ScVal.scvVec([admin]),
        xdr.ScVal.scvVoid(),
      ],
    };
  },
};
