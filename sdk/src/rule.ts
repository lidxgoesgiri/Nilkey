import { Contract, scValToNative, xdr } from '@stellar/stellar-sdk';
import { type AuthDigest, authDigest, perchDigest } from './digest.ts';
import { NilkeyError } from './errors.ts';
import type { Network } from './node.ts';

interface Signers {
  /** A workflow: the contract that checks its tokens, and its identity. */
  External: [verifier: string, identity: Uint8Array];
  /** Someone who approves calls with their own account. */
  Delegated: [address: string];
}

/** Reads the only signer of this kind. The policy of the rule wants the others to sign too. */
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
  const [signer, ...others] = signers.filter(([other]) => other === kind);
  if (!signer || others.length > 0) {
    const expected = kind === 'External' ? 'workflow' : 'address';
    const message = `Rule ${ruleId} must have exactly one ${expected} as a signer`;
    throw new NilkeyError('rule_unsupported', 'prepare', message);
  }
  return signer.slice(1) as unknown as Signers[Kind];
}

/** How an account computes what its signers approve. Of the two kinds, only Perch accounts tell. */
export async function digestOf(network: Network, account: string): Promise<AuthDigest> {
  const read = new Contract(account).call('capabilities');
  const answer = await network.simulate(read, 'prepare').catch((error) => {
    // Accounts of OpenZeppelin have no such function.
    if (error instanceof NilkeyError && error.code === 'refused') return undefined;
    throw error;
  });
  const { auth_digest: name } = scValToNative(answer?.result?.retval ?? xdr.ScVal.scvVoid()) ?? {};
  if (name === undefined) return authDigest;
  if (name === 'addr_oz_v1') return perchDigest;
  const message = `The signers of ${account} approve "${name}", which this version does not know`;
  throw new NilkeyError('account_unsupported', 'prepare', message);
}
