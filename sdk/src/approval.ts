import { inspectAuthEntry, type xdr } from '@stellar/stellar-sdk';
import { questionTo, unsignedEntry } from './authorize.ts';
import { invocationOf } from './call.ts';
import { NilkeyError } from './errors.ts';
import type { EntrySigner } from './owner.ts';
import type { ReleaseInput } from './release.ts';

type Release = Pick<ReleaseInput, 'passphrase' | 'account' | 'ruleId' | 'call'>;

export interface ApprovalInput extends Release {
  /** A signer of the rule besides the workflow, who signs with their own account. */
  approver: string;
  signEntry: EntrySigner;
  /** The release has to be in a ledger before this one. */
  validUntilLedger: number;
}

/**
 * Approves a release before a run makes it. This is no secret: the contract wants the token of a
 * run with it, and takes it once.
 */
export async function approveRelease(input: ApprovalInput): Promise<xdr.SorobanAuthorizationEntry> {
  const { approver, signEntry, validUntilLedger } = input;
  const nonce = crypto.getRandomValues(new BigInt64Array(1))[0] as bigint;
  const { ofApprover } = authorizationsOf(input, approver, nonce, validUntilLedger);
  return signEntry(ofApprover, validUntilLedger);
}

/** Finds the authorization of the release account that a person has approved. */
export function approvedBy(approval: xdr.SorobanAuthorizationEntry, release: Release) {
  const { address, nonce, signatureExpirationLedger, invocation } = inspectAuthEntry(approval);
  if (address !== null && nonce !== null && signatureExpirationLedger !== null) {
    const validUntilLedger = signatureExpirationLedger;
    const expected = authorizationsOf(release, address, nonce, validUntilLedger);
    if (expected.ofApprover.rootInvocation.equals(invocation)) {
      return { ofAccount: expected.ofAccount, approver: address, validUntilLedger };
    }
  }
  const message =
    'The approval is for another wasm, contract, account, rule or network. A new commit can give another wasm.';
  throw new NilkeyError('approval_mismatch', 'prepare', message);
}

/**
 * What the account and the approver sign. Both authorizations have the same nonce and end at the
 * same ledger, so whoever has the approval knows what the account has to sign.
 */
function authorizationsOf(release: Release, approver: string, nonce: bigint, until: number) {
  const { passphrase, account, ruleId, call } = release;
  const ofAccount = unsignedEntry(account, nonce, until, invocationOf(call));
  const ofApprover = questionTo(approver, { account, ruleId }, ofAccount, until, passphrase);
  return { ofAccount, ofApprover };
}
