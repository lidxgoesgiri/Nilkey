import {
  Address,
  authorizeEntry,
  buildAuthorizationEntryPreimage,
  hash,
  inspectAuthEntry,
  nativeToScVal,
  xdr,
} from '@stellar/stellar-sdk';
import { invocationOf } from './call.ts';
import { type AuthDigest, authDigest, authPreimage, releaseAudience } from './digest.ts';

const { scvBytes, scvMap, scvSymbol, scvU32, scvVec, scvVoid } = xdr.ScVal;

/** Fetches a token from GitHub for an audience. */
export type TokenSource = (audience: string) => Promise<string>;

/** A workflow run that signs for a rule of a release account. */
export interface ReleaseSigner {
  account: string;
  ruleId: number;
  verifier: string;
  identity: Uint8Array;
  /** Somebody who approves the same authorization, when the rule wants both. */
  approver?: string | undefined;
  /** `perchDigest` for a Perch account. */
  digestFor?: AuthDigest;
  getToken: TokenSource;
}

/** A token, and what it approves. */
export interface ReleaseAttempt {
  digest: Uint8Array;
  audience: string;
  identity: Uint8Array;
  token: string;
}

/** Signs an authorization of the release account with the token of the run. */
export async function authorizeRelease(
  unsigned: xdr.SorobanAuthorizationEntry,
  signer: ReleaseSigner,
  validUntilLedger: number,
  networkPassphrase: string,
): Promise<ReleaseAttempt & { entry: xdr.SorobanAuthorizationEntry }> {
  const { account, ruleId, verifier, identity, approver, digestFor = authDigest } = signer;
  const preimage = buildAuthorizationEntryPreimage(unsigned, validUntilLedger, networkPassphrase);
  const digest = digestFor(account, ruleId, hash(preimage.toXdr()));
  const audience = releaseAudience(digest);
  const token = await signer.getToken(audience);
  const workflow = new xdr.ScMapEntry({
    key: scvVec([scvSymbol('External'), new Address(verifier).toScVal(), scvBytes(identity)]),
    val: scvBytes(Buffer.from(token)),
  });
  // The network wants the keys of a map in order.
  const signers = approver ? [delegated(approver), workflow] : [workflow];
  const sign = async () => ({ signatureScVal: authPayload(ruleId, signers) });
  const entry = await authorizeEntry(unsigned, sign, validUntilLedger, networkPassphrase);
  return { entry, digest, audience, identity, token };
}

/**
 * Tells the account that `owner` approves an authorization. The account takes nobody's word for
 * that: it asks the owner, who signs the second entry.
 */
export async function delegateToOwner(
  unsigned: xdr.SorobanAuthorizationEntry,
  { account, ruleId, owner }: { account: string; ruleId: number; owner: string },
  validUntilLedger: number,
  networkPassphrase: string,
): Promise<[ofAccount: xdr.SorobanAuthorizationEntry, unsigned: xdr.SorobanAuthorizationEntry]> {
  const rule = { account, ruleId };
  const sign = async () => ({ signatureScVal: authPayload(ruleId, [delegated(owner)]) });
  return [
    await authorizeEntry(unsigned, sign, validUntilLedger, networkPassphrase),
    questionTo(owner, rule, unsigned, validUntilLedger, networkPassphrase),
  ];
}

/** Asks a signer of a rule whether they approve an authorization of its account. */
export function questionTo(
  signer: string,
  { account, ruleId }: { account: string; ruleId: number },
  ofAccount: xdr.SorobanAuthorizationEntry,
  validUntilLedger: number,
  networkPassphrase: string,
): xdr.SorobanAuthorizationEntry {
  const preimage = buildAuthorizationEntryPreimage(ofAccount, validUntilLedger, networkPassphrase);
  const args = [authPreimage(account, ruleId, hash(preimage.toXdr()))];
  const question = invocationOf({ contract: account, function: '__check_auth', args });
  // The network counts the nonces of each address on its own.
  const nonce = inspectAuthEntry(ofAccount).nonce as bigint;
  return unsignedEntry(signer, nonce, validUntilLedger, question);
}

export const unsignedEntry = (
  address: string,
  nonce: bigint,
  signatureExpirationLedger: number,
  rootInvocation: xdr.SorobanAuthorizedInvocation,
) =>
  new xdr.SorobanAuthorizationEntry({
    credentials: xdr.SorobanCredentials.sorobanCredentialsAddress(
      new xdr.SorobanAddressCredentials({
        address: new Address(address).toScAddress(),
        nonce,
        signatureExpirationLedger,
        signature: scvVoid(),
      }),
    ),
    rootInvocation,
  });

/** A signer that the account asks itself, so there is nothing to show here. */
const delegated = (signer: string) =>
  new xdr.ScMapEntry({
    key: scvVec([scvSymbol('Delegated'), new Address(signer).toScVal()]),
    val: scvBytes(new Uint8Array()),
  });

/** The signature that `__check_auth` reads: the rule to use, and what its signers have to show. */
const authPayload = (ruleId: number, signers: xdr.ScMapEntry[]): xdr.ScVal =>
  nativeToScVal(
    { context_rule_ids: [scvU32(ruleId)], signers: scvMap(signers) },
    { type: { context_rule_ids: ['symbol'], signers: ['symbol'] } },
  );
