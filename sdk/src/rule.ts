import { Contract, scValToNative, xdr } from '@stellar/stellar-sdk';
import { NilkeyError } from './errors.ts';
import type { Network } from './node.ts';

interface Signers {
  /** A workflow: the contract that checks its tokens, and its identity. */
  External: [verifier: string, identity: Uint8Array];
  /** Someone who approves calls with their own account. */
  Delegated: [address: string];
}

/** Reads the signer of a rule that has exactly one. */
export async function onlySigner<Kind extends keyof Signers>(
  network: Network,
  account: string,
  ruleId: number,
  kind: Kind,
): Promise<Signers[Kind]> {
  const read = new Contract(account).call('get_context_rule', xdr.ScVal.scvU32(ruleId));
  const { result } = await network.simulate(read, 'prepare');
  const { signers } = scValToNative(result?.retval ?? xdr.ScVal.scvVoid()) as {
    signers: [kind: string, ...Signers[Kind]][];
  };
  const [signer, ...others] = signers;
  if (signer?.[0] !== kind || others.length > 0) {
    const expected = kind === 'External' ? 'a workflow' : 'an address';
    const message = `Rule ${ruleId} must have exactly one signer, ${expected}`;
    throw new NilkeyError('rule_unsupported', 'prepare', message);
  }
  return signer.slice(1) as unknown as Signers[Kind];
}
